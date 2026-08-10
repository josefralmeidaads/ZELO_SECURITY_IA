import { ErroDeDominio } from '@iron/domain-core'

/** Fato sem texto não é fato. Guardá-lo só suja a memória e a busca. */
export class FatoVazio extends ErroDeDominio {
  readonly codigo = 'fato_vazio'

  constructor() {
    super('Fato pessoal sem texto.')
  }
}
