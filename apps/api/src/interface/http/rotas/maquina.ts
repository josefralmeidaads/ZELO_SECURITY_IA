import type { FastifyInstance } from 'fastify'

import {
  PedidoDaMaquinaSchema,
  type EventoDaMaquina,
  type PedidoDaMaquina,
} from '@zelo/contracts'

import type { PerfilDaMaquina } from '../../../application/use-cases/perfil-da-maquina.js'
import type {
  MaquinaEmulada,
  PerfilDeMaquina,
} from '../../../domain/value-objects/perfil-de-maquina.js'

interface SocketDaMaquina {
  send(dados: string): void
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

export interface DependenciasDaMaquina {
  readonly perfilDaMaquina: PerfilDaMaquina
  /** Com que perfil este `pnpm dev` subiu (`ZELO_PERFIL`). */
  readonly perfilEmVigor: PerfilDeMaquina | undefined
}

/**
 * `/maquina` — o botão "avaliar esta máquina" e a escolha do perfil.
 *
 * Por socket, como o resto do painel. A avaliação chama o PowerShell e o
 * `nvidia-smi` (alguns segundos): o painel vê o "avaliando…" e o resultado
 * sem perguntar de novo, e um segundo painel aberto vê a mesma coisa.
 */
export function registrarRotaDaMaquina(
  servidor: FastifyInstance,
  { perfilDaMaquina, perfilEmVigor }: DependenciasDaMaquina,
): void {
  const sockets = new Set<SocketDaMaquina>()
  let avaliando: Promise<unknown> | undefined

  function estado(): EventoDaMaquina {
    return {
      tipo: 'estado',
      avaliacao: perfilDaMaquina.ultima ?? null,
      avaliando: avaliando !== undefined,
      escolhido: perfilDaMaquina.gravado(),
      emVigor: perfilEmVigor ?? null,
    }
  }

  function transmitir(evento: EventoDaMaquina = estado()): void {
    const texto = JSON.stringify(evento)
    for (const socket of sockets) {
      try {
        socket.send(texto)
      } catch {
        // Socket morrendo; o `close` o tira do conjunto.
      }
    }
  }

  function avaliar(
    emulada: MaquinaEmulada | null,
    reler: boolean,
  ): Promise<unknown> {
    if (avaliando !== undefined) return avaliando
    avaliando = (async () => {
      try {
        const avaliacao = await perfilDaMaquina.avaliar(emulada, reler)
        servidor.log.info(
          { recomendado: avaliacao.recomendado, emulada },
          'máquina avaliada',
        )
      } catch (erro) {
        servidor.log.warn({ erro }, 'máquina: a avaliação falhou')
        transmitir({
          tipo: 'falha',
          mensagem:
            'Não consegui ler o hardware desta máquina (PowerShell). ' +
            (erro instanceof Error ? erro.message : ''),
        })
      }
    })().finally(() => {
      avaliando = undefined
      transmitir()
    })
    // Depois de marcar: o painel precisa ver o "avaliando…" já ligado.
    transmitir()
    return avaliando
  }

  async function atender(pedido: PedidoDaMaquina): Promise<void> {
    switch (pedido.tipo) {
      case 'avaliar':
        await avaliar(pedido.emulada, pedido.reler)
        return
      case 'escolher':
        await perfilDaMaquina.escolher(pedido.perfil, {
          emulada: pedido.emulada,
          video: pedido.video,
        })
        servidor.log.info(
          {
            perfil: pedido.perfil,
            emulada: pedido.emulada,
            video: pedido.video,
          },
          'perfil da máquina escolhido — o pnpm dev reinicia câmera, voz e API com ele',
        )
        transmitir()
        return
    }
  }

  servidor.get('/maquina', { websocket: true }, (socket: SocketDaMaquina) => {
    sockets.add(socket)
    socket.send(JSON.stringify(estado()))

    socket.on('message', (dados: unknown) => {
      let pedido: PedidoDaMaquina
      try {
        pedido = PedidoDaMaquinaSchema.parse(JSON.parse(String(dados)))
      } catch {
        return
      }
      atender(pedido).catch((erro: unknown) => {
        socket.send(
          JSON.stringify({
            tipo: 'falha',
            mensagem: erro instanceof Error ? erro.message : 'falha inesperada',
          } satisfies EventoDaMaquina),
        )
      })
    })

    const sair = (): void => {
      sockets.delete(socket)
    }
    socket.on('close', sair)
    socket.on('error', sair)
  })
}
