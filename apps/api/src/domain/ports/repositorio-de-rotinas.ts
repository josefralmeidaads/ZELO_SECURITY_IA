import type { Rotina } from '../entities/rotina.js'

/**
 * As rotinas configuradas — frases que o usuário ensinou ao agente.
 *
 * Escrita incluída porque desde a fase 7 elas são conteúdo criado pelo painel,
 * como os fatos pessoais. Ficavam no `casa.json` junto dos dispositivos, e
 * isso misturava duas coisas de natureza diferente: dispositivo tem
 * credencial e muda quando a casa muda; rotina é o jeito de falar do usuário
 * e muda quando ele quiser.
 */
export interface RepositorioDeRotinas {
  listar(): Promise<readonly Rotina[]>
  guardar(rotina: Rotina): Promise<void>
  esquecer(id: string): Promise<boolean>
}
