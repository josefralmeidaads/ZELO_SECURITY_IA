import type { FastifyInstance } from 'fastify'

import {
  EscolhaDeAudioSchema,
  EventoDoPipelineSchema,
  type AudioDoPipeline,
  type Diagnostico,
  type EscolhaDeAudio,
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

/**
 * O pedaço do armazenamento de preferências que esta rota usa.
 *
 * Interface e não a classe do SQLite: o painel não tem por que conhecer o
 * banco, e o teste passa um mapa sem precisar de cast.
 */
export interface Preferencias {
  ler(chave: string): string | null
  gravar(chave: string, valor: string): void
}

export interface DependenciasDoPainel {
  readonly interacoes: RepositorioDeInteracoes
  readonly historico: ConsultaDeInteracoes
  readonly hub: HubDeEventos
  readonly ambiente: Ambiente
  readonly modeloLocal: string
  readonly apresentadorDeAutorizacao: string
  readonly preferencias: Preferencias
}

const CHAVE_ENTRADA = 'audio.entrada'
const CHAVE_SAIDA = 'audio.saida'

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
    preferencias,
  }: DependenciasDoPainel,
): void {
  /**
   * O inventário de áudio é **estado vivo**, não histórico: vale enquanto o
   * pipeline estiver de pé e ele reporta de novo a cada mudança. Guardar em
   * disco daria ao painel uma lista de aparelhos que talvez já nem existam.
   *
   * A escolha, ao contrário, é do usuário e vai para o banco.
   */
  let audio: AudioDoPipeline = { entradas: [], saidas: [] }

  function escolha(): EscolhaDeAudio {
    return {
      entrada: preferencias.ler(CHAVE_ENTRADA),
      saida: preferencias.ler(CHAVE_SAIDA),
    }
  }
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

    // O pipeline é a única fonte do inventário: ele fala com o PortAudio, e o
    // painel precisa ver a lista que o agente enxerga — não uma segunda
    // consulta ao sistema, que divergiria justo quando um aparelho entra.
    if (evento.tipo === 'audio') {
      audio = evento.audio
      hub.transmitir({ tipo: 'audio', audio, escolha: escolha() })
      return { ok: true }
    }

    hub.transmitir({ tipo: 'pipeline', evento })
    return { ok: true }
  })

  servidor.get(
    '/audio',
    (): { audio: AudioDoPipeline; escolha: EscolhaDeAudio } => {
      return { audio, escolha: escolha() }
    },
  )

  /**
   * O que o pipeline de voz consulta para saber se o painel mudou de ideia.
   *
   * Ele pergunta no mesmo intervalo em que já vigia os dispositivos do
   * Windows — dois segundos numa rota local custam nada, e evita abrir um
   * WebSocket no processo Python só para receber duas strings. O caminho
   * painel → pipeline não existia; este é o menor que resolve.
   */
  servidor.get('/audio/escolha', (): EscolhaDeAudio => escolha())

  servidor.post('/audio', (requisicao) => {
    const nova = EscolhaDeAudioSchema.parse(requisicao.body)

    // `null` não apaga a escolha: quem quer voltar ao padrão do sistema manda
    // string vazia, que é uma escolha. Ignorar o nulo mantém o que já havia.
    if (nova.entrada !== null) preferencias.gravar(CHAVE_ENTRADA, nova.entrada)
    if (nova.saida !== null) preferencias.gravar(CHAVE_SAIDA, nova.saida)

    const atual = escolha()
    hub.transmitir({ tipo: 'audio', audio, escolha: atual })
    return { ok: true, escolha: atual }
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
