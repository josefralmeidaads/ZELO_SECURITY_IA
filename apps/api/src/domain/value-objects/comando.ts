import { inversa, type Acao } from './acao.js'

/**
 * Intenção resolvida em ação executável sobre um alvo — apps/api/CLAUDE.md,
 * linguagem ubíqua.
 *
 * Guarda o `dispositivoId`, não o `Dispositivo`: o comando descreve o que
 * fazer, e o estado do aparelho pode ter mudado entre resolver e executar.
 */
export class Comando {
  private constructor(
    readonly acao: Acao,
    readonly dispositivoId: string,
  ) {}

  static de(acao: Acao, dispositivoId: string): Comando {
    return new Comando(acao, dispositivoId)
  }

  /** D17: o que desfaz este comando, quando existe desfazer. */
  desfazer(): Comando | undefined {
    const contrario = inversa(this.acao)
    return contrario === undefined
      ? undefined
      : new Comando(contrario, this.dispositivoId)
  }
}
