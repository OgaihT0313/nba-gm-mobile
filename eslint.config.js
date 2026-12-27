// https://docs.expo.dev/guides/using-eslint/
//   npm run lint
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

// What the Node scripts use (the `globals` package is only a transitive dependency).
const NODE_GLOBALS = {
  require: 'readonly', module: 'writable', exports: 'writable', process: 'readonly',
  __dirname: 'readonly', __filename: 'readonly', Buffer: 'readonly', console: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', URL: 'readonly', fetch: 'readonly',
};

module.exports = defineConfig([
  expoConfig,
  {
    // Builds and generated output: dist (expo export), .check (npm run check).
    ignores: ['dist/*', '.check/*', '.expo/*', 'web-build/*', '.claude/**'],
  },
  {
    // The React Compiler's rules. The app does not run the compiler (app.json
    // has no reactCompiler), and the 3D court mutates three.js objects and
    // refs inside the frame loop by design, which these read as errors. They
    // stay visible as warnings, for the day the compiler is turned on.
    rules: {
      'react-hooks/immutability': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/static-components': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/use-memo': 'warn',
      'react-hooks/globals': 'warn',
    },
  },
  {
    // react-three-fiber: castShadow, position, args... are three.js props, not DOM ones.
    files: ['components/court3d/**'],
    rules: { 'react/no-unknown-property': 'off' },
  },
  {
    // Node scripts (data pipeline, checks runner, CI).
    files: ['scripts/**/*.js', '*.config.js'],
    languageOptions: { globals: NODE_GLOBALS },
  },
]);
