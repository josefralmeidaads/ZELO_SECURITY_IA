/**
 * Teste de arquitetura — a regra de ouro do CLAUDE.md.
 *
 * "O domínio não conhece infraestrutura. Teste automatizado quebra o build
 *  se a seta for invertida — não desabilite."
 *
 * Se uma regra daqui te atrapalhar, a resposta quase sempre é uma port nova
 * no domínio, não uma exceção aqui.
 */
module.exports = {
  forbidden: [
    {
      name: 'dominio-nao-conhece-infra',
      severity: 'error',
      comment:
        'Camada de domínio importando infraestrutura. Inverta a dependência com uma port.',
      from: { path: '^apps/[^/]+/src/domain' },
      to: { path: '^apps/[^/]+/src/(infrastructure|interface|application)' },
    },
    {
      name: 'aplicacao-nao-conhece-infra-nem-interface',
      severity: 'error',
      comment:
        'Caso de uso depende de port, nunca de implementação. Injeção só na composition root (src/main.ts).',
      from: { path: '^apps/[^/]+/src/application' },
      to: { path: '^apps/[^/]+/src/(infrastructure|interface)' },
    },
    {
      name: 'dominio-nao-conhece-libs-de-io',
      severity: 'error',
      comment:
        'O domínio não fala com o mundo. HTTP, banco e sistema de arquivos entram por adapter.',
      from: { path: '^(apps/[^/]+/src/domain|packages/domain-core)' },
      to: {
        dependencyTypes: ['npm', 'npm-dev'],
        pathNot: '^(zod)$',
      },
    },
    {
      name: 'dominio-core-nao-conhece-node',
      severity: 'error',
      comment:
        'packages/domain-core precisa rodar em qualquer runtime — sem módulos do Node.',
      from: { path: '^packages/domain-core' },
      to: { dependencyTypes: ['core'] },
    },
    {
      name: 'sem-ciclos',
      severity: 'error',
      comment:
        'Dependência circular. Extraia o que os dois lados compartilham.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'sem-orfaos',
      severity: 'warn',
      comment: 'Módulo que ninguém importa — provavelmente morto.',
      from: {
        orphan: true,
        pathNot: [
          '\\.d\\.ts$',
          '(^|/)(eslint|vite)\\.config\\.(js|ts)$',
          '(^|/)src/main\\.(ts|tsx)$',
          // Entradas de linha de comando: são composition roots próprias.
          '(^|/)src/interface/cli/',
          // Entrada de pacote: quem consome está em outro pacote do workspace.
          '(^|/)src/index\\.ts$',
          '\\.test\\.ts$',
          // Service worker: quem carrega é o navegador, por `register('/sw.js')`.
          '(^|/)public/sw\\.js$',
        ],
      },
      to: {},
    },
    {
      name: 'sem-dependencia-nao-declarada',
      severity: 'error',
      comment: 'Import de pacote que não está no package.json (fantasma).',
      from: {},
      to: {
        dependencyTypes: ['unknown', 'undetermined', 'npm-no-pkg'],
        // Pacote do workspace resolve por symlink e cai como "undetermined".
        // A declaração real é verificada pelo pnpm (workspace:*).
        pathNot: '^(apps|packages)/',
      },
    },
  ],
  options: {
    combinedDependencies: true,
    doNotFollow: { path: 'node_modules' },
    // `dados/`: banco, fotos da câmera e o perfil do Chrome do WhatsApp.
    exclude: { path: '(node_modules|dist|\\.turbo|/dados/|\\.wwebjs_cache)' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.js', '.jsx', '.ts', '.tsx'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
}
