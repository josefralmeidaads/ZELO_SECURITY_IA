import { FatoVazio } from '../errors/fato-vazio.js'
import type {
  OrigemDoFato,
  Sensibilidade,
} from '../value-objects/sensibilidade.js'
import { palavras } from '../value-objects/texto.js'

/**
 * Palavras que não distinguem nada em português.
 *
 * Já normalizadas (sem acento, minúsculas) porque é assim que `palavras` as
 * entrega. A lista é curta de propósito: cortar demais faria um fato deixar de
 * ser recuperado quando devia, e o custo de errar para esse lado é o agente
 * parecer que esqueceu.
 */
const VAZIAS = new Set([
  'para',
  'pelo',
  'pela',
  'como',
  'quando',
  'onde',
  'porque',
  'que',
  'com',
  'sem',
  'dos',
  'das',
  'nos',
  'nas',
  'uma',
  'uns',
  'umas',
  'meu',
  'minha',
  'seu',
  'sua',
  'este',
  'esta',
  'isso',
  'aquilo',
  'muito',
  'mais',
  'menos',
  'tem',
  'ter',
  'sou',
  'era',
  'foi',
  'ser',
  'estou',
  'esta',
  'pelos',
  'pelas',
])

/**
 * Informação sobre o usuário que persiste entre sessões.
 *
 * Invariantes 1 e 2 de `MemoriaPessoal` (apps/api/CLAUDE.md) vivem aqui, no
 * construtor: **todo** fato tem origem e data, **todo** fato tem
 * classificação de sensibilidade. Não há como montar um fato sem elas — é o
 * que garante que a regra de compartilhamento sempre tenha o que consultar.
 */
export class FatoPessoal {
  private constructor(
    readonly id: string,
    readonly texto: string,
    readonly origem: OrigemDoFato,
    readonly sensibilidade: Sensibilidade,
    readonly registradoEm: Date,
  ) {}

  static de(dados: {
    id: string
    texto: string
    origem: OrigemDoFato
    sensibilidade: Sensibilidade
    registradoEm: Date
  }): FatoPessoal {
    const texto = dados.texto.trim()
    if (texto === '') throw new FatoVazio()

    return new FatoPessoal(
      dados.id,
      texto,
      dados.origem,
      dados.sensibilidade,
      new Date(dados.registradoEm),
    )
  }

  /**
   * Termos usados para casar o fato com um enunciado.
   *
   * Palavra vazia casa com tudo, e um fato que casa com tudo é recuperado
   * sempre — o que estoura a métrica de 40% de D10 e transforma a autorização
   * em fadiga.
   *
   * Filtrar por comprimento não basta: "para", "como" e "quando" têm quatro
   * ou mais letras e continuam casando com metade das frases em português.
   * Daí a lista explícita em `VAZIAS`.
   */
  get termos(): readonly string[] {
    return palavras(this.texto).filter(
      (palavra) => palavra.length > 2 && !VAZIAS.has(palavra),
    )
  }

  /** Quantos termos deste fato aparecem no enunciado. */
  relevanciaPara(enunciado: string): number {
    const ditas = new Set(palavras(enunciado))
    return this.termos.filter((termo) => ditas.has(termo)).length
  }
}
