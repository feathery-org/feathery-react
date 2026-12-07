// Bundles the banded-rows harness. Same loaders as the bindings harness.
const path = require('path');
const webpack = require('webpack');
const bindings = require('../bindings/webpack.config');

module.exports = {
  ...bindings,
  entry: path.resolve(__dirname, 'entry.tsx'),
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: 'bundle.js',
    globalObject: 'this'
  },
  plugins: [
    new webpack.DefinePlugin({
      __PACKAGE_VERSION__: JSON.stringify('harness'),
      __SYNCFUSION_LICENSE_KEY__: JSON.stringify(
        process.env.SYNCFUSION_LICENSE_KEY || ''
      ),
      'process.env.NODE_ENV': JSON.stringify('development')
    })
  ]
};
