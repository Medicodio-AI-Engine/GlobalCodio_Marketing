/* ESLint 9 flat config.
   `eslint-config-next` 15.x still ships an eslintrc-style config behind a
   rushstack patch that fails under ESLint 9, so the same rule sets are composed
   here directly from the plugins it depends on: @next/next (core-web-vitals),
   react, react-hooks and jsx-a11y. */
import nextPlugin from '@next/eslint-plugin-next';
import reactPlugin from 'eslint-plugin-react';
import reactHooksPlugin from 'eslint-plugin-react-hooks';
import jsxA11yPlugin from 'eslint-plugin-jsx-a11y';
import globals from 'globals';

export default [
  {
    ignores: [
      '.next/**',
      'dist/**',
      'node_modules/**',
      'public/**',
      'scripts/**',
      'sanity/seed-*.mjs',
      '*.html',
    ],
  },
  {
    files: ['**/*.{js,jsx,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node, ...globals.es2021 },
    },
    settings: { react: { version: 'detect' } },
    plugins: {
      '@next/next': nextPlugin,
      react: reactPlugin,
      'react-hooks': reactHooksPlugin,
      'jsx-a11y': jsxA11yPlugin,
    },
    rules: {
      ...nextPlugin.configs['core-web-vitals'].rules,
      ...reactPlugin.configs.recommended.rules,
      ...reactPlugin.configs['jsx-runtime'].rules,
      ...reactHooksPlugin.configs.recommended.rules,
      ...jsxA11yPlugin.configs.recommended.rules,
      // Mirrors eslint-config-next: these are noisy in a JS (not TS) codebase.
      'react/no-unknown-property': 'off',
      'react/prop-types': 'off',
      'react/jsx-no-target-blank': 'off',
      // Apostrophes and quotes inside JSX text are valid and render correctly; the
      // rule only guards against a mis-typed tag, which the parser already catches.
      'react/no-unescaped-entities': 'off',
      // Images are hand-tuned (webp + srcSet / Sanity CDN); next/image is not used.
      '@next/next/no-img-element': 'off',
    },
  },
];
