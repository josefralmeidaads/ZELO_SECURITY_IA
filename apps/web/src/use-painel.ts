import type {
  AudioDoPipeline,
  Diagnostico,
  EscolhaDeAudio,
  Interacao,
  PedidoDeAutorizacao,
  VozAtiva,
} from '@iron/contracts'
import type { EstadoDeEscuta } from '@iron/ui'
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

export interface EstadoDoPainel {
  readonly conectado: boolean
  readonly interacoes: readonly Interacao[]
  readonly diagnostico: Diagnostico | undefined
  readonly voz: VozAtiva | undefined
  readonly escuta: EstadoDeEscuta
  readonly confianca: number | undefined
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
  const [escuta, setEscuta] = useState<EstadoDeEscuta>('parado')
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
        if (pipeline.tipo === 'ouvindo') {
          setEscuta('ouvindo')
          setConfianca(pipeline.confianca)
        } else if (pipeline.tipo === 'transcrevendo') {
          setEscuta('transcrevendo')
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
    audio,
    escolhaDeAudio,
    escolherDispositivo,
  }
}
