import type {
  SituacaoDaConversa,
  VerificadorDeConversa,
} from '../../domain/ports/verificador-de-conversa.js'

const PRAZO_MS = 2_500

/** Os nomes dos modelos na resposta do `/api/tags` — ou nenhum, se não for ela. */
export function lerModelos(corpo: unknown): string[] {
  const modelos = (corpo as { models?: unknown } | null)?.models
  if (!Array.isArray(modelos)) return []
  return modelos.flatMap((modelo: unknown) => {
    const nome = (modelo as { name?: unknown } | null)?.name
    return typeof nome === 'string' ? [nome] : []
  })
}

/**
 * Pergunta ao Ollama local o que ele tem (`/api/tags`).
 *
 * Só leitura, e só nesta máquina: o endereço é o `OLLAMA_URL` de sempre. Sem
 * resposta em 2,5 s vale como "não está no ar" — é o que a tela precisa dizer.
 */
export class OllamaInstalado implements VerificadorDeConversa {
  readonly #url: string

  constructor(url: string) {
    this.#url = url.replace(/\/$/, '')
  }

  async conferir(): Promise<SituacaoDaConversa> {
    try {
      const resposta = await fetch(`${this.#url}/api/tags`, {
        signal: AbortSignal.timeout(PRAZO_MS),
      })
      if (!resposta.ok) return { responde: false, modelos: [] }
      return { responde: true, modelos: lerModelos(await resposta.json()) }
    } catch {
      return { responde: false, modelos: [] }
    }
  }
}
