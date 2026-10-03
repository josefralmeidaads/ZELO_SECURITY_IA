import { ErroDeDominio } from '@zelo/domain-core'

/** O painel pediu um perfil que não está entre baixo, médio, alto e ultra. */
export class PerfilDesconhecido extends ErroDeDominio {
  readonly codigo = 'perfil_desconhecido'

  constructor(perfil: string) {
    super(`Perfil de máquina desconhecido: ${perfil}.`)
  }
}
