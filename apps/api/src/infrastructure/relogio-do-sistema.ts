import type { Relogio } from '../domain/ports/relogio.js'

/**
 * O único lugar do orquestrador que pode ler o relógio da máquina.
 *
 * D2: nenhum `Date.now()` fora da infraestrutura.
 */
export class RelogioDoSistema implements Relogio {
  agora(): Date {
    return new Date()
  }
}
