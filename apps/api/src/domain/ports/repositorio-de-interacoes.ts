import type { Interacao } from '../entities/interacao.js'

/**
 * O histórico que a timeline lê.
 *
 * D4 define retenção de 90 dias e D11 escolheu SQLite — os dois valem para a
 * persistência de verdade, que chega junto da memória pessoal na fase 6. Até
 * lá o adapter é de memória, e a port já está no lugar certo para a troca não
 * tocar em caso de uso nenhum.
 */
export interface RepositorioDeInteracoes {
  guardar(interacao: Interacao): void

  /** Da mais recente para a mais antiga. */
  listar(limite: number): readonly Interacao[]

  contar(): number
}
