#!/usr/bin/env node
/**
 * Bundle size budget, privacy (no sourcemaps), and static-leak verification gate.
 * Run after `yarn build` (`yarn check:bundle`).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');

// Hard gzipped budgets (KB) for Stage 1 initial entrypoints.
// Adjust downward as further optimizations land; never allow regressions.
const BUDGETS_KB = {
  esmEntryGz: 35,
  umdEntryGz: 95 // UMD inlines React + ReactDOM (~46 KB gz) + Stage 1 bootstrap (~25 KB gz)
};

// Strings/signatures that must NEVER leak into the Stage 1 entry chunks.
const FORBIDDEN_IN_ENTRY = [
  'Syncfusion',
  'ej2-documenteditor',
  'acorn-loose',
  'FingerprintJS',
  'QuikFeatherySubmitAction',
  'DataMappingModal',
  'ConnectAccountModal',
  'FeatheryDocumentEditor',
  'react-datepicker',
  'libphonenumber',
  'TwemojiCountryFlags'
];

function gzStats(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    raw: buf.length,
    gz: zlib.gzipSync(buf, { level: 9 }).length,
    text: buf.toString('utf8')
  };
}

function collectStaticEsmGraph(dir, entryFile) {
  const visited = new Map();
  function walk(rel) {
    const clean = rel.replace(/^\.\//, '');
    const full = path.join(dir, clean);
    if (visited.has(clean) || !fs.existsSync(full)) return;
    const stats = gzStats(full);
    visited.set(clean, stats);
    // Match both formatted and minified ESM static imports/exports
    // (skipping dynamic `import(...)` expressions).
    const re = /(?:from|import)\s*['"](\.\/[^'"]+\.js)['"]/g;
    let m;
    while ((m = re.exec(stats.text)) !== null) walk(m[1]);
  }
  walk(entryFile);
  return visited;
}

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const fp = path.join(dir, name);
    if (fs.statSync(fp).isDirectory()) walkFiles(fp, out);
    else out.push(fp);
  }
  return out;
}

function main() {
  const failures = [];

  // 1. Privacy check: zero sourcemaps or sourceMappingURL comments in published dirs
  for (const pubDir of ['dist', 'cjs', 'umd']) {
    const files = walkFiles(path.join(ROOT, pubDir));
    const maps = files.filter((f) => f.endsWith('.map'));
    if (maps.length > 0) {
      failures.push(
        `Found ${maps.length} sourcemap file(s) in ${pubDir}/ (must not ship to npm): ${maps
          .slice(0, 5)
          .map((f) => path.relative(ROOT, f))
          .join(', ')}`
      );
    }
    const leakedUrls = files
      .filter((f) => f.endsWith('.js'))
      .filter((f) =>
        /^\/\/[#@]\s*sourceMappingURL=/m.test(fs.readFileSync(f, 'utf8'))
      );
    if (leakedUrls.length > 0) {
      failures.push(
        `Found sourceMappingURL comment in ${leakedUrls.length} file(s) under ${pubDir}/`
      );
    }
  }

  // 2. Measure Stage 1 ESM entry + static imports
  const distDir = path.join(ROOT, 'dist');
  const esmGraph = collectStaticEsmGraph(distDir, 'index.js');
  let esmRaw = 0;
  let esmGz = 0;
  let esmCombinedText = '';
  console.log('=== Stage 1 ESM Entry (dist/index.js + static imports) ===');
  for (const [file, stats] of esmGraph) {
    esmRaw += stats.raw;
    esmGz += stats.gz;
    esmCombinedText += stats.text;
    console.log(
      `  ${file.padEnd(36)} ${(stats.raw / 1024)
        .toFixed(1)
        .padStart(7)} KB raw | ${(stats.gz / 1024)
        .toFixed(1)
        .padStart(6)} KB gz`
    );
  }
  console.log(
    `  TOTAL:${' '.repeat(30)} ${(esmRaw / 1024)
      .toFixed(1)
      .padStart(7)} KB raw | ${(esmGz / 1024).toFixed(1).padStart(6)} KB gz`
  );

  if (esmGz / 1024 > BUDGETS_KB.esmEntryGz) {
    failures.push(
      `ESM Stage 1 entry (${(esmGz / 1024).toFixed(1)} KB gz) exceeds budget (${
        BUDGETS_KB.esmEntryGz
      } KB gz)`
    );
  }

  // 3. Measure Stage 1 UMD entry
  const umdEntryPath = path.join(ROOT, 'umd', 'index.js');
  const umdStats = gzStats(umdEntryPath);
  console.log('\n=== Stage 1 UMD Entry (umd/index.js) ===');
  console.log(
    `  umd/index.js${' '.repeat(26)} ${(umdStats.raw / 1024)
      .toFixed(1)
      .padStart(7)} KB raw | ${(umdStats.gz / 1024)
      .toFixed(1)
      .padStart(6)} KB gz`
  );
  if (umdStats.gz / 1024 > BUDGETS_KB.umdEntryGz) {
    failures.push(
      `UMD Stage 1 entry (${(umdStats.gz / 1024).toFixed(
        1
      )} KB gz) exceeds budget (${BUDGETS_KB.umdEntryGz} KB gz)`
    );
  }

  // 4. Forbidden-leak checks on both Stage 1 entries
  for (const sig of FORBIDDEN_IN_ENTRY) {
    if (esmCombinedText.includes(sig)) {
      failures.push(`Forbidden signature "${sig}" leaked into Stage 1 ESM entry`);
    }
    if (umdStats.text.includes(sig)) {
      failures.push(`Forbidden signature "${sig}" leaked into Stage 1 UMD entry`);
    }
  }

  // 5. Subpath exports summary
  const pkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
  );
  console.log('\n=== Subpath Exports ===');
  for (const [subpath, target] of Object.entries(pkg.exports || {})) {
    const importPath =
      typeof target === 'string' ? target : target.import || target.default;
    const abs = path.join(ROOT, importPath);
    if (!fs.existsSync(abs)) {
      failures.push(`Missing export target for "${subpath}": ${importPath}`);
      continue;
    }
    const g = collectStaticEsmGraph(distDir, path.relative(distDir, abs));
    const totalGz = [...g.values()].reduce((a, b) => a + b.gz, 0);
    const totalRaw = [...g.values()].reduce((a, b) => a + b.raw, 0);
    console.log(
      `  ${subpath.padEnd(28)} ${(totalRaw / 1024)
        .toFixed(1)
        .padStart(7)} KB raw | ${(totalGz / 1024).toFixed(1).padStart(6)} KB gz`
    );
  }

  // 6. Verify THIRD_PARTY_LICENSES.txt and LICENSE exist
  if (!fs.existsSync(path.join(ROOT, 'THIRD_PARTY_LICENSES.txt'))) {
    failures.push('Missing generated THIRD_PARTY_LICENSES.txt');
  }
  if (!fs.existsSync(path.join(ROOT, 'LICENSE'))) {
    failures.push('Missing LICENSE file');
  }

  // 7. Total unpacked size summary
  console.log('\n=== Published Directories Summary ===');
  for (const dir of ['dist', 'cjs', 'umd']) {
    const files = walkFiles(path.join(ROOT, dir));
    const totalBytes = files.reduce(
      (sum, f) => sum + fs.statSync(f).size,
      0
    );
    const jsCount = files.filter((f) => f.endsWith('.js')).length;
    const dtsCount = files.filter((f) => f.endsWith('.d.ts')).length;
    console.log(
      `  ${dir.padEnd(8)} ${(totalBytes / (1024 * 1024))
        .toFixed(2)
        .padStart(6)} MB  (${jsCount} js, ${dtsCount} d.ts)`
    );
  }

  if (failures.length > 0) {
    console.error('\n[check-bundle] FAILED:');
    for (const f of failures) console.error('  -', f);
    process.exit(1);
  }
  console.log('\n[check-bundle] PASSED all budgets and privacy gates.');
}

main();
