const v8 = require('v8');
const vm = require('vm');
const JsdomEnvironment = require('jest-environment-jsdom');
// The copy the runner itself uses, whose caches outlive every suite in a worker
const sourceMapSupport = require(require.resolve('source-map-support', {
  paths: [require.resolve('jest-runner')]
}));

// Node's default of 10 frames cuts React warnings off before the test that raised them
Error.stackTraceLimit = 50;

// Collect when garbage equals the live heap; V8 otherwise lets it reach three times that
v8.setFlagsFromString('--heap-growing-percent=100');
v8.setFlagsFromString('--expose-gc');
const collectGarbage = vm.runInNewContext('gc');

const EMPTY_MAP = { version: 3, sources: [], names: [], mappings: '' };

module.exports = class extends JsdomEnvironment {
  constructor(...args) {
    // V8 otherwise carries finished suites through several collections
    collectGarbage();
    super(...args);
  }

  async setup() {
    await super.setup();
    sourceMapSupport.install({
      environment: 'node',
      handleUncaughtExceptions: false,
      emptyCacheBetweenOperations: true,
      // A jsdom warning raised under these bundles would parse a 14 MB map
      retrieveSourceMap: (url) =>
        url.includes('/@syncfusion/') ? { url, map: EMPTY_MAP } : null
    });
  }
};
