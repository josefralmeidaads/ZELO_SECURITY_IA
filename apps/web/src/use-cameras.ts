import {
  EventoDeCamerasSchema,
  type EventoDeCameras,
  type PedidoDeCameras,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'

export type EstadoDasCameras = Extract<EventoDeCameras, { tipo: 'estado' }>

/**
 * O socket `/cameras`: a lista salva, a busca na rede e os pedidos do
 * "Config. Câmera" — e da camada da câmera, que desenha a zona da porta.
 */
export function useCameras(): {
  estado: EstadoDasCameras | undefined
  resultado: { ok: boolean; mensagem: string } | undefined
  pedir: (pedido: PedidoDeCameras) => void
  limparResultado: () => void
} {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [estado, setEstado] = useState<EstadoDasCameras | undefined>()
  const [resultado, setResultado] = useState<
    { ok: boolean; mensagem: string } | undefined
  >()

  useEffect(() => {
    const aberto = new WebSocket(enderecoDoSocket('/cameras'))
    socket.current = aberto
    aberto.onmessage = (mensagem: MessageEvent<string>) => {
      const evento = EventoDeCamerasSchema.safeParse(JSON.parse(mensagem.data))
      if (!evento.success) return
      if (evento.data.tipo === 'estado') setEstado(evento.data)
      else setResultado(evento.data)
    }
    return () => {
      socket.current = undefined
      aberto.close()
    }
  }, [])

  const pedir = useCallback((pedido: PedidoDeCameras) => {
    if (socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify(pedido))
    }
  }, [])

  const limparResultado = useCallback(() => {
    setResultado(undefined)
  }, [])

  return { estado, resultado, pedir, limparResultado }
}
