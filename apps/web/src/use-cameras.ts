import {
  EventoDeCamerasSchema,
  type EventoDeCameras,
  type PedidoDeCameras,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'

export type EstadoDasCameras = Extract<EventoDeCameras, { tipo: 'estado' }>
export type ResultadoDasCameras = Omit<
  Extract<EventoDeCameras, { tipo: 'resultado' }>,
  'tipo'
>

/** Quanto esperar a API voltar antes de abrir o socket de novo. */
const RECONEXAO_MS = 2_000
/** Sem sinal da busca nisto, a tela avisa em vez de parecer parada. */
const PRAZO_DA_BUSCA_MS = 8_000
/** Pedidos guardados enquanto o socket está fechado — o resto se perde. */
const FILA_MAXIMA = 10

/** Os pedidos que demoram: o painel mostra o carregamento já no clique. */
const DEMORADOS: ReadonlySet<PedidoDeCameras['tipo']> = new Set([
  'buscar',
  'reencontrar',
])

/**
 * O socket `/cameras`: a lista salva, a busca na rede e os pedidos do
 * "Config. Câmera" — e da camada da câmera, que desenha a zona da porta.
 *
 * **Volta sozinho** (2026-10-06: "a busca parou de funcionar e não tem
 * loading"). A API reinicia ao aplicar um perfil e a cada `pnpm dev`; o
 * socket antigo não voltava, e o `send` num socket fechado some sem erro — o
 * botão "buscar câmeras" não fazia nada, sem aviso. Agora: fechou, reabre em
 * 2 s (e na hora, quando a aba volta); o pedido feito com ele fechado espera
 * na fila; e `aguardando` acende no clique, antes de a API responder.
 */
export function useCameras(): {
  estado: EstadoDasCameras | undefined
  resultado: ResultadoDasCameras | undefined
  pedir: (pedido: PedidoDeCameras) => void
  limparResultado: () => void
  /** O socket com a API está aberto agora. */
  conectado: boolean
  /** Um pedido demorado saiu e a API ainda não deu sinal dele. */
  aguardando: boolean
} {
  const socket = useRef<WebSocket | undefined>(undefined)
  const fila = useRef<string[]>([])
  const reabrir = useRef<() => void>(() => undefined)
  const prazo = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [estado, setEstado] = useState<EstadoDasCameras | undefined>()
  const [resultado, setResultado] = useState<ResultadoDasCameras | undefined>()
  const [conectado, setConectado] = useState(false)
  const [aguardando, setAguardando] = useState(false)

  useEffect(() => {
    let viva = true
    let espera: ReturnType<typeof setTimeout> | undefined

    const chegou = (): void => {
      clearTimeout(prazo.current)
      prazo.current = undefined
      setAguardando(false)
    }

    const abrir = (): void => {
      clearTimeout(espera)
      const aberto = new WebSocket(enderecoDoSocket('/cameras'))
      socket.current = aberto
      aberto.onopen = () => {
        setConectado(true)
        for (const texto of fila.current.splice(0)) aberto.send(texto)
      }
      aberto.onmessage = (mensagem: MessageEvent<string>) => {
        const evento = EventoDeCamerasSchema.safeParse(
          JSON.parse(mensagem.data),
        )
        if (!evento.success) return
        if (evento.data.tipo === 'estado') {
          setEstado(evento.data)
          // A API pegou o pedido: daqui em diante quem mostra é o estado dela.
          if (evento.data.buscando) chegou()
        } else {
          setResultado(evento.data)
          chegou()
        }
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
      clearTimeout(prazo.current)
      document.removeEventListener('visibilitychange', aoVoltar)
      reabrir.current = () => undefined
      const fechando = socket.current
      socket.current = undefined
      fechando?.close()
    }
  }, [])

  const pedir = useCallback((pedido: PedidoDeCameras) => {
    const texto = JSON.stringify(pedido)
    if (DEMORADOS.has(pedido.tipo)) {
      setAguardando(true)
      clearTimeout(prazo.current)
      prazo.current = setTimeout(() => {
        prazo.current = undefined
        setAguardando(false)
        setResultado({
          ok: false,
          mensagem:
            'O Zelo não respondeu ao pedido — confira se ele está no ar e tente de novo.',
        })
      }, PRAZO_DA_BUSCA_MS)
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

  const limparResultado = useCallback(() => {
    setResultado(undefined)
  }, [])

  return { estado, resultado, pedir, limparResultado, conectado, aguardando }
}

/**
 * Reinicia todas as câmeras sem depender de tela aberta — o toque no aviso de
 * câmera fora do ar. Um socket só para o pedido: abre, pede, fecha.
 */
export function reiniciarTodasAsCameras(): void {
  const socket = new WebSocket(enderecoDoSocket('/cameras'))
  const desistir = setTimeout(() => {
    socket.close()
  }, 10_000)
  socket.onopen = () => {
    socket.send(JSON.stringify({ tipo: 'reiniciar' } satisfies PedidoDeCameras))
  }
  socket.onmessage = (mensagem: MessageEvent<string>) => {
    const evento = EventoDeCamerasSchema.safeParse(JSON.parse(mensagem.data))
    if (evento.success && evento.data.tipo === 'resultado') {
      clearTimeout(desistir)
      socket.close()
    }
  }
}
