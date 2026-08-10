import type { NomeDeEtapa } from './etapa-da-interacao.js'

/**
 * O orçamento de D6, em um lugar só.
 *
 * Está no domínio porque latência é o requisito não-funcional dominante deste
 * produto — a mesma razão pela qual D2 pôs o cronômetro no agregado. E porque
 * ter uma segunda cópia no painel garantiria que as duas divergissem: por isso
 * o alvo viaja junto da medição no contrato, em vez de ser reimplementado lá.
 *
 * `execucao` não tem alvo de propósito: D6 tirou o dispositivo do caminho
 * crítico — "o agente fala antes de a luz responder". Medir continua útil;
 * cobrar, não.
 */
export const ALVOS_MS: Partial<Record<NomeDeEtapa, number>> = {
  captura: 200,
  transcricao: 800,
  resolucao: 100,
  roteamento: 1_500,
  sintese: 300,
}

/** Total percebido, ponta a ponta. */
export const ORCAMENTO_TOTAL_MS = 2_900

export function alvoDaEtapa(nome: string): number | undefined {
  return ALVOS_MS[nome as NomeDeEtapa]
}
