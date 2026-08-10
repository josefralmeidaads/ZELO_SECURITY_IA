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
    interacaoId: z.string(),
    resposta: z.string(),
    primeiraPalavraMs: z.number(),
    totalMs: z.number(),
    /**
     * Como o enunciado foi entendido — `comando`, `conversa`,
     * `pedir_desambiguacao`... É o que a timeline mostra, e o que permite
     * saber que uma resposta veio da casa e não do LLM.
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

// ---------------------------------------------------------------------------
// Painel — fase 5
// ---------------------------------------------------------------------------

/**
 * Uma etapa cronometrada, como a timeline exibe.
 *
 * `alvoMs` viaja junto do gasto de propósito: o painel não deveria manter uma
 * segunda cópia do orçamento de D6, porque duas cópias divergem.
 */
export const EtapaMedidaSchema = z.object({
  nome: z.string(),
  duracaoMs: z.number(),
  alvoMs: z.number().optional(),
})

export type EtapaMedida = z.infer<typeof EtapaMedidaSchema>

export const ComandoExecutadoSchema = z.object({
  acao: z.string(),
  dispositivoId: z.string(),
  dispositivo: z.string(),
})

export type ComandoExecutado = z.infer<typeof ComandoExecutadoSchema>

/**
 * A cadeia que a tela de histórico mostra:
 * `áudio → transcrição → intenção → comando → resultado`.
 *
 * apps/web/CLAUDE.md: "Quando o agente errar (e vai errar), essa cadeia diz
 * **onde**." Por isso `confianca` e `intencao` vêm separados do texto — sem
 * eles não dá para distinguir STT ruim de intenção mal resolvida.
 */
export const InteracaoSchema = z.object({
  id: z.string(),
  sessaoId: z.string(),
  iniciadaEm: z.string(),
  enunciado: z.string(),
  confianca: z.number().optional(),
  intencao: z.string().optional(),
  resposta: z.string(),
  resultado: z.enum(['sucesso', 'falha', 'ambigua', 'abandonada']),
  comandos: z.array(ComandoExecutadoSchema),
  etapas: z.array(EtapaMedidaSchema),
  /** Veio do modelo, ou o domínio resolveu sozinho? */
  origem: z.enum(['dominio', 'llm']),
})

export type Interacao = z.infer<typeof InteracaoSchema>

/**
 * Qual voz está ativa, e de onde veio a decisão.
 *
 * D8: a tela **exibe** a voz ativa, o nome da variável e o valor lido — e não
 * oferece troca. `ativa` vem do processo de voz, `declarada` vem do ambiente
 * da API: quando divergem, alguém subiu o pipeline com outra configuração, e
 * é exatamente esse o caso que não pode passar despercebido numa gravação.
 */
export const VozAtivaSchema = z.object({
  declarada: z.enum(['publica', 'privada']),
  variavel: z.literal('VOICE_PROFILE'),
  valorLido: z.string(),
  /** Identificador reportado pelo pipeline, ex. `piper:pt_BR-faber-medium`. */
  ativa: z.string().optional(),
  vistaEm: z.string().optional(),
})

export type VozAtiva = z.infer<typeof VozAtivaSchema>

export const DiagnosticoSchema = z.object({
  fase: z.number().int(),
  modeloLocal: z.string(),
  nuvemHabilitada: z.boolean(),
  voz: VozAtivaSchema,
  interacoes: z.number().int(),
  /** Mediana por etapa sobre o histórico em memória. */
  medianasMs: z.array(EtapaMedidaSchema),
  orcamentoTotalMs: z.number(),
})

export type Diagnostico = z.infer<typeof DiagnosticoSchema>

/**
 * O que o pipeline de voz reporta ao orquestrador.
 *
 * `ouvindo` nasce no wake word e é o único evento que o painel precisa ver com
 * latência de dezenas de milissegundos — é o feedback de "ele te ouviu".
 */
export const EventoDoPipelineSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('ouvindo'),
    confianca: z.number().min(0).max(1),
  }),
  z.object({ tipo: z.literal('silencio') }),
  z.object({
    tipo: z.literal('transcrevendo'),
  }),
  z.object({
    tipo: z.literal('pronto'),
    /** Identificador do sintetizador realmente carregado. */
    voz: z.string(),
  }),
])

export type EventoDoPipeline = z.infer<typeof EventoDoPipelineSchema>

/**
 * O que o painel recebe pelo WebSocket.
 *
 * apps/web/CLAUDE.md: "Estado de dispositivo e transcrição em andamento chegam
 * por WebSocket, não polling. O painel aberto durante um comando deve mostrar
 * a cadeia se formando ao vivo."
 */
export const EventoDoPainelSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('pipeline'), evento: EventoDoPipelineSchema }),
  z.object({ tipo: z.literal('interacao'), interacao: InteracaoSchema }),
  z.object({ tipo: z.literal('voz'), voz: VozAtivaSchema }),
])

export type EventoDoPainel = z.infer<typeof EventoDoPainelSchema>
