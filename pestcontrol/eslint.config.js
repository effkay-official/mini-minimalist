import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';

export default [
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
  },
  prettier,
  {
    // The client has its own eslint/prettier setup (it is JSX in a browser,
    // this is ESM JavaScript on Node). Letting this config reach into it would
    // mean every rule is qualified with "and not the other half".
    ignores: ['node_modules/', 'dist/', 'coverage/', 'package-lock.json', 'client/'],
  },
];
