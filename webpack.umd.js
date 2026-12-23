const path = require('path');
const TerserPlugin = require('terser-webpack-plugin');
const config = require('./webpack.config');
const {
  WebpackPlugin: BundledPackagesPlugin
} = require('./scripts/release-sbom/bundled-packages.cjs');

module.exports = (env) => {
  if (env.analyze) {
    const BundleAnalyzerPlugin =
      require('webpack-bundle-analyzer').BundleAnalyzerPlugin;
    config.plugins.push(
      new BundleAnalyzerPlugin({ defaultSizes: 'stat', openAnalyzer: true })
    );
  }

  config.plugins.push(new BundledPackagesPlugin('umd'));
  config.output.path = path.resolve(__dirname, 'umd');
  config.optimization = {
    minimize: true,
    minimizer: [
      new TerserPlugin({
        extractComments: false,
        terserOptions: {
          ecma: 2020,
          compress: {
            passes: 2,
            drop_debugger: true,
            pure_getters: true
          },
          mangle: true,
          format: {
            comments: false
          }
        }
      })
    ]
  };
  config.performance = {
    maxEntrypointSize: 350000,
    maxAssetSize: 1024000
  };

  return config;
};
