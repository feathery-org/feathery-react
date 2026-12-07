// Bundles the banded-rows harness. Same loaders as the bindings harness.
const path = require('path');
const formulaCells = require('../formula-cells/webpack.config');

module.exports = {
  ...formulaCells,
  entry: path.resolve(__dirname, 'entry.tsx'),
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'bundle.js',
    globalObject: 'this'
  }
};
