// @ts-check
import eslint from '@eslint/js'
import prettier from 'eslint-config-prettier'
import tseslint from 'typescript-eslint'

/**
 * Configuração base compartilhada.
 *
 * Estilo: o do @rocketseat/eslint-config, aplicado por Prettier (.prettierrc.json)
 * — printWidth 80, aspas simples, sem ponto e vírgula, trailing comma em tudo.
 *
 * O pacote da Rocketseat em si não entra: ele é `.eslintrc` com peer eslint@^8
 * e empacota @typescript-eslint@6, que suporta TypeScript <5.4. Adotá-lo levaria
 * o ESLint para uma versão em fim de vida e derrubaria o TypeScript para 5.3.
 * O estilo é idêntico; a base de regras é mais estrita.
 *
 * `prettier` vem por último de propósito: desliga toda regra de formatação do
 * ESLint e deixa a formatação com uma ferramenta só.
 */
export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true },
    },
    rules: {
      // CLAUDE.md: `any` só com justificativa em comentário.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['**/*.js', '**/*.cjs', '**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    // `test()` do node:test devolve Promise por design e não se espera por ela.
    files: ['**/*.test.ts', '**/*.test.tsx'],
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
  prettier,
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**', '.turbo/**'],
  },
)
