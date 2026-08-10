import type { Sessao } from '../../domain/entities/sessao.js'
import type {
  ContextoDoModelo,
  Conversador,
} from '../../domain/ports/conversador.js'
import type { Enunciado } from '../../domain/value-objects/enunciado.js'

/**
 * Caso de uso da fase 2: o agente conversa.
 *
 * SRP (apps/api/CLAUDE.md): orquestra a sessão e o port. Não resolve intenção,
 * não escolhe destino de LLM, não sintetiza voz — cada uma dessas coisas chega
 * numa fase própria, ao lado deste caso de uso e não dentro dele.
 */
export class Conversar {
  constructor(private readonly conversador: Conversador) {}

  /**
   * Registra o enunciado, transmite a resposta em pedaços e só então fecha o
   * turno do agente na sessão.
   *
   * A ordem importa: gravar a resposta na sessão **depois** do último pedaço
   * garante que uma conversa interrompida no meio não deixe meia resposta
   * fingindo de contexto completo nos turnos seguintes.
   */
  async *executar(
    sessao: Sessao,
    enunciado: Enunciado,
    contexto?: ContextoDoModelo,
    sinal?: AbortSignal,
  ): AsyncIterable<string> {
    sessao.ouvir(enunciado)

    const pedacos: string[] = []
    for await (const pedaco of this.conversador.conversar(
      sessao.turnos,
      contexto,
      sinal,
    )) {
      pedacos.push(pedaco)
      yield pedaco
    }

    sessao.responder(pedacos.join(''))
  }
}
