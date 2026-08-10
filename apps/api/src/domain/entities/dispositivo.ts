import type { Acao } from '../value-objects/acao.js'
import { Comodo } from '../value-objects/comodo.js'
import { EstadoDoDispositivo } from '../value-objects/estado-do-dispositivo.js'
import { contemExpressao } from '../value-objects/texto.js'

/** Tipos que a casa conhece hoje. Luz é o que existe; o resto chega na fase 7. */
export type TipoDeDispositivo = 'luz' | 'tomada'

/**
 * Como o usuário chama cada tipo em voz alta.
 *
 * Isto é linguagem ubíqua, não configuração: é o vocabulário que o
 * `ResolvedorDeIntencao` usa para saber que "apague o abajur" fala de uma luz.
 */
const SINONIMOS: Record<TipoDeDispositivo, readonly string[]> = {
  luz: ['luz', 'luzes', 'lampada', 'lampadas', 'abajur', 'iluminacao'],
  tomada: ['tomada', 'tomadas', 'plugue'],
}

/** Toda palavra que faz um enunciado falar de algum dispositivo. */
export const VOCABULARIO_DE_DISPOSITIVO: readonly string[] =
  Object.values(SINONIMOS).flat()

/**
 * Agregado raiz (apps/api/CLAUDE.md §Agregados): id, nome amigável, cômodo,
 * tipo, capacidades, estado conhecido.
 *
 * Imutável. O controlador devolve o estado novo e a aplicação troca o
 * agregado — um agregado que se altera sozinho depois de uma chamada de rede
 * esconde a falha quando a rede mente.
 */
export class Dispositivo {
  private constructor(
    readonly id: string,
    readonly nome: string,
    readonly comodo: Comodo,
    readonly tipo: TipoDeDispositivo,
    readonly capacidades: readonly Acao[],
    readonly estado: EstadoDoDispositivo,
  ) {}

  static de(dados: {
    id: string
    nome: string
    comodo: string
    tipo: TipoDeDispositivo
    capacidades?: readonly Acao[]
    estado?: EstadoDoDispositivo
  }): Dispositivo {
    return new Dispositivo(
      dados.id,
      dados.nome,
      Comodo.de(dados.comodo),
      dados.tipo,
      dados.capacidades ?? ['ligar', 'desligar'],
      dados.estado ?? EstadoDoDispositivo.desligado(),
    )
  }

  comEstado(estado: EstadoDoDispositivo): Dispositivo {
    return new Dispositivo(
      this.id,
      this.nome,
      this.comodo,
      this.tipo,
      this.capacidades,
      estado,
    )
  }

  aceita(acao: Acao): boolean {
    return this.capacidades.includes(acao)
  }

  /** O enunciado fala deste tipo de coisa? ("acenda a **luz**") */
  ehMencionadoPorTipo(enunciado: string): boolean {
    return SINONIMOS[this.tipo].some((sinonimo) =>
      contemExpressao(enunciado, sinonimo),
    )
  }

  /** O enunciado chama este aparelho pelo nome? ("acenda o **abajur do canto**") */
  ehMencionadoPorNome(enunciado: string): boolean {
    return contemExpressao(enunciado, this.nome)
  }

  estaNoComodo(enunciado: string): boolean {
    return this.comodo.ehMencionadoEm(enunciado)
  }
}
