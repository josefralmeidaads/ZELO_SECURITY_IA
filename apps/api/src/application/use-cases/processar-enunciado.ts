import { Interacao } from '../../domain/entities/interacao.js'
import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import type { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import type { Enunciado } from '../../domain/value-objects/enunciado.js'
import type { Intencao } from '../../domain/value-objects/intencao.js'

/**
 * O que fazer depois de processar o enunciado.
 *
 * `conversar` não carrega texto: quem responde é o LLM, em streaming, e
 * materializar a resposta aqui jogaria fora a única coisa que faz o orçamento
 * de D6 fechar.
 */
export type Desfecho =
  | {
      readonly tipo: 'responder'
      readonly texto: string
      readonly interacao: Interacao
    }
  | { readonly tipo: 'conversar'; readonly interacao: Interacao }

export interface DependenciasDeProcessamento {
  readonly resolvedor: ResolvedorDeIntencao
  readonly controlador: ControladorDeDispositivos
  readonly relogio: Relogio
  readonly novoId: () => string
}

/**
 * Orquestra uma volta do agente: resolve a intenção, executa se for comando,
 * ou manda para o LLM.
 *
 * SRP (apps/api/CLAUDE.md): orquestra e mais nada. Quem resolve a intenção é o
 * `ResolvedorDeIntencao`; quem fala com a casa é o `ControladorDeDispositivos`;
 * quem conversa é o `Conversar`. Este caso de uso só decide a ordem e registra
 * a `Interacao`.
 *
 * **O comando nunca chega ao LLM.** Medido na fase 2: o modelo respondeu "A
 * luz da sala está acesa" sem que existisse lâmpada. Interceptar aqui é o que
 * torna a resposta verdadeira.
 */
export class ProcessarEnunciado {
  constructor(private readonly deps: DependenciasDeProcessamento) {}

  async executar(sessaoId: string, enunciado: Enunciado): Promise<Desfecho> {
    const interacao = Interacao.iniciar(
      this.deps.novoId(),
      sessaoId,
      enunciado,
      this.deps.relogio,
    )

    interacao.iniciarEtapa('resolucao')
    const dispositivos = await this.deps.controlador.listar()
    const intencao = this.deps.resolvedor.resolver(enunciado, dispositivos)
    interacao.encerrarEtapa('resolucao')
    interacao.registrarIntencao(intencao)

    if (intencao.tipo === 'conversa') {
      // Não conclui: quem fecha é quem terminar de transmitir a resposta.
      return { tipo: 'conversar', interacao }
    }

    if (intencao.tipo !== 'comando') {
      const texto = frasear(intencao)
      interacao.registrarResposta(texto)
      interacao.concluir(
        intencao.tipo === 'pedir_desambiguacao' ? 'ambigua' : 'falha',
      )
      return { tipo: 'responder', texto, interacao }
    }

    interacao.iniciarEtapa('execucao')
    const estado = await this.deps.controlador.aplicar(intencao.comando)
    interacao.encerrarEtapa('execucao')
    interacao.registrarComando(intencao.comando)

    if (!estado.alcancavel) {
      const texto = `${intencao.alvo.nome} não respondeu, senhor.`
      interacao.registrarResposta(texto)
      interacao.concluir('falha')
      return { tipo: 'responder', texto, interacao }
    }

    const texto = `Pronto, senhor. ${maiuscula(intencao.alvo.nome)} ${estado.ligado ? 'acesa' : 'apagada'}.`
    interacao.registrarResposta(texto)
    interacao.concluir('sucesso')
    return { tipo: 'responder', texto, interacao }
  }
}

/**
 * As respostas que não passam pelo LLM.
 *
 * Ficam aqui, e não no módulo da persona, porque não são prompt: são texto
 * final, curto e determinístico. Mandar "qual luz?" para um modelo de 8B custa
 * meio segundo e às vezes volta diferente — em resposta fixa, isso é só risco.
 * O tom segue o mesmo da persona: formal, curto, sem preâmbulo.
 */
function frasear(intencao: Intencao): string {
  switch (intencao.tipo) {
    case 'pedir_repeticao':
      return 'Não entendi bem, senhor. Pode repetir?'
    case 'pedir_desambiguacao': {
      const nomes = intencao.candidatos.map((d) => d.nome)
      return `Qual delas, senhor? ${listar(nomes)}.`
    }
    case 'resposta_de_erro':
      return intencao.mensagem
    default:
      return 'Pois não, senhor.'
  }
}

/** "a, b ou c" — como se fala, não como se serializa. */
function listar(nomes: readonly string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? ''
  return `${nomes.slice(0, -1).join(', ')} ou ${nomes.at(-1) ?? ''}`
}

function maiuscula(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1)
}
