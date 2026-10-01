import { ErroDeDominio } from '@zelo/domain-core'

/**
 * Invariante 2 da `Sessao` (apps/api/CLAUDE.md): sessão expira por inatividade
 * — contexto velho não influencia comando novo.
 *
 * Erro, e não renovação silenciosa, porque quem chama precisa decidir: abrir
 * sessão nova é o certo; continuar a antiga é o bug que se quer impedir.
 */
export class SessaoExpirada extends ErroDeDominio {
  readonly codigo = 'sessao_expirada'

  constructor(
    readonly sessaoId: string,
    readonly inativaDesde: Date,
  ) {
    super(
      `Sessão ${sessaoId} expirou por inatividade (última atividade em ${inativaDesde.toISOString()}). Inicie outra.`,
    )
  }
}
