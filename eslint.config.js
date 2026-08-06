/** Cada pacote tem o seu eslint.config.js. Este cobre só a raiz. */
export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.turbo/**',
      'voice/**',
      '.claude/**',
      'design-system/**',
    ],
  },
]
