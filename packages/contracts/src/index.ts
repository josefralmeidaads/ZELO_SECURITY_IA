import { z } from 'zod'

/** Resposta de `GET /saude`. Contrato compartilhado entre api e web. */
export const SaudeSchema = z.object({
  ok: z.literal(true),
  versao: z.string(),
  /** Fase do roadmap em que o sistema está. Aparece no painel de diagnóstico. */
  fase: z.number().int().min(0).max(9),
})

export type Saude = z.infer<typeof SaudeSchema>
