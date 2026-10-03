import type { PerfilGravado } from '../value-objects/perfil-de-maquina.js'

/**
 * Onde fica o perfil escolhido no painel.
 *
 * Quem lê primeiro é o `infra/dev.mjs`, ao subir as peças — por isso o
 * adapter grava num arquivo que ele consegue ler sem a API no ar.
 */
export interface RepositorioDePerfil {
  /** `null`: ninguém escolheu, e o Zelo sobe como sempre subiu. */
  ler(): PerfilGravado | null
  gravar(perfil: PerfilGravado): void
}
