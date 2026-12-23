const { CleanWebpackPlugin } = require('clean-webpack-plugin');
const webpack = require('webpack');
const pkg = require('./package.json');

module.exports = {
  entry: './src/index.tsx',
  devtool: false,
  output: {
    filename: 'index.js',
    chunkFilename: 'c-[contenthash:10].js',
    globalObject: 'this' /* So window references don't break in NextJS */,
    library: {
      name: 'Feathery',
      type: 'umd'
    }
  },
  plugins: [
    new CleanWebpackPlugin(),
    new webpack.DefinePlugin({
      __PACKAGE_VERSION__: JSON.stringify(pkg.version),
      // Keep the UMD build aligned with the Rollup ESM/CJS builds.
      __SYNCFUSION_LICENSE_KEY__: JSON.stringify(
        process.env.SYNCFUSION_LICENSE_KEY || ''
      )
    })
  ],
  module: {
    rules: [
      {
        test: /pptxWorkerSource\.ts$/,
        enforce: 'pre',
        use: require.resolve('./scripts/pptx-worker-loader.cjs')
      },
      {
        // .d.ts files get matched by ts
        test: /\.(ts|tsx)?$/,
        exclude: /node_modules/,
        use: {
          loader: 'ts-loader',
          options: {
            // Rollup owns declaration generation; emitting .d.ts here races
            // with Rollup and leaks internal type files into dist/.
            compilerOptions: {
              declaration: false,
              declarationMap: false,
              sourceMap: false
            }
          }
        }
      },
      {
        test: /\.(js|jsx)$/,
        // Linked packages (yarn link) resolve to their real path outside
        // node_modules, so also skip prebuilt dist output — otherwise
        // transform-runtime injects @babel/runtime imports into it.
        exclude: [/node_modules/, /client-utils[\\/]dist/],
        use: ['babel-loader']
      }
    ]
  },
  resolve: {
    extensions: ['*', '.js', '.jsx', '.ts', '.tsx', '.d.ts'],
    fallback: {
      stream: false // jszip references Node's stream module but doesn't need it in browser
    }
  }
};
