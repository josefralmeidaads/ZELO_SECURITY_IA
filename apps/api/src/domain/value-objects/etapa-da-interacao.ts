/**
 * As etapas que o orçamento de latência de D6 mede.
 *
 * A lista é fechada de propósito: se uma etapa nova aparecer, ela precisa
 * entrar na tabela de alvos junto — etapa medida sem alvo não diz nada.
 */
export type NomeDeEtapa =
  | 'captura'
  | 'transcricao'
  | 'resolucao'
  | 'roteamento'
  | 'execucao'
  | 'sintese'

/**
 * Um trecho cronometrado da interação.
 *
 * D2: "O domínio registra as etapas. A infraestrutura fornece apenas um
 * `Relogio` (port)." Marcar tempo é decisão de domínio aqui porque latência é
 * o requisito não-funcional principal — deixá-la na infraestrutura seria
 * deixar a régua fora do alcance do teste.
 */
export class EtapaDaInteracao {
  private constructor(
    readonly nome: NomeDeEtapa,
    readonly inicio: Date,
    readonly fim: Date | undefined,
  ) {}

  static aberta(nome: NomeDeEtapa, inicio: Date): EtapaDaInteracao {
    return new EtapaDaInteracao(nome, new Date(inicio), undefined)
  }

  encerrada(fim: Date): EtapaDaInteracao {
    return new EtapaDaInteracao(this.nome, this.inicio, new Date(fim))
  }

  get aberto(): boolean {
    return this.fim === undefined
  }

  /** `undefined` enquanto a etapa não fechou — zero mentiria dizendo "instantâneo". */
  get duracaoMs(): number | undefined {
    if (this.fim === undefined) return undefined
    return this.fim.getTime() - this.inicio.getTime()
  }
}
