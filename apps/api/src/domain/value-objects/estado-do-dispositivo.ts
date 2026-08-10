/**
 * O que se sabe sobre o dispositivo agora.
 *
 * `alcancavel` separado de `ligado` de propósito: uma lâmpada desligada e uma
 * lâmpada que não responde exigem respostas diferentes do agente. Colapsar as
 * duas em um booleano faria "apague a luz" responder "pronto" para um
 * dispositivo que caiu da rede.
 */
export class EstadoDoDispositivo {
  private constructor(
    readonly ligado: boolean,
    readonly alcancavel: boolean,
  ) {}

  static ligado(): EstadoDoDispositivo {
    return new EstadoDoDispositivo(true, true)
  }

  static desligado(): EstadoDoDispositivo {
    return new EstadoDoDispositivo(false, true)
  }

  /** Último estado conhecido, mas o dispositivo não responde. */
  static inalcancavel(ultimoConhecido = false): EstadoDoDispositivo {
    return new EstadoDoDispositivo(ultimoConhecido, false)
  }

  get descricao(): string {
    if (!this.alcancavel) return 'sem resposta'
    return this.ligado ? 'ligado' : 'desligado'
  }
}
