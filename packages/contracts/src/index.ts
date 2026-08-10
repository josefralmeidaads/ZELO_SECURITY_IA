import { z } from 'zod'

/** Resposta de `GET /saude`. Contrato compartilhado entre api e web. */
export const SaudeSchema = z.object({
  ok: z.literal(true),
  versao: z.string(),
  /** Fase do roadmap em que o sistema está. Aparece no painel de diagnóstico. */
  fase: z.number().int().min(0).max(9),
})

export type Saude = z.infer<typeof SaudeSchema>

/** Corpo de `POST /conversar`. Sem `sessaoId`, o orquestrador abre uma nova. */
export const PedidoDeConversaSchema = z.object({
  // `trim` antes do `min`: só espaço em branco é silêncio que o VAD deixou
  // passar, e isso tem que morrer na borda, não virar prompt.
  texto: z.string().trim().min(1),
  sessaoId: z.string().optional(),
  /**
   * Confiança do STT, quando existe. Alimenta a regra 1 do
   * `ResolvedorDeIntencao`: transcrição fraca vira pedido de repetição em vez
   * de comando executado no escuro. Ausente quando o texto veio do teclado.
   */
  confianca: z.number().min(0).max(1).optional(),
})

export type PedidoDeConversa = z.infer<typeof PedidoDeConversaSchema>

/**
 * Eventos NDJSON de `POST /conversar` — uma linha JSON por evento.
 *
 * NDJSON e não JSON único porque a fase 3 sintetiza voz **enquanto** o LLM
 * ainda escreve: o alvo de D6 é a primeira amostra de áudio em 300ms, e
 * esperar a resposta inteira estoura isso sozinho.
 *
 * `erro` é um evento, e não um status HTTP, porque depois do primeiro pedaço o
 * cabeçalho já foi enviado — falhar no meio do stream não tem outro canal.
 */
export const EventoDeConversaSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('pedaco'), texto: z.string() }),
  z.object({
    tipo: z.literal('fim'),
    sessaoId: z.string(),
    resposta: z.string(),
    primeiraPalavraMs: z.number(),
    totalMs: z.number(),
    /**
     * Como o enunciado foi entendido — `comando`, `conversa`,
     * `pedir_desambiguacao`... É o que a timeline da fase 5 mostra, e o que
     * permite saber que uma resposta veio da casa e não do LLM.
     */
    intencao: z.string(),
    /** Duração por etapa (D2). Alimenta a tabela de latência de D6. */
    etapasMs: z.record(z.string(), z.number()),
  }),
  z.object({
    tipo: z.literal('erro'),
    codigo: z.string(),
    mensagem: z.string(),
  }),
])

export type EventoDeConversa = z.infer<typeof EventoDeConversaSchema>
