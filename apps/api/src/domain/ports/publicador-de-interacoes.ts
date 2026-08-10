import type { Interacao } from '../entities/interacao.js'

/**
 * Avisa quem estiver olhando que uma interação terminou.
 *
 * Recebe o agregado, não um DTO de transporte: quem traduz para o formato do
 * WebSocket é a infraestrutura. O domínio não deveria saber que existe um
 * painel do outro lado — amanhã pode ser um log, um satélite ou nada.
 */
export interface PublicadorDeInteracoes {
  publicar(interacao: Interacao): void
}
