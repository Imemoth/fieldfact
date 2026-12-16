// @ts-check
const eslint = require('@eslint/js');
const tseslint = require('typescript-eslint');
const angular = require('angular-eslint');

module.exports = tseslint.config(
  {
    files: ['**/*.ts'],
    extends: [eslint.configs.recommended, ...tseslint.configs.recommended, ...angular.configs.tsRecommended],
    processor: angular.processInlineTemplates,
    rules: {
      '@angular-eslint/component-selector': ['error', { type: 'element', prefix: ['ff', 'app'], style: 'kebab-case' }],
      '@angular-eslint/directive-selector': ['error', { type: 'attribute', prefix: 'ff', style: 'camelCase' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Architektúra-szabály: a Firebase SDK csak az adapterrétegben használható (docs/ARCHITECTURE.md)
      'no-restricted-imports': ['error', { patterns: [{ regex: '^(@?firebase)(/.*)?$|/data/firebase/(?!providers$)', message: 'Firebase SDK és adapter csak a src/app/data/firebase rétegben (és a providers kompozíciós gyökéren át) használható.' }] }],
    },
  },
  {
    files: ['src/app/data/firebase/**/*.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    files: ['**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
    rules: {},
  },
);
