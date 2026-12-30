import js from '@eslint/js'
import next from '@next/eslint-plugin-next'
import { defineConfig, globalIgnores } from 'eslint/config'
import prettier from 'eslint-config-prettier/flat'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig([
  globalIgnores([
    '**/.next/**',
    '**/next-env.d.ts',
    '**/out/**',
    '**/build/**',
    '**/dist/**',
    '**/coverage/**',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    extends: [tseslint.configs.recommended],
  },
  {
    files: ['*.{js,cjs,mjs}', 'apps/server/**/*.{js,cjs,mjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['apps/web/**/*.{js,jsx,mjs,ts,tsx,mts}'],
    extends: [next.configs['core-web-vitals'], reactHooks.configs.flat.recommended],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    settings: { next: { rootDir: `${import.meta.dirname}/apps/web` } },
  },
  prettier,
  { rules: { curly: ['error', 'all'] } },
])
