/**
 * As câmeras salvas, achadas pelo nome dito — "a câmera do quintal".
 *
 * Port porque quem sabe quais câmeras existem é a infraestrutura (o "Config.
 * Câmera"), e o caso de uso só precisa perguntar.
 */
export interface CatalogoDeCameras {
  /**
   * Torna principal a câmera com esse nome (a que a voz move e o painel abre).
   * Devolve o nome como está salvo, ou nada se nenhuma casar.
   */
  escolherPorNome(nome: string): string | undefined
  nomes(): string[]
}
