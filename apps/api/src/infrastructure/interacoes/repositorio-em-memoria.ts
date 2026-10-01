import type { Interacao as InteracaoDTO } from '@zelo/contracts'

import type { Interacao } from '../../domain/entities/interacao.js'
import type { RepositorioDeInteracoes } from '../../domain/ports/repositorio-de-interacoes.js'
import type { ConsultaDeInteracoes } from '../painel/consulta-de-interacoes.js'
import { paraDTO } from '../painel/mapeador.js'

/**
 * Histórico em memória, com teto.
 *
 * Desde a fase 6 o padrão é o adapter SQLite (D11). Este continua existindo
 * para teste: `criarServidor` em memória não deveria tocar em disco, e um
 * teste que precisa apagar arquivo entre execuções é um teste que vaza estado.
 *
 * O teto não é otimização: sem ele, um processo que fica dias no ar acumula
 * todas as interações e a memória cresce sem limite.
 */
export class RepositorioDeInteracoesEmMemoria
  implements RepositorioDeInteracoes, ConsultaDeInteracoes
{
  private readonly recentes: InteracaoDTO[] = []

  constructor(private readonly teto = 200) {}

  guardar(interacao: Interacao): void {
    this.recentes.unshift(paraDTO(interacao))
    while (this.recentes.length > this.teto) this.recentes.pop()
  }

  listar(limite: number): readonly InteracaoDTO[] {
    return this.recentes.slice(0, Math.max(0, limite))
  }

  contar(): number {
    return this.recentes.length
  }
}
