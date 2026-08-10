import type { Interacao } from '../../domain/entities/interacao.js'
import type { PublicadorDeInteracoes } from '../../domain/ports/publicador-de-interacoes.js'
import type { RepositorioDeInteracoes } from '../../domain/ports/repositorio-de-interacoes.js'

/**
 * Fecha a interação, guarda no histórico e avisa o painel.
 *
 * Existe como caso de uso próprio porque os dois efeitos andam juntos e a
 * ordem importa: guardar antes de publicar garante que um painel que recarregue
 * ao receber o evento encontre a interação no histórico.
 */
export class RegistrarInteracao {
  constructor(
    private readonly repositorio: RepositorioDeInteracoes,
    private readonly publicador: PublicadorDeInteracoes,
  ) {}

  executar(interacao: Interacao): void {
    this.repositorio.guardar(interacao)
    this.publicador.publicar(interacao)
  }
}
