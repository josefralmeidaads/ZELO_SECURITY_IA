/**
 * Avisa o pipeline de voz que o jeito de escutar mudou.
 *
 * Existe por causa do ditado. O pipeline só captura depois da palavra de
 * ativação — e ditar exigindo "ei jarvis" antes de cada frase é mais lento que
 * escrever à mão. Quem sabe que o ditado ligou é o caso de uso, aqui na API;
 * quem tem o microfone é o processo Python. Esta port é a linha entre os dois.
 *
 * Uma port e não uma chamada direta: o caso de uso não conhece socket, e o
 * pipeline não é o único ouvinte possível — um satélite futuro escuta a mesma
 * mudança.
 */
export interface AvisadorDeEscuta {
  /**
   * `true` = capture sem esperar a palavra de ativação, até segunda ordem.
   *
   * Melhor esforço por natureza: com o pipeline desligado não há a quem
   * avisar, e o ditado simplesmente não vai funcionar — o que já é verdade
   * sem microfone nenhum.
   */
  ditando(ligado: boolean): void
}
