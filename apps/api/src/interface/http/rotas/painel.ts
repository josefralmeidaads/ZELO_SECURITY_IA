import type { FastifyInstance } from 'fastify'

import {
  EventoDoPipelineSchema,
  type Diagnostico,
  type EtapaMedida,
  type Interacao as InteracaoDTO,
  type VozAtiva,
} from '@iron/contracts'

import type { RepositorioDeInteracoes } from '../../../domain/ports/repositorio-de-interacoes.js'
import {
  alvoDaEtapa,
  ORCAMENTO_TOTAL_MS,
} from '../../../domain/value-objects/orcamento-de-latencia.js'
import type { Ambiente } from '../../../infrastructure/config/ambiente.js'
import type { ConsultaDeInteracoes } from '../../../infrastructure/painel/consulta-de-interacoes.js'
import type { HubDeEventos } from '../../../infrastructure/painel/hub-de-eventos.js'

export interface DependenciasDoPainel {
  readonly interacoes: RepositorioDeInteracoes
  readonly historico: ConsultaDeInteracoes
  readonly hub: HubDeEventos
  readonly ambiente: Ambiente
  readonly modeloLocal: string
  readonly apresentadorDeAutorizacao: string
}

/** Quantas interações a timeline carrega de uma vez. */
const PAGINA = 50

/**
 * O socket, descrito pelo que usamos dele.
 *
 * Tipo estrutural em vez de importar `WebSocket` de `@fastify/websocket`: o
 * plugin reexporta o tipo do `ws`, cujos `@types` não estão instalados, e o
 * resultado é um tipo irresolvível que faz as regras de tipo do ESLint
 * reprovarem — corretamente, porque naquele ponto tudo vira `any`. Declarar a
 * fatia que interessa dá tipo de verdade sem trazer dependência de tipos.
 */
interface SocketDoPainel {
  send(dados: string): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

export function registrarRotasDoPainel(
  servidor: FastifyInstance,
  {
    interacoes,
    historico,
    hub,
    ambiente,
    modeloLocal,
    apresentadorDeAutorizacao,
  }: DependenciasDoPainel,
): void {
  /**
   * D8: exibe a voz, a variável e o valor lido. `ativa` só aparece depois que
   * o pipeline de voz reporta o que realmente carregou — declarar e carregar
   * são coisas diferentes, e a diferença entre elas é o que não pode passar
   * despercebido numa gravação.
   */
  let voz: VozAtiva = {
    declarada: ambiente.VOICE_PROFILE,
    variavel: 'VOICE_PROFILE',
    valorLido: ambiente.VOICE_PROFILE,
  }
  hub.transmitir({ tipo: 'voz', voz })

  servidor.get('/interacoes', (): readonly InteracaoDTO[] => {
    return historico.listar(PAGINA)
  })

  servidor.get('/diagnostico', (): Diagnostico => {
    const recentes = historico.listar(PAGINA)
    return {
      fase: 6,
      modeloLocal,
      nuvemHabilitada: ambiente.LLM_NUVEM_HABILITADO,
      apresentadorDeAutorizacao,
      voz,
      interacoes: interacoes.contar(),
      medianasMs: medianas(recentes),
      orcamentoTotalMs: ORCAMENTO_TOTAL_MS,
      // D10: se passar de 40%, o critério de recuperação apertou errado e
      // precisa ser revisto — não o portão.
      taxaComFatoPessoal: taxaComFato(recentes),
    }
  })

  /** O pipeline de voz reporta o que está acontecendo; o painel vê ao vivo. */
  servidor.post('/pipeline', (requisicao) => {
    const evento = EventoDoPipelineSchema.parse(requisicao.body)

    if (evento.tipo === 'pronto') {
      voz = {
        ...voz,
        ativa: evento.voz,
        vistaEm: new Date().toISOString(),
      }
      hub.transmitir({ tipo: 'voz', voz })
    }

    hub.transmitir({ tipo: 'pipeline', evento })
    return { ok: true }
  })

  servidor.get('/eventos', { websocket: true }, (socket: SocketDoPainel) => {
    const cancelar = hub.assinar(socket)
    socket.on('close', cancelar)
    socket.on('error', cancelar)
  })
}

/**
 * Mediana, e não média: uma única volta a frio — 46s de carga do modelo, como
 * medido na fase 2 — desloca a média e esconde o comportamento normal. A
 * mediana ignora o outlier, que é justamente o que se quer aqui.
 */
/**
 * D10: "A tela de diagnóstico mede a **taxa de enunciados que carregam ≥1
 * fato pessoal**. Se passar de **40%**, o critério de recuperação apertou
 * errado e precisa ser revisto — não o portão."
 *
 * Sem esse número, ninguém percebe quando a mitigação parou de funcionar;
 * percebe só a fadiga de autorizar.
 */
function taxaComFato(historico: readonly InteracaoDTO[]): number {
  if (historico.length === 0) return 0
  const comFato = historico.filter(
    (interacao) => interacao.fatosUsados > 0,
  ).length
  return comFato / historico.length
}

function medianas(historico: readonly InteracaoDTO[]): EtapaMedida[] {
  const porEtapa = new Map<string, number[]>()
  for (const interacao of historico) {
    for (const etapa of interacao.etapas) {
      const lista = porEtapa.get(etapa.nome) ?? []
      lista.push(etapa.duracaoMs)
      porEtapa.set(etapa.nome, lista)
    }
  }

  return [...porEtapa.entries()].map(([nome, valores]) => {
    const ordenados = [...valores].sort((a, b) => a - b)
    const meio = Math.floor(ordenados.length / 2)
    const alvoMs = alvoDaEtapa(nome)
    return {
      nome,
      duracaoMs: Math.round(ordenados[meio] ?? 0),
      ...(alvoMs === undefined ? {} : { alvoMs }),
    }
  })
}
