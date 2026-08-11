import type { AvisadorDeEscuta } from '../../domain/ports/avisador-de-escuta.js'

/**
 * O aviso de escuta, entre o caso de uso e as rotas.
 *
 * Nasce antes do servidor, porque `ProcessarEnunciado` precisa dele no
 * construtor; as rotas se inscrevem depois, quando existem. É o mesmo desenho
 * do `HubDeEventos`, e resolve a mesma ordem invertida de criação.
 */
export class AvisoDeEscuta implements AvisadorDeEscuta {
  #ouvinte: ((ligado: boolean) => void) | undefined

  aoMudar(ouvinte: (ligado: boolean) => void): void {
    this.#ouvinte = ouvinte
  }

  ditando(ligado: boolean): void {
    this.#ouvinte?.(ligado)
  }
}
