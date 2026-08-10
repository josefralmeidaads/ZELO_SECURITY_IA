import type { Turno } from '../value-objects/turno.js'

/**
 * Port de conversa livre: texto entra, texto sai, em pedaços.
 *
 * `apps/api/CLAUDE.md` desenha `InterpretadorDeLinguagem` com dois métodos —
 * `interpretar` e `conversar`. Aqui só existe o segundo, por dois motivos:
 *
 * - **ISP.** "Ports pequenas e específicas." Interpretar enunciado em
 *   `Intencao` é trabalho do `ResolvedorDeIntencao`, que nasce na fase 4.
 *   Um adapter de fase 2 não deve ser obrigado a implementar método morto.
 * - **Streaming.** `Promise<Resposta>` não serve ao orçamento de latência de
 *   D6: o alvo é a **primeira palavra** em menos de 1,5s, não a resposta
 *   inteira. Isso exige `AsyncIterable`, não `Promise`.
 *
 * O adapter recebe os turnos e monta o prompt — a persona é infraestrutura de
 * LLM (`infrastructure/llm/persona/`), nunca conteúdo de domínio.
 */
export interface Conversador {
  /** Modelo em uso. Vai para a timeline e para a tela de diagnóstico. */
  readonly identificador: string

  /**
   * Emite a resposta em pedaços, na ordem. Não acumula: quem quiser o texto
   * inteiro concatena.
   */
  conversar(
    turnos: readonly Turno[],
    contexto?: ContextoDoModelo,
    sinal?: AbortSignal,
  ): AsyncIterable<string>
}

/**
 * O que o modelo sabe além da conversa.
 *
 * `fatos` já vem filtrado pelo teto de D10 e, quando o destino é a nuvem, já
 * passou pelo `AutorizadorDeCompartilhamento`. O adapter não decide nada sobre
 * eles — só os injeta no prompt.
 */
export interface ContextoDoModelo {
  readonly fatos: readonly string[]
}
