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
    ignores: [
      'node_modules/',
      'dist/',
      'coverage/',
      'package-lock.json',
      // Unrelated tooling bundled in this workspace, not part of the project.
      'opencode/',
      'promptrefiner/',
      'verify.exe',
      'verify-result.txt',
      // Local portable PostgreSQL binaries + data.
      '.db/',
    ],
  },
];
