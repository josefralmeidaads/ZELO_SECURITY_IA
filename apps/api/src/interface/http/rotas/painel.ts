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
import type { HubDeEventos } from '../../../infrastructure/painel/hub-de-eventos.js'
import { paraDTO } from '../../../infrastructure/painel/mapeador.js'

export interface DependenciasDoPainel {
  readonly interacoes: RepositorioDeInteracoes
  readonly hub: HubDeEventos
  readonly ambiente: Ambiente
  readonly modeloLocal: string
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
  { interacoes, hub, ambiente, modeloLocal }: DependenciasDoPainel,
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

  servidor.get('/interacoes', (): InteracaoDTO[] => {
    return interacoes.listar(PAGINA).map(paraDTO)
  })

  servidor.get('/diagnostico', (): Diagnostico => {
    return {
      fase: 5,
      modeloLocal,
      nuvemHabilitada: ambiente.LLM_NUVEM_HABILITADO,
      voz,
      interacoes: interacoes.contar(),
      medianasMs: medianas(interacoes.listar(PAGINA).map(paraDTO)),
      orcamentoTotalMs: ORCAMENTO_TOTAL_MS,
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
