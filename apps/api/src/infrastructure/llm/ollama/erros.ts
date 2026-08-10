/**
 * Falhas de infraestrutura do adapter de LLM.
 *
 * Não estendem `ErroDeDominio` de propósito: `packages/domain-core` define que
 * erro de domínio é regra de negócio violada — "timeout de rede, disco cheio e
 * HTTP 500 não moram aqui".
 */
export class OllamaIndisponivel extends Error {
  readonly codigo = 'ollama_indisponivel'

  constructor(url: string, causa: unknown) {
    super(
      [
        `Não consegui falar com o Ollama em ${url}.`,
        '',
        'Verifique se ele está instalado e rodando:  ollama serve',
        'E se o modelo foi baixado:                  ollama pull <modelo>',
      ].join('\n'),
      { cause: causa },
    )
    this.name = 'OllamaIndisponivel'
  }
}

export class OllamaRecusou extends Error {
  readonly codigo = 'ollama_recusou'

  constructor(readonly detalhe: string) {
    super(`Ollama recusou a requisição: ${detalhe}`)
    this.name = 'OllamaRecusou'
  }
}
