import type { Rotina } from '../entities/rotina.js'

/**
 * As rotinas configuradas na casa.
 *
 * Port separada do `ControladorDeDispositivos` porque as duas mudam por
 * motivos diferentes: dispositivo entra e sai da casa, rotina é o jeito de
 * falar do usuário. Hoje ambas vêm do mesmo arquivo; quando a fase de rotinas
 * ganhar tela, só esta troca de adapter.
 */
export interface RepositorioDeRotinas {
  listar(): Promise<readonly Rotina[]>
}
