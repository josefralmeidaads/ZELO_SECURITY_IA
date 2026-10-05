/**
 * Quantos avisos já saíram de cada um — de uma pessoa pelo nome, de um
 * veículo pela placa — dentro de uma janela de tempo.
 *
 * É o que dá sentido ao "no máximo N avisos da mesma pessoa por hora" das
 * regras de aviso. Fica na memória: reiniciar o Zelo zera a contagem, e isso
 * é o lado seguro — o pior que acontece é um aviso a mais.
 */
export class ContadorDeAvisos {
  readonly #avisos = new Map<string, number[]>()

  /** Ainda cabe um aviso de `chave`? Com `maximo` zero, sempre. */
  cabe(
    chave: string,
    agora: number,
    maximo: number,
    janelaMs: number,
  ): boolean {
    if (maximo <= 0) return true
    return this.#naJanela(chave, agora, janelaMs).length < maximo
  }

  /** Um aviso de `chave` saiu agora. */
  contar(chave: string, agora: number, janelaMs: number): void {
    this.#avisos.set(chave, [...this.#naJanela(chave, agora, janelaMs), agora])
  }

  /**
   * Cabe e, cabendo, já conta — o aviso que passa por aqui é o que vai sair.
   */
  gastar(
    chave: string,
    agora: number,
    maximo: number,
    janelaMs: number,
  ): boolean {
    if (!this.cabe(chave, agora, maximo, janelaMs)) return false
    // Sem máximo ninguém consulta a contagem: não guarda nada.
    if (maximo > 0) this.contar(chave, agora, janelaMs)
    return true
  }

  #naJanela(chave: string, agora: number, janelaMs: number): number[] {
    const recentes = (this.#avisos.get(chave) ?? []).filter(
      (em) => agora - em < janelaMs,
    )
    if (recentes.length === 0) this.#avisos.delete(chave)
    else this.#avisos.set(chave, recentes)
    return recentes
  }
}
