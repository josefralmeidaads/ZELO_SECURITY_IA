import type { Interacao } from '../../domain/entities/interacao.js'
import type { RepositorioDeInteracoes } from '../../domain/ports/repositorio-de-interacoes.js'

/**
 * Histórico em memória, com teto.
 *
 * O teto não é otimização: sem ele, um processo que fica dias no ar acumula
 * todas as interações e a memória cresce sem limite — exatamente o defeito que
 * a invariante 1 da `Sessao` evita do outro lado.
 *
 * Não sobrevive a reinício. A persistência de verdade é D11 (SQLite com WAL) e
 * chega junto da memória pessoal, com a retenção de 90 dias de D4.
 */
export class RepositorioDeInteracoesEmMemoria implements RepositorioDeInteracoes {
  private readonly recentes: Interacao[] = []

  constructor(private readonly teto = 200) {}

  guardar(interacao: Interacao): void {
    this.recentes.unshift(interacao)
    while (this.recentes.length > this.teto) this.recentes.pop()
  }

  listar(limite: number): readonly Interacao[] {
    return this.recentes.slice(0, Math.max(0, limite))
  }

  contar(): number {
    return this.recentes.length
  }
}
