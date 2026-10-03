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
  /** O `pnpm dev` no ar vigia o perfil e troca as peças sozinho. */
  readonly trocaAutomatica: boolean
  /** Derruba o `pnpm dev` inteiro e abre outro (`infra/reiniciar.mjs`). */
  readonly reiniciar: () => void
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
  {
    perfilDaMaquina,
    perfilEmVigor,
    trocaAutomatica,
    reiniciar,
  }: DependenciasDaMaquina,
): void {
  const sockets = new Set<SocketDaMaquina>()
  let avaliando: Promise<unknown> | undefined
  let reiniciando = false

  /**
   * Avisa todo painel aberto e reinicia. O painel perde a API por uns 30 a
   * 60 s e volta sozinho — os sockets se reconectam.
   */
  function reiniciarTudo(motivo: string): void {
    if (reiniciando) return
    reiniciando = true
    servidor.log.info(`reiniciando o Zelo inteiro: ${motivo}`)
    transmitir()
    // Um respiro para o aviso chegar ao painel antes de a API cair.
    setTimeout(reiniciar, 500)
  }

  function estado(): EventoDaMaquina {
    return {
      tipo: 'estado',
      avaliacao: perfilDaMaquina.ultima ?? null,
      avaliando: avaliando !== undefined,
      escolhido: perfilDaMaquina.gravado(),
      emVigor: perfilEmVigor ?? null,
      trocaAutomatica,
      reiniciando,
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
      case 'reiniciar':
        reiniciarTudo('pedido no painel')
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
        // Um `pnpm dev` de antes da troca automática não vê o arquivo mudar:
        // aqui, aplicar é reiniciar tudo — o dono não vai ao terminal.
        if (!trocaAutomatica) reiniciarTudo(`perfil ${pedido.perfil}`)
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
