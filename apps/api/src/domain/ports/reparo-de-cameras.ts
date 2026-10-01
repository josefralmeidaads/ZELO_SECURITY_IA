/**
 * "Ei Jarvis, as câmeras estão com erro" — reinicia a conexão de cada câmera
 * e diz, pela voz, como cada uma ficou.
 *
 * Não devolve o resultado: reabrir uma câmera Yoosee leva de 3 a 15 segundos,
 * e a voz não pode ficar calada esse tempo todo. Quem anuncia o desfecho é o
 * adaptador, quando ele chega.
 */
export interface ReparoDeCameras {
  reparar(): void
}
