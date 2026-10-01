import { ErroDeDominio } from '@zelo/domain-core'

/**
 * Interação concluída é registro histórico. Mexer nela depois reescreveria a
 * timeline — e a timeline é o que responde "o que o agente fez e quando".
 */
export class InteracaoJaConcluida extends ErroDeDominio {
  readonly codigo = 'interacao_ja_concluida'

  constructor(id: string) {
    super(`A interação ${id} já foi concluída e não aceita mais mudanças.`)
  }
}
