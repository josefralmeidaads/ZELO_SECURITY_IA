import type { FastifyInstance } from 'fastify'

import {
  PedidoDoAlarmeSchema,
  type EventoDoAlarme,
  type PedidoDoAlarme,
} from '@zelo/contracts'
import { ErroDeDominio } from '@zelo/domain-core'

import type { ComandarAlarme } from '../../../application/use-cases/comandar-alarme.js'
import { CentralDeAlarmeForaDeAlcance } from '../../../domain/ports/central-de-alarme.js'

interface SocketDoAlarme {
  send(dados: string): void
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

export interface DependenciasDaRotaDoAlarme {
  readonly alarme: ComandarAlarme
  /** Trocado no teste. */
  readonly agora?: () => Date
}

/**
 * Leitura mais nova que isto não é refeita: três painéis abrindo juntos (o
 * PC e dois celulares) são uma ida à central, não três.
 */
const LEITURA_VALE_MS = 15_000

/**
 * `/alarme` — o cartão de armar e desarmar a central (2026-10-07).
 *
 * Por socket, como o resto do painel: o estado inteiro vai a todo painel
 * aberto, e quem arma pelo PC vê o celular mudar junto.
 *
 * **Sem custo em repouso.** Não há relógio aqui: a central é lida quando um
 * painel abre (ou volta à aba) e depois de cada comando. Entre um e outro,
 * nenhuma conexão com a central fica de pé.
 *
 * **Um pedido por vez.** Com um em curso, o seguinte é ignorado — o painel
 * já está mostrando o carregando a todos.
 *
 * **Armar é forçado** (`ComandarAlarme`): setor aberto é anulado, e a lista
 * dos anulados vai no estado enquanto a central estiver armada.
 */
export function registrarRotaDoAlarme(
  servidor: FastifyInstance,
  { alarme, agora = () => new Date() }: DependenciasDaRotaDoAlarme,
): void {
  const sockets = new Set<SocketDoAlarme>()
  let situacao: EventoDoAlarme['situacao'] = null
  let setoresAnulados: readonly number[] = []
  let aguardando: EventoDoAlarme['aguardando'] = null
  let lidaEm: Date | undefined
  let falha: string | null = null

  function estado(): EventoDoAlarme {
    return {
      tipo: 'estado',
      situacao,
      setoresAnulados: [...setoresAnulados],
      aguardando,
      lidaEm: lidaEm?.toISOString() ?? null,
      falha,
    }
  }

  function transmitir(): void {
    const texto = JSON.stringify(estado())
    for (const socket of sockets) {
      try {
        socket.send(texto)
      } catch {
        // Socket morrendo; o `close` o tira do conjunto.
      }
    }
  }

  /** A frase que o dono lê — a do erro quando ele é nosso, uma genérica se não. */
  function fraseDe(erro: unknown): string {
    if (
      erro instanceof CentralDeAlarmeForaDeAlcance ||
      erro instanceof ErroDeDominio
    ) {
      return erro.message
    }
    servidor.log.error({ erro }, 'alarme: falha inesperada')
    return 'Não consegui falar com a central de alarme.'
  }

  async function atender(pedido: PedidoDoAlarme['tipo']): Promise<void> {
    if (aguardando !== null) return
    aguardando = pedido === 'atualizar' ? 'ler' : pedido
    falha = null
    transmitir()
    try {
      const lido =
        pedido === 'atualizar'
          ? await alarme.ler()
          : await alarme.executar(pedido)
      situacao = lido.armada ? 'armado' : 'desarmado'
      // Com ela armada, o que o armar forçado anulou continua valendo mesmo
      // que uma leitura seguinte não o traga: o aviso só some no desarme.
      setoresAnulados = lido.armada
        ? [...new Set([...setoresAnulados, ...lido.setoresAnulados])].sort(
            (a, b) => a - b,
          )
        : []
      lidaEm = agora()
      if (pedido !== 'atualizar') {
        servidor.log.info(
          setoresAnulados.length === 0
            ? `alarme: ${situacao} pelo painel`
            : `alarme: ${situacao} pelo painel, com os setores ${setoresAnulados.join(', ')} anulados`,
        )
      }
    } catch (erro) {
      falha = fraseDe(erro)
      servidor.log.warn(`alarme: "${pedido}" não deu certo — ${falha}`)
    } finally {
      aguardando = null
      transmitir()
    }
  }

  function lerSeEnvelheceu(): void {
    const idade =
      lidaEm === undefined ? Infinity : agora().getTime() - lidaEm.getTime()
    if (idade >= LEITURA_VALE_MS) void atender('atualizar')
  }

  servidor.get('/alarme', { websocket: true }, (socket: SocketDoAlarme) => {
    sockets.add(socket)
    socket.send(JSON.stringify(estado()))
    lerSeEnvelheceu()

    socket.on('message', (dados: unknown) => {
      let pedido: PedidoDoAlarme
      try {
        pedido = PedidoDoAlarmeSchema.parse(JSON.parse(String(dados)))
      } catch {
        return
      }
      // "Atualizar" respeita a validade da leitura; armar e desarmar, não.
      if (pedido.tipo === 'atualizar') lerSeEnvelheceu()
      else void atender(pedido.tipo)
    })

    const sair = (): void => {
      sockets.delete(socket)
    }
    socket.on('close', sair)
    socket.on('error', sair)
  })
}
