import { ErroDeDominio } from '@zelo/domain-core'

/**
 * O agente só responde a alguém. Registrar duas respostas seguidas, ou uma
 * resposta em sessão vazia, significa que o caso de uso perdeu o par
 * pergunta/resposta — e uma janela de contexto desalinhada faz o LLM responder
 * à fala errada nos turnos seguintes.
 */
export class RespostaSemEnunciado extends ErroDeDominio {
  readonly codigo = 'resposta_sem_enunciado'

  constructor(sessaoId: string) {
    super(
      `Sessão ${sessaoId}: tentativa de registrar resposta sem um enunciado imediatamente antes.`,
    )
  }
}
