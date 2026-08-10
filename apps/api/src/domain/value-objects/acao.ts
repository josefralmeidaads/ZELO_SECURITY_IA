/** O que se pode pedir a um dispositivo. Cresce quando a casa crescer. */
export type Acao = 'ligar' | 'desligar'

/**
 * D17 (docs/decisoes.md): "Toda `Interacao` que executou comando guarda a ação
 * inversa quando ela existe. Botão desfazer na timeline por 60s. Barato agora
 * com luzes; indispensável quando entrar fechadura ou tomada."
 *
 * Devolve `undefined` quando a ação não tem inverso — hoje todas têm, mas
 * "toque a campainha" não terá, e a assinatura já diz isso.
 */
export function inversa(acao: Acao): Acao | undefined {
  return acao === 'ligar' ? 'desligar' : 'ligar'
}
