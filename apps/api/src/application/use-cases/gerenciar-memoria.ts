import { FatoPessoal } from '../../domain/entities/fato-pessoal.js'
import type { MemoriaPessoal } from '../../domain/entities/memoria-pessoal.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import type { RepositorioDeCompartilhamentos } from '../../domain/ports/repositorio-de-compartilhamentos.js'
import type { RepositorioDeMemoria } from '../../domain/ports/repositorio-de-memoria.js'
import type {
  OrigemDoFato,
  Sensibilidade,
} from '../../domain/value-objects/sensibilidade.js'

export interface DependenciasDeMemoria {
  readonly memoria: RepositorioDeMemoria
  readonly compartilhamentos: RepositorioDeCompartilhamentos
  readonly relogio: Relogio
  readonly novoId: () => string
}

export class RegistrarFatoPessoal {
  constructor(private readonly deps: DependenciasDeMemoria) {}

  /**
   * `novo` distingue "guardei" de "já sabia".
   *
   * O agregado recusa duplicata em silêncio, e quem chama precisa saber qual
   * dos dois aconteceu: por voz, responder "guardado" a algo que já estava lá
   * faz o usuário acreditar que ensinou duas coisas quando ensinou uma.
   */
  async executar(dados: {
    texto: string
    origem: OrigemDoFato
    sensibilidade: Sensibilidade
  }): Promise<{ fato: FatoPessoal; novo: boolean }> {
    const fato = FatoPessoal.de({
      id: this.deps.novoId(),
      texto: dados.texto,
      origem: dados.origem,
      sensibilidade: dados.sensibilidade,
      registradoEm: this.deps.relogio.agora(),
    })

    // Passa pelo agregado antes do disco: é ele que recusa duplicata, e
    // gravar primeiro deixaria a duplicata no banco de qualquer jeito.
    const memoria = await this.deps.memoria.carregar()
    const antes = memoria.quantidade
    memoria.lembrar(fato)

    const novo = memoria.quantidade > antes
    if (novo) {
      await this.deps.memoria.registrar(fato)
    }

    return { fato, novo }
  }
}

/**
 * Esquecer é remover de verdade — invariante 3 de `MemoriaPessoal`.
 *
 * E propaga: D4 manda apagar os payloads integrais que contenham o fato,
 * **preservando o registro do evento** sem o conteúdo. "A trilha de auditoria
 * sobrevive; o dado, não."
 *
 * A cascata é parte deste caso de uso, e não um job noturno, porque um job que
 * atrasa deixa o dado no disco enquanto atrasa — e o usuário achou que tinha
 * apagado no momento em que clicou.
 */
export class EsquecerFatoPessoal {
  constructor(private readonly deps: DependenciasDeMemoria) {}

  async executar(
    id: string,
  ): Promise<{ removido: boolean; payloadsApagados: number }> {
    const removido = await this.deps.memoria.esquecer(id)
    const payloadsApagados =
      await this.deps.compartilhamentos.descartarConteudoDoFato(id)

    return { removido, payloadsApagados }
  }
}

export class ConsultarMemoria {
  constructor(private readonly memoria: RepositorioDeMemoria) {}

  carregar(): Promise<MemoriaPessoal> {
    return this.memoria.carregar()
  }
}
