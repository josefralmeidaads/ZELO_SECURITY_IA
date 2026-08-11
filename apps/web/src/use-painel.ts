import type {
  AudioDoPipeline,
  Diagnostico,
  EscolhaDeAudio,
  Interacao,
  PedidoDeAutorizacao,
  VozAtiva,
} from '@iron/contracts'
import type { EstadoDoReator } from '@iron/ui'
import { useCallback, useEffect, useRef, useState } from 'react'

import {
  assinarEventos,
  buscarAudio,
  buscarDiagnostico,
  buscarInteracoes,
  escolherAudio,
  responderAutorizacao,
} from './api.js'

/** Quanto tempo o indicador de escuta fica aceso sem novidade do pipeline. */
const ESCUTA_EXPIRA_MS = 15_000

/** Quantas amostras a forma de onda mostra. A ~7/s, cobre uns seis segundos. */
const JANELA_DE_ONDA = 42

export interface EstadoDoPainel {
  readonly conectado: boolean
  readonly interacoes: readonly Interacao[]
  readonly diagnostico: Diagnostico | undefined
  readonly voz: VozAtiva | undefined
  readonly escuta: EstadoDoReator
  readonly confianca: number | undefined
  /**
   * Nível do microfone agora, de 0 a 1.
   *
   * Enquanto ele escuta, confiança ainda não existe — é este o dado que o anel
   * do Core reflete nesse instante.
   */
  readonly nivel: number
  /**
   * Os últimos níveis, para a forma de onda.
   *
   * Uma janela curta e de tamanho fixo: guardar o histórico inteiro faria a
   * lista crescer sem fim numa aba que fica aberta o dia todo, para desenhar
   * quarenta barras.
   */
  readonly ondas: readonly number[]
  /** Quanto da máquina o agente está usando. Campo ausente = não medido. */
  readonly maquina: {
    cpu?: number
    ram?: number
    gpu?: number
    vram?: number
  }
  /** O que ele acabou de ouvir. Aparece antes de existir resposta. */
  readonly ouviu: string | undefined
  /** As frases da resposta, na ordem em que ele as diz. */
  readonly legenda: readonly string[]
  /**
   * Pedido de abertura vindo por voz, com o instante em que chegou.
   *
   * O instante não é enfeite: é o que deixa o painel decidir entre o pedido
   * falado e o clique **comparando qual veio depois**, sem precisar de efeito
   * para sincronizar dois estados. Pedir "abra o histórico" duas vezes também
   * produz instantes diferentes, então a segunda vez reage.
   */
  readonly painelPedido: { nome: string; em: number } | undefined
  /** "Esconda a interface", dito em voz alta. Mesmo esquema de instante. */
  readonly interfacePedida: { mostrar: boolean; em: number } | undefined
  /**
   * Se o pipeline de voz deu sinal de vida.
   *
   * Não é o mesmo que `conectado`: aquele é o socket do painel com a API, e
   * fica verde mesmo com o processo de voz desligado. Confundir os dois fazia
   * o painel dizer que o wake word estava no ar quando não estava.
   */
  readonly pipelineVivo: boolean
  readonly erro: string | undefined
  readonly autorizacao: PedidoDeAutorizacao | undefined
  readonly responder: (concedida: boolean) => void
  readonly audio: AudioDoPipeline | undefined
  readonly escolhaDeAudio: EscolhaDeAudio | undefined
  readonly escolherDispositivo: (escolha: EscolhaDeAudio) => void
}

/**
 * Todo o estado do painel, num lugar só.
 *
 * `use` em inglês, `Painel` em português: hook é construto do React, e o
 * CLAUDE.md da raiz separa domínio (português) de infraestrutura e libs
 * (inglês). O `react-hooks/rules-of-hooks` também exige o prefixo.
 *
 * O histórico chega por HTTP na abertura e por WebSocket depois — as duas
 * fontes existem porque o painel precisa mostrar o passado ao abrir e o
 * presente enquanto fica aberto. Interação nova entra na frente da lista em
 * vez de disparar um refetch: recarregar cinquenta itens para acrescentar um
 * pisca a tela inteira.
 */
