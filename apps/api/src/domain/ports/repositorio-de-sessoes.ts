import type { Sessao } from '../entities/sessao.js'

/**
 * Guarda o contexto conversacional entre requisições.
 *
 * `obterOuAbrir` e não `buscar` + `criar`: quem chama não deveria decidir o
 * que fazer com uma sessão expirada — a invariante 2 diz que contexto velho
 * não influencia comando novo, e deixar essa escolha na borda é convidar a
 * borda a errar. Sessão vencida some e outra nasce, com id novo.
 *
 * Sem persistência de propósito. D11 escolheu SQLite para o que sobrevive
 * entre execuções — `FatoPessoal` e histórico de `Interacao`. Uma sessão morre
 * em minutos de silêncio; gravá-la em disco não compra nada.
 */
export interface RepositorioDeSessoes {
  obterOuAbrir(id?: string): Sessao
}
