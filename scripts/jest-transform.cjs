const crypto = require('crypto');
const fs = require('fs');
const inspector = require('inspector');
const path = require('path');

const root = path.resolve(__dirname, '..');
// Everything but the source that decides the output; the lockfile pins Babel and its plugins
const toolchain = [__filename, 'babel.config.js', 'yarn.lock']
  .map((file) => fs.readFileSync(path.resolve(root, file), 'utf8'))
  .concat(process.version, process.env.NODE_ENV, process.env.BABEL_ENV)
  .join('\0');
const toolchainHash = crypto.createHash('md5').update(toolchain).digest('hex');
// Debuggers read breakpoints from the inline copy
const debugging = Boolean(inspector.url());
const INLINE_MAP = /\n\/\/# sourceMappingURL=data:[^\n]*\s*$/;

let babel;
// Loaded on the first uncached file only, since Babel stays in memory once loaded
function babelTransformer() {
  if (!babel) {
    // Resolved from Jest to keep the Babel version Jest installs
    const paths = [require.resolve('jest-config')];
    babel = require(require.resolve('babel-jest', {
      paths
    })).createTransformer();
  }
  return babel;
}

module.exports = {
  canInstrument: true,
  getCacheKey: (source, file, config, { instrument, rootDir, ...esm }) =>
    crypto
      .createHash('md5')
      .update(
        JSON.stringify([
          toolchainHash,
          source,
          path.relative(rootDir, file),
          config,
          instrument,
          debugging,
          esm.supportsDynamicImport,
          esm.supportsStaticESM
        ])
      )
      .digest('hex'),
  process(...args) {
    const result = babelTransformer().process(...args);
    if (debugging || typeof result === 'string' || !result.map) return result;
    // Jest writes the map to its own file, so an inline copy only fills memory
    return { ...result, code: result.code.replace(INLINE_MAP, '\n') };
  }
};
