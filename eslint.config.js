//  @ts-check

import { tanstackConfig } from '@tanstack/eslint-config'

export default [
  ...tanstackConfig,
  {
    rules: {
      'import/no-cycle': 'off',
      'import/order': 'off',
      'sort-imports': 'off',
      '@typescript-eslint/array-type': 'off',
      '@typescript-eslint/require-await': 'off',
      'pnpm/json-enforce-catalog': 'off',
    },
  },
  {
    // build output is git-ignored, but flat config does not read .gitignore
    ignores: [
      'eslint.config.js',
      'prettier.config.js',
      'dist/**',
      'src-tauri/**',
      'scripts/**',
      'src/routeTree.gen.ts',
    ],
  },
]