export function usePainel(): EstadoDoPainel {
  const [conectado, setConectado] = useState(false)
  const [interacoes, setInteracoes] = useState<readonly Interacao[]>([])
  const [diagnostico, setDiagnostico] = useState<Diagnostico | undefined>()
  const [voz, setVoz] = useState<VozAtiva | undefined>()
  const [escuta, setEscuta] = useState<EstadoDoReator>('parado')
  const [nivel, setNivel] = useState(0)
  const [ondas, setOndas] = useState<readonly number[]>(() =>
    Array.from({ length: JANELA_DE_ONDA }, () => 0),
  )
  const [maquina, setMaquina] = useState<{
    cpu?: number
    ram?: number
    gpu?: number
    vram?: number
  }>({})
  const [ouviu, setOuviu] = useState<string | undefined>()
  const [legenda, setLegenda] = useState<readonly string[]>([])
  const [painelPedido, setPainelPedido] = useState<
    { nome: string; em: number } | undefined
  >()
  const [interfacePedida, setInterfacePedida] = useState<
    { mostrar: boolean; em: number } | undefined
  >()
  const [pipelineVivo, setPipelineVivo] = useState(false)
  const [confianca, setConfianca] = useState<number | undefined>()
  const [erro, setErro] = useState<string | undefined>()
  const [autorizacao, setAutorizacao] = useState<
    PedidoDeAutorizacao | undefined
  >()
  const [audio, setAudio] = useState<AudioDoPipeline | undefined>()
  const [escolhaDeAudio, setEscolhaDeAudio] = useState<
    EscolhaDeAudio | undefined
  >()

  const expiracao = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    let vivo = true

    async function carregar(): Promise<void> {
      try {
        const [historico, diag, som] = await Promise.all([
          buscarInteracoes(),
          buscarDiagnostico(),
          buscarAudio(),
        ])
        if (!vivo) return
        setInteracoes(historico)
        setDiagnostico(diag)
        setVoz(diag.voz)
        setAudio(som.audio)
        setEscolhaDeAudio(som.escolha)
        setErro(undefined)
      } catch (falha) {
        if (!vivo) return
        setErro(
          falha instanceof Error
            ? falha.message
            : 'Não consegui falar com o orquestrador.',
        )
      }
    }

    void carregar()

    const cancelar = assinarEventos(
      (evento) => {
        if (evento.tipo === 'voz') {
          setVoz(evento.voz)
          return
        }

        if (evento.tipo === 'interacao') {
          setInteracoes((atuais) => [
            evento.interacao,
            ...atuais.filter((i) => i.id !== evento.interacao.id),
          ])
          // A interação terminou; o agente parou de escutar mesmo que o
          // pipeline não tenha mandado `silencio`.
          setEscuta('parado')
          setConfianca(undefined)
          // O diagnóstico depende do histórico inteiro, então vale um refetch
          // — mas só quando algo mudou de verdade.
          void buscarDiagnostico().then(setDiagnostico, () => undefined)
          return
        }

        if (evento.tipo === 'abrir') {
          setPainelPedido({ nome: evento.painel, em: Date.now() })
          return
        }

        if (evento.tipo === 'interface') {
          setInterfacePedida({ mostrar: evento.mostrar, em: Date.now() })
          return
        }

        if (evento.tipo === 'audio') {
          // A lista chega do pipeline, não de uma consulta daqui: quem fala
          // com o PortAudio é ele, e duas leituras do sistema divergiriam
          // justamente quando um aparelho entra.
          setAudio(evento.audio)
          setEscolhaDeAudio(evento.escolha)
          return
        }

        if (evento.tipo === 'autorizacao') {
          // Não empilha: um pedido por vez. Dois diálogos abertos ao mesmo
          // tempo fariam a pessoa aprovar o de cima sem ler o de baixo.
          setAutorizacao(evento.pedido)
          return
        }

        const pipeline = evento.evento
        // Qualquer relato do pipeline prova que ele está de pé.
        setPipelineVivo(true)

        if (pipeline.tipo === 'ouvindo') {
          setEscuta('ouvindo')
          setConfianca(pipeline.confianca)
          // Volta nova: o que sobrou da anterior sai da tela agora, senão a
          // legenda antiga fica embaixo do Core enquanto ele já ouve outra
          // coisa — e passa a descrever algo que não está acontecendo.
          setOuviu(undefined)
          setLegenda([])
          setNivel(0)
        } else if (pipeline.tipo === 'nivel') {
          setNivel(pipeline.valor)
          setOndas((atuais) => [...atuais.slice(1), pipeline.valor])
        } else if (pipeline.tipo === 'maquina') {
          // Substitui em vez de mesclar: o pipeline manda a leitura inteira, e
          // mesclar deixaria a GPU de uma máquina antiga presa na tela depois
          // de trocar de hardware.
          setMaquina({
            ...(pipeline.cpu === undefined ? {} : { cpu: pipeline.cpu }),
            ...(pipeline.ram === undefined ? {} : { ram: pipeline.ram }),
            ...(pipeline.gpu === undefined ? {} : { gpu: pipeline.gpu }),
            ...(pipeline.vram === undefined ? {} : { vram: pipeline.vram }),
          })
        } else if (pipeline.tipo === 'transcrevendo') {
          setEscuta('transcrevendo')
          // Parou de captar: o anel desincha em vez de congelar no último
          // valor, que ficaria dizendo que ainda há voz entrando.
          setNivel(0)
        } else if (pipeline.tipo === 'transcrito') {
          setOuviu(pipeline.texto)
          setConfianca(pipeline.confianca)
        } else if (pipeline.tipo === 'pensando') {
          setEscuta('pensando')
        } else if (pipeline.tipo === 'falando') {
          setEscuta('falando')
          setLegenda((atuais) => [...atuais, pipeline.texto])
        } else if (pipeline.tipo === 'silencio') {
          setEscuta('parado')
          setConfianca(undefined)
        }

        // Rede de segurança: se o pipeline morrer no meio de uma captura, o
        // indicador não pode ficar aceso para sempre dizendo que ele escuta.
        if (expiracao.current !== undefined) clearTimeout(expiracao.current)
        expiracao.current = setTimeout(() => {
          setEscuta('parado')
          setConfianca(undefined)
        }, ESCUTA_EXPIRA_MS)
      },
      (ligado) => {
        setConectado(ligado)
        if (ligado) void carregar()
      },
    )

    return () => {
      vivo = false
      cancelar()
      if (expiracao.current !== undefined) clearTimeout(expiracao.current)
    }
  }, [])

  /**
   * Fecha o diálogo antes de a resposta chegar.
   *
   * O portão já registrou o pedido do lado da API; deixar o modal aberto
   * esperando o HTTP daria a impressão de que o clique não pegou, e o segundo
   * clique chegaria como pedido expirado.
   */
  const responder = useCallback((concedida: boolean) => {
    setAutorizacao((pedido) => {
      if (pedido !== undefined) {
        void responderAutorizacao(pedido.interacaoId, concedida)
      }
      return undefined
    })
  }, [])

  /**
   * Aplica a escolha na hora, sem esperar o eco do servidor.
   *
   * O caminho completo passa por HTTP, banco, WebSocket e ainda pela vigia do
   * pipeline — até dois segundos. Um `select` que só se mexe no fim disso
   * parece quebrado, e a pessoa clica de novo.
   */
  const escolherDispositivo = useCallback((escolha: EscolhaDeAudio) => {
    setEscolhaDeAudio((atual) => ({
      entrada: escolha.entrada ?? atual?.entrada ?? null,
      saida: escolha.saida ?? atual?.saida ?? null,
    }))
    void escolherAudio(escolha)
  }, [])

  return {
    conectado,
    interacoes,
    diagnostico,
    voz,
    escuta,
    confianca,
    erro,
    autorizacao,
    responder,
    nivel,
    ondas,
    maquina,
    ouviu,
    legenda,
    painelPedido,
    interfacePedida,
    pipelineVivo,
    audio,
    escolhaDeAudio,
    escolherDispositivo,
  }
}
