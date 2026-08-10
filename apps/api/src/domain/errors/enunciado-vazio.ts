import { ErroDeDominio } from '@iron/domain-core'

/** Transcrição vazia não é enunciado — é silêncio que o VAD deixou passar. */
export class EnunciadoVazio extends ErroDeDominio {
  readonly codigo = 'enunciado_vazio'

  constructor() {
    super('Enunciado sem texto: não há o que responder.')
  }
}
