import { EnunciadoVazio } from '../errors/enunciado-vazio.js'

/**
 * O que o usuário falou, já transcrito (apps/api/CLAUDE.md, linguagem ubíqua).
 *
 * `confianca` vem do STT e é opcional: na fase 2 o texto entra pelo teclado e
 * não há confiança a declarar. Quando o pipeline de voz plugar aqui, ela passa
 * a alimentar a regra 1 do `ResolvedorDeIntencao` — transcrição fraca vira
 * pedido de repetição, não chute.
 */
export class Enunciado {
  private constructor(
    readonly texto: string,
    readonly confianca: number | undefined,
  ) {}

  static de(texto: string, confianca?: number): Enunciado {
    const limpo = texto.trim()
    if (limpo === '') throw new EnunciadoVazio()
    return new Enunciado(limpo, confianca)
  }
}
