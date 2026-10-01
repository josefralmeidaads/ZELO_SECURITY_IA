import type { DirecaoDaCamera } from '../value-objects/intencao.js'

/**
 * O PTZ da câmera da Entrada, pedido por voz.
 *
 * Não devolve promessa de propósito: a câmera pode estar fechada, e abri-la
 * leva alguns segundos (login e descoberta na LAN). Quem implementa acorda a
 * sessão e executa quando ela sobe — o agente confirma na hora, como confirma
 * a camada que abriu.
 */
export interface ControleDaCamera {
  /** Um giro — o equivalente a segurar o botão do painel por um segundo. */
  girar(direcao: DirecaoDaCamera): void
  /** Liga ou desliga o modo de seguir a pessoa em cena. */
  seguir(ligar: boolean): void
}
