import {
  EventoDeNotificacaoSchema,
  type EventoDeNotificacao,
  type PedidoDeNotificacao,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'

export interface Resposta {
  ok: boolean
  mensagem: string
}

/** Manda um pedido; com `aoResponder`, a resposta daquele pedido volta nele. */
export type Enviar = (
  pedido: PedidoDeNotificacao,
  aoResponder?: (resposta: Resposta) => void,
) => void

/** Quanto esperar a API voltar antes de abrir o socket de novo. */
const RECONEXAO_MS = 2_000
/** Sem resposta nisto, o cartão avisa em vez de ficar "salvando…" para sempre. */
const PRAZO_DA_RESPOSTA_MS = 10_000
/** Pedidos guardados enquanto o socket está fechado — o resto se perde. */
const FILA_MAXIMA = 20

/**
 * O socket de `/notificacoes` que **volta sozinho** (2026-10-05: "ensinar" e
 * "não conheço" às vezes não respondiam, no PC e no celular).
 *
 * Duas coisas matavam o clique: a API reinicia ao aplicar um perfil, e o
 * iPhone fecha o socket da aba em segundo plano. O socket antigo não voltava,
 * e o `send` num socket fechado some sem erro.
 *
 * Aqui: fechou, reabre em 2 s (e na hora, quando a aba volta a aparecer); o
 * pedido feito com ele fechado espera na fila e sai ao reabrir; e `aoAbrir`
 * roda a cada abertura, para a tela pedir de novo o que mostra. Cada pedido
 * com `aoResponder` leva um `ref`, e a resposta da API volta ao cartão que
 * clicou — ou, em 10 s sem nada, um aviso de que não houve resposta.
 */
export function useNotificacoes({
  aoAbrir,
  aoEvento,
  ligado = true,
}: {
  /** A cada abertura (a primeira e as reconexões): o que a tela pede. */
  aoAbrir?: (enviar: (pedido: PedidoDeNotificacao) => void) => void
  aoEvento: (evento: EventoDeNotificacao) => void
  /** Desligado, nem abre — a lista que só carrega quando alguém quer ver. */
  ligado?: boolean
}): { enviar: Enviar; conectado: boolean } {
  const socket = useRef<WebSocket | undefined>(undefined)
  const fila = useRef<string[]>([])
  const esperando = useRef(
    new Map<
      string,
      {
        aoResponder: (resposta: Resposta) => void
        prazo: ReturnType<typeof setTimeout>
      }
    >(),
  )
  const reabrir = useRef<() => void>(() => undefined)
  const [conectado, setConectado] = useState(false)
  // Sempre a versão mais nova, sem reabrir o socket a cada render.
  const ouvintes = useRef({ aoAbrir, aoEvento })
  useEffect(() => {
    ouvintes.current = { aoAbrir, aoEvento }
  })

  useEffect(() => {
    if (!ligado) return
    let viva = true
    let espera: ReturnType<typeof setTimeout> | undefined

    const abrir = (): void => {
      clearTimeout(espera)
      const aberto = new WebSocket(enderecoDoSocket('/notificacoes'))
      socket.current = aberto
      aberto.onopen = () => {
        setConectado(true)
        ouvintes.current.aoAbrir?.((pedido) => {
          aberto.send(JSON.stringify(pedido))
        })
        for (const texto of fila.current.splice(0)) aberto.send(texto)
      }
      aberto.onmessage = (mensagem: MessageEvent<string>) => {
        const lido = EventoDeNotificacaoSchema.safeParse(
          JSON.parse(mensagem.data),
        )
        if (!lido.success) return
        const evento = lido.data
        if (evento.tipo === 'resultado' && evento.ref !== undefined) {
          const dono = esperando.current.get(evento.ref)
          if (dono !== undefined) {
            clearTimeout(dono.prazo)
            esperando.current.delete(evento.ref)
            dono.aoResponder({ ok: evento.ok, mensagem: evento.mensagem })
          }
          return
        }
        ouvintes.current.aoEvento(evento)
      }
      aberto.onclose = () => {
        if (socket.current === aberto) socket.current = undefined
        setConectado(false)
        if (viva) espera = setTimeout(abrir, RECONEXAO_MS)
      }
    }
    reabrir.current = () => {
      if (viva && socket.current === undefined) abrir()
    }

    // O iPhone congela a aba em segundo plano: ao voltar, reabre na hora.
    const aoVoltar = (): void => {
      if (document.visibilityState === 'visible') reabrir.current()
    }
    document.addEventListener('visibilitychange', aoVoltar)
    abrir()

    return () => {
      viva = false
      clearTimeout(espera)
      document.removeEventListener('visibilitychange', aoVoltar)
      reabrir.current = () => undefined
      const fechando = socket.current
      socket.current = undefined
      fechando?.close()
    }
  }, [ligado])

  // Ao sair da tela, ninguém mais espera resposta.
  useEffect(() => {
    const mapa = esperando.current
    return () => {
      for (const { prazo } of mapa.values()) clearTimeout(prazo)
      mapa.clear()
    }
  }, [])

  const enviar = useCallback<Enviar>((pedido, aoResponder) => {
    let texto = JSON.stringify(pedido)
    if (aoResponder !== undefined) {
      const ref = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      texto = JSON.stringify({ ...pedido, ref })
      esperando.current.set(ref, {
        aoResponder,
        prazo: setTimeout(() => {
          esperando.current.delete(ref)
          aoResponder({
            ok: false,
            mensagem:
              'O Zelo não respondeu — confira a conexão e tente de novo.',
          })
        }, PRAZO_DA_RESPOSTA_MS),
      })
    }
    const aberto = socket.current
    if (aberto?.readyState === WebSocket.OPEN) {
      aberto.send(texto)
      return
    }
    // Fechado ou abrindo: espera na fila, e sai assim que abrir.
    fila.current.push(texto)
    if (fila.current.length > FILA_MAXIMA) fila.current.shift()
    reabrir.current()
  }, [])

  return { enviar, conectado }
}

/**
 * O estado de um envio no próprio cartão: "salvando…", "salvo" ou o erro.
 * Com `aoConcluir`, o cartão some pouco depois do "salvo" — a lista encolhe
 * à vista de quem está respondendo.
 */
export function useEnvio(
  enviar: Enviar,
  aoConcluir?: () => void,
): {
  estado: 'salvando' | Resposta | undefined
  mandar: (pedido: PedidoDeNotificacao) => void
} {
  const [estado, setEstado] = useState<'salvando' | Resposta | undefined>()
  const concluir = useRef(aoConcluir)
  useEffect(() => {
    concluir.current = aoConcluir
  })
  const mandar = useCallback(
    (pedido: PedidoDeNotificacao) => {
      setEstado('salvando')
      enviar(pedido, (resposta) => {
        setEstado(resposta)
        if (resposta.ok && concluir.current !== undefined) {
          const fim = concluir.current
          setTimeout(fim, TEMPO_DO_SALVO_MS)
        }
      })
    },
    [enviar],
  )
  return { estado, mandar }
}

/** Quanto o "salvo" fica à vista antes de o cartão sair da lista. */
export const TEMPO_DO_SALVO_MS = 1_200
