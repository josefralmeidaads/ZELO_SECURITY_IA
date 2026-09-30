import base from '@iron/config/eslint/base'

/**
 * D2 (docs/decisoes.md): "O domínio registra as etapas. A infraestrutura
 * fornece apenas um `Relogio` (port). Nenhum `Date.now()` fora dela. (...)
 * Teste de arquitetura reprova `Date.now()` dentro de `domain/`."
 *
 * O dependency-cruiser não alcança isto — ele vê importações, e `Date.now()`
 * não é importação. A regra mora aqui.
 *
 * O mesmo vale para as outras fontes de não-determinismo: um agregado que
 * sorteia o próprio id ou lê o relógio da máquina não é testável sem
 * congelar o mundo em volta dele.
 */
export default [
  // `dados/` guarda o perfil do Chrome da sessão do WhatsApp — JavaScript do
  // próprio Chrome, que não é código nosso e reprovaria o lint aos milhares.
  { ignores: ['dados/**', '.wwebjs_cache/**', 'dist/**'] },
  ...base,
  {
    files: ['src/domain/**/*.ts'],
    ignores: ['src/domain/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='Date'][property.name='now']",
          message:
            'O domínio não lê o relógio da máquina. Receba um Relogio (port) — D2.',
        },
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message:
            'O domínio não lê o relógio da máquina. Receba um Relogio (port) — D2.',
        },
        {
          selector:
            "MemberExpression[object.name='Math'][property.name='random']",
          message:
            'Sorteio no domínio quebra o teste. Injete o gerador pela borda.',
        },
        {
          selector: "MemberExpression[object.name='crypto']",
          message:
            'Geração de id é decisão de infraestrutura. Receba o id pronto.',
        },
      ],
    },
  },
]
