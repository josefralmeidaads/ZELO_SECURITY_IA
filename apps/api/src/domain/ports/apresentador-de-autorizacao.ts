import type { FatoPessoal } from '../entities/fato-pessoal.js'
import type { DestinoLlm } from '../value-objects/destino-llm.js'

export interface PedidoDeAutorizacao {
  readonly interacaoId: string
  readonly destino: DestinoLlm
  readonly fatos: readonly FatoPessoal[]
  /** O texto exato que sairia da máquina. O usuário vê isto, não um resumo. */
  readonly payload: string
}

export interface Veredicto {
  readonly concedida: boolean
  /** Por que negou. `sem_superficie_de_consentimento` quando não há UI. */
  readonly motivo: string
}

/**
 * Como o consentimento é pedido — D1 (docs/decisoes.md).
 *
 * Duas implementações, escolhidas por variável de ambiente, **com o padrão na
 * que nega**:
 *
 * | Implementação                 | Comportamento                                   |
 * | ----------------------------- | ----------------------------------------------- |
 * | `AutorizacaoNegadaPorOmissao` | nega tudo, motivo `sem_superficie_de_consentimento` |
 * | `AutorizacaoPeloPainel`       | abre o diálogo com o payload à vista            |
 *
 * "A propriedade que importa é a de falha: se alguém ligar a flag da nuvem
 * antes de a UI existir, o sistema **recusa** em vez de vazar."
 */
export interface ApresentadorDeAutorizacao {
  /** Identificador da estratégia. Aparece no diagnóstico. */
  readonly identificador: string

  solicitar(pedido: PedidoDeAutorizacao): Promise<Veredicto>
}
