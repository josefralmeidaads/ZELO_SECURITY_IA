import type { Conversador } from '../../../domain/ports/conversador.js'

/**
 * O lugar do LLM nos perfis sem Ollama (`baixo` e `medio`).
 *
 * Comando que as regras reconhecem nunca chega aqui (fase 4). O que chega é
 * conversa — e a resposta é uma frase pronta, em vez de um erro de conexão
 * com um Ollama que não foi instalado de propósito.
 */
export class ConversadorDesligado implements Conversador {
  readonly identificador: string

  constructor(perfil?: string) {
    this.identificador =
      perfil === undefined ? 'sem conversa' : `sem conversa (perfil ${perfil})`
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- a port é um iterável assíncrono; aqui não há o que esperar
  async *conversar(): AsyncIterable<string> {
    yield 'Senhor, a conversa não está ligada nesta instalação. Os comandos, as câmeras e os avisos seguem normais.'
  }
}
