import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import typescript from 'rollup-plugin-typescript2';
import del from 'rollup-plugin-delete';
import copy from 'rollup-plugin-copy';
import replace from '@rollup/plugin-replace';
import { readFileSync } from 'fs';
import path from 'path';
import noNodeBuiltins from './scripts/no-node-builtins.cjs';
import pptxWorkerBuild from './scripts/pptx-worker-bundle.cjs';
import bundledPackages from './scripts/release-sbom/bundled-packages.cjs';
import {
  hardenOutputPlugin,
  thirdPartyLicensesPlugin
} from './scripts/minify-plugin.cjs';

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'));

export default {
  input: {
    index: 'src/index.tsx',
    auth: 'src/entries/auth.tsx',
    elements: 'src/entries/elements.tsx',
    logic: 'src/entries/logic.ts',
    'docx-editor': 'src/entries/docx-editor.tsx',
    robin: 'src/entries/robin.ts',
    'thumbnail-renderer': 'src/Form/ThumbnailRenderer.tsx'
  },
  output: [
    {
      dir: 'dist',
      format: 'esm',
      chunkFileNames: 'c-[hash].js',
      preserveModules: false,
      sourcemap: 'hidden'
    },
    {
      dir: 'cjs',
      format: 'cjs',
      chunkFileNames: 'c-[hash].js',
      exports: 'named',
      sourcemap: 'hidden'
    }
  ],
  external: [
    'react',
    'react-dom',
    'react/jsx-runtime',
    /^react\//,
    /^react-dom\//,
    'jszip'
  ],
  plugins: [
    pptxWorkerBuild.pptxWorkerPlugin(),
    del({ targets: ['dist/*', 'cjs/*', '.sourcemaps/*'] }),
    // Ship the vendored country-flag font beside the bundle so it is served
    // from our own package/origin instead of jsDelivr.
    copy({
      targets: [
        {
          src: 'src/elements/fields/PhoneField/TwemojiCountryFlags.woff2',
          dest: ['dist', 'cjs']
        }
      ],
      hook: 'closeBundle',
      copyOnce: true
    }),
    replace({
      preventAssignment: true,
      values: {
        __PACKAGE_VERSION__: JSON.stringify(pkg.version),
        __SYNCFUSION_LICENSE_KEY__: JSON.stringify(
          process.env.SYNCFUSION_LICENSE_KEY || ''
        )
      }
    }),
    {
      name: 'browser-entries',
      resolveId(source, importer) {
        if (
          source === './node' &&
          importer?.includes(`@segment${path.sep}analytics-next`)
        ) {
          return path.resolve(
            'node_modules/@segment/analytics-next/dist/pkg/node/node.browser.js'
          );
        }
        if (source === 'inherits') {
          return path.resolve('node_modules/inherits/inherits_browser.js');
        }
        return null;
      }
    },
    noNodeBuiltins.rollupPlugin(),
    resolve({
      extensions: ['.ts', '.tsx', '.js', '.jsx']
    }),
    commonjs(),
    bundledPackages.rollupPlugin('rollup'),
    typescript({
      tsconfig: './tsconfig.json',
      tsconfigOverride: {
        compilerOptions: {
          declaration: true,
          declarationDir: './dist',
          declarationMap: false,
          noEmit: false
        },
        exclude: [
          'node_modules',
          'dist',
          'umd',
          '**/*.test.ts',
          '**/*.test.tsx',
          '**/*.spec.ts',
          '**/*.spec.tsx'
        ]
      },
      declaration: false
    }),
    hardenOutputPlugin(),
    thirdPartyLicensesPlugin()
  ]
};
