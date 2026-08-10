import { Sessao, type PoliticaDeSessao } from '../../domain/entities/sessao.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import type { RepositorioDeSessoes } from '../../domain/ports/repositorio-de-sessoes.js'

/**
 * Sessões vivas, em memória.
 *
 * Cada `obterOuAbrir` varre as vencidas. É O(n) sobre um mapa que, num sistema
 * de um usuário, tem uma entrada — e evita um timer de limpeza que precisaria
 * ser desligado no encerramento do processo.
 */
export class RepositorioDeSessoesEmMemoria implements RepositorioDeSessoes {
  private readonly vivas = new Map<string, Sessao>()

  constructor(
    private readonly politica: PoliticaDeSessao,
    private readonly relogio: Relogio,
    private readonly novoId: () => string = () => crypto.randomUUID(),
  ) {}

  obterOuAbrir(id?: string): Sessao {
    this.descartarVencidas()

    if (id !== undefined) {
      const existente = this.vivas.get(id)
      if (existente !== undefined) return existente
    }

    const sessao = Sessao.iniciar(this.novoId(), this.politica, this.relogio)
    this.vivas.set(sessao.id, sessao)
    return sessao
  }

  private descartarVencidas(): void {
    for (const [id, sessao] of this.vivas) {
      if (sessao.expirou()) this.vivas.delete(id)
    }
  }
}
