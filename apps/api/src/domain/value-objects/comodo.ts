import { contemExpressao, normalizar } from './texto.js'

/**
 * Onde o dispositivo fica.
 *
 * O vocabulário abaixo não é a lista de cômodos da casa — é a lista de
 * palavras que, ditas em voz alta, **são** nome de cômodo. Serve para uma
 * distinção que muda a resposta do agente:
 *
 * - "acenda a luz"           → nenhum cômodo dito, todas as luzes são candidatas
 * - "acenda a luz da sala"   → cômodo dito e conhecido, filtra
 * - "acenda a luz da garagem" → cômodo dito, mas sem dispositivo lá
 *
 * Sem isso, o terceiro caso vira "qual delas, senhor?" seguido da lista de
 * luzes de outros cômodos — pergunta que não ajuda ninguém.
 */
const COMODOS_FALADOS: readonly string[] = [
  'sala',
  'sala de jantar',
  'sala de estar',
  'cozinha',
  'quarto',
  'suite',
  'banheiro',
  'lavabo',
  'varanda',
  'sacada',
  'garagem',
  'escritorio',
  'corredor',
  'quintal',
  'area de servico',
  'lavanderia',
  'despensa',
  'closet',
  'entrada',
]

export class Comodo {
  private constructor(readonly nome: string) {}

  static de(nome: string): Comodo {
    // Sem validação contra a lista: o usuário nomeia o cômodo como quiser, e
    // recusar "ateliê" porque não está no vocabulário seria arrogância.
    return new Comodo(nome.trim())
  }

  ehMencionadoEm(texto: string): boolean {
    return contemExpressao(texto, this.nome)
  }

  /**
   * O enunciado nomeia algum cômodo — dos conhecidos da casa ou do vocabulário
   * comum?
   */
  static algumMencionadoEm(
    texto: string,
    daCasa: readonly Comodo[] = [],
  ): boolean {
    const candidatos = [
      ...daCasa.map((comodo) => normalizar(comodo.nome)),
      ...COMODOS_FALADOS,
    ]
    return candidatos.some((nome) => contemExpressao(texto, nome))
  }
}
