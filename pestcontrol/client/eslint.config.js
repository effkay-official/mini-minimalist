import js from '@eslint/js';
import globals from 'globals';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';

/**
 * Client lint config.
 *
 * Kept separate from the API's config on purpose: the API is ESM JavaScript with
 * no JSX running on Node, this is JSX in a browser. Sharing one config would mean
 * every rule here is qualified with "and not the other half".
 *
 * eslint-plugin-react is deliberately absent. We are on the automatic JSX
 * runtime (so react-in-jsx-scope is meaningless) and we do not use PropTypes (so
 * the prop-types rules are inert), and it has not declared ESLint 10 support.
 * The hooks plugin is the one that catches real bugs, so that is the one we keep.
 */
export default [
  { ignores: ['node_modules/', 'dist/', 'package-lock.json'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs['recommended-latest'].rules,
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  prettier,
];
