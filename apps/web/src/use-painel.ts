import type { Diagnostico, Interacao, VozAtiva } from '@iron/contracts'
import type { EstadoDeEscuta } from '@iron/ui'
import { useEffect, useRef, useState } from 'react'

import { assinarEventos, buscarDiagnostico, buscarInteracoes } from './api.js'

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

  const expiracao = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    let vivo = true

    async function carregar(): Promise<void> {
      try {
        const [historico, diag] = await Promise.all([
          buscarInteracoes(),
          buscarDiagnostico(),
        ])
        if (!vivo) return
        setInteracoes(historico)
        setDiagnostico(diag)
        setVoz(diag.voz)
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

  return {
    conectado,
    interacoes,
    diagnostico,
    voz,
    escuta,
    confianca,
    erro,
  }
}
