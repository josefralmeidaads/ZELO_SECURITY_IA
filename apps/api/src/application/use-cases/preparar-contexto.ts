import type { FatoPessoal } from '../../domain/entities/fato-pessoal.js'
import type { Interacao } from '../../domain/entities/interacao.js'
import type { RepositorioDeMemoria } from '../../domain/ports/repositorio-de-memoria.js'
import type { SeletorDeModelo } from '../../domain/services/seletor-de-modelo.js'
import type { DecisaoDeRoteamento } from '../../domain/value-objects/destino-llm.js'
import type { Enunciado } from '../../domain/value-objects/enunciado.js'
import type { Intencao } from '../../domain/value-objects/intencao.js'
import type { AutorizarCompartilhamento } from './autorizar-compartilhamento.js'

export interface ContextoDaConversa {
  readonly fatos: readonly FatoPessoal[]
  readonly decisao: DecisaoDeRoteamento
}

export interface DependenciasDeContexto {
  readonly memoria: RepositorioDeMemoria
  readonly seletor: SeletorDeModelo
  readonly autorizar: AutorizarCompartilhamento
}

/**
 * Monta o contexto de uma conversa: que fatos entram e para onde ela vai.
 *
 * É aqui que as regras 4 e 5 de `SeletorDeModelo` acontecem, porque envolvem
 * I/O e o serviço de domínio é puro:
 *
 * ```
 * 4. destino = nuvem E há fato pessoal no contexto → PEDIR AUTORIZAÇÃO
 * 5. autorização negada                           → responder com o local
 * ```
 *
 * **Negar não quebra a conversa.** A regra 5 é literal: a resposta vem do
 * modelo local, ainda que pior. Uma recusa que travasse o agente ensinaria o
 * usuário a sempre autorizar — que é o oposto do que o portão existe para
 * fazer.
 */
export class PrepararContexto {
  constructor(private readonly deps: DependenciasDeContexto) {}

  async executar(
    interacao: Interacao,
    enunciado: Enunciado,
    intencao: Intencao,
  ): Promise<ContextoDaConversa> {
    const memoria = await this.deps.memoria.carregar()
    const fatos = memoria.relevantesPara(enunciado.texto)

    let decisao = this.deps.seletor.decidir(enunciado, intencao)

    if (decisao.destino === 'nuvem') {
      const veredicto = await this.deps.autorizar.autorizar({
        interacaoId: interacao.id,
        destino: 'nuvem',
        fatos,
        payload: montarPayload(enunciado, fatos),
      })

      if (!veredicto.concedida) {
        decisao = {
          destino: 'local',
          motivo: `nuvem recusada (${veredicto.motivo}) — respondendo local`,
        }
      }
    }

    interacao.registrarRoteamento(decisao, fatos.length)
    return { fatos, decisao }
  }
}

/**
 * O texto exato que sairia da máquina.
 *
 * Montado aqui, e não no apresentador, porque é ele que vai para o hash de D4 e
 * para a tela — e as duas coisas precisam ser o **mesmo** texto. Se o diálogo
 * mostrasse um resumo e o hash cobrisse outra coisa, o registro de auditoria
 * estaria descrevendo algo que ninguém aprovou.
 */
function montarPayload(
  enunciado: Enunciado,
  fatos: readonly FatoPessoal[],
): string {
  const linhas = [`Pergunta: ${enunciado.texto}`]
  if (fatos.length > 0) {
    linhas.push('', 'O que sabemos sobre o usuário:')
    for (const fato of fatos) linhas.push(`- ${fato.texto}`)
  }
  return linhas.join('\n')
}
