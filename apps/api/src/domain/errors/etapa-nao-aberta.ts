import { ErroDeDominio } from '@iron/domain-core'

/**
 * Fechar etapa que não estava aberta significa que o orquestrador perdeu o
 * par início/fim. Silenciar isso produziria uma tabela de latência com
 * buracos — e uma tabela de latência em que não se confia é pior que nenhuma.
 */
export class EtapaNaoAberta extends ErroDeDominio {
  readonly codigo = 'etapa_nao_aberta'

  constructor(nome: string) {
    super(`A etapa "${nome}" não estava aberta nesta interação.`)
  }
}
