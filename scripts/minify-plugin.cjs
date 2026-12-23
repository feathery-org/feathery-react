const fs = require('fs');
const path = require('path');
const { minify } = require('terser');
const { RECORD_DIR } = require('./release-sbom/bundled-packages.cjs');

const SOURCEMAP_ROOT = path.resolve(__dirname, '../.sourcemaps');

/**
 * Minifies and mangles Rollup chunks using Terser while moving sourcemaps
 * outside the published `dist/` and `cjs/` directories into `.sourcemaps/`
 * (for private Sentry upload in CI) so verbatim TypeScript source never ships
 * inside the public npm tarball.
 */
function hardenOutputPlugin() {
  return {
    name: 'feathery-harden-output',
    async renderChunk(code, chunk, outputOptions) {
      const isEsm = outputOptions.format === 'es';
      const result = await minify(code, {
        module: isEsm,
        ecma: 2020,
        toplevel: true,
        compress: {
          passes: 2,
          drop_debugger: true,
          pure_getters: true,
          ecma: 2020
        },
        mangle: {
          toplevel: true
        },
        format: {
          comments: false,
          ecma: 2020
        },
        sourceMap: true
      });

      if (!result || typeof result.code !== 'string') {
        throw new Error(`Terser failed on chunk ${chunk.fileName}`);
      }

      return {
        code: result.code,
        map: result.map || { mappings: '' }
      };
    },
    generateBundle(outputOptions, bundle) {
      const outDir = outputOptions.dir
        ? path.basename(outputOptions.dir)
        : 'dist';
      const mapDir = path.join(SOURCEMAP_ROOT, outDir);
      fs.mkdirSync(mapDir, { recursive: true });

      for (const [fileName, asset] of Object.entries(bundle)) {
        if (fileName.endsWith('.map')) {
          const content =
            asset.type === 'asset' ? asset.source : asset.code || '';
          const dest = path.join(mapDir, fileName);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, content);
          delete bundle[fileName];
          continue;
        }
        if (asset.type === 'chunk' && typeof asset.code === 'string') {
          asset.code = asset.code.replace(
            /\n?\/\/# sourceMappingURL=[^\n]+$/g,
            ''
          );
        }
      }
    }
  };
}

/**
 * Generates THIRD_PARTY_LICENSES.txt from the packages bundled by Rollup/Webpack
 * plus direct runtime dependencies in package.json.
 */
function writeThirdPartyLicenses(repoRoot = path.resolve(__dirname, '..')) {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')
  );
  const entries = new Map();

  const addManifest = (manifestPath) => {
    if (!fs.existsSync(manifestPath)) return;
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (!m.name || m.name.startsWith('@feathery')) return;
      const key = `${m.name}@${m.version || ''}`;
      if (entries.has(key)) return;
      const license =
        typeof m.license === 'string'
          ? m.license
          : m.license?.type || 'See package';
      const author =
        typeof m.author === 'string' ? m.author : m.author?.name || '';
      entries.set(key, {
        name: m.name,
        version: m.version || '',
        license,
        author
      });
    } catch {}
  };

  for (const build of ['rollup', 'umd', 'pptx-worker']) {
    const file = path.join(RECORD_DIR, `${build}.json`);
    if (!fs.existsSync(file)) continue;
    try {
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const p of record.packages || []) {
        addManifest(p.manifest);
      }
    } catch {}
  }

  for (const dep of Object.keys(pkg.dependencies || {})) {
    addManifest(path.join(repoRoot, 'node_modules', dep, 'package.json'));
  }

  const sorted = [...entries.values()].sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const lines = [
    'Feathery React SDK (@feathery/react) - Third-Party Open Source Notices',
    '======================================================================',
    '',
    'This package incorporates or depends on the following third-party',
    'open-source software components under their respective licenses:',
    ''
  ];
  for (const item of sorted) {
    const by = item.author ? ` — ${item.author}` : '';
    lines.push(`- ${item.name}@${item.version} (${item.license})${by}`);
  }
  lines.push('');

  fs.writeFileSync(
    path.join(repoRoot, 'THIRD_PARTY_LICENSES.txt'),
    lines.join('\n')
  );
}

function thirdPartyLicensesPlugin() {
  return {
    name: 'feathery-third-party-licenses',
    closeBundle() {
      writeThirdPartyLicenses();
    }
  };
}

module.exports = {
  hardenOutputPlugin,
  thirdPartyLicensesPlugin,
  writeThirdPartyLicenses
};
