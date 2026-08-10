/** Onde a resposta vai ser gerada. */
export type DestinoLlm = 'local' | 'nuvem'

/**
 * D7: "O roteador devolve `DecisaoDeRoteamento { destino, motivo }`, e o
 * **motivo aparece na timeline**. Se o roteador não sabe justificar em uma
 * frase, o destino é local."
 *
 * O motivo não é log — é o que permite calibrar a lista depois com dado real
 * em vez de intuição, e é o que torna uma decisão de privacidade verificável.
 */
export interface DecisaoDeRoteamento {
  readonly destino: DestinoLlm
  readonly motivo: string
}
