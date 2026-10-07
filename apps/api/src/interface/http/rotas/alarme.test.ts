import assert from 'node:assert/strict'
import { test } from 'node:test'

import websocket from '@fastify/websocket'
import Fastify from 'fastify'

import { EventoDoAlarmeSchema, type EventoDoAlarme } from '@zelo/contracts'

import { ComandarAlarme } from '../../../application/use-cases/comandar-alarme.js'
import { CentralRecusouOComando } from '../../../domain/errors/central-recusou-o-comando.js'
import {
  CentralDeAlarmeForaDeAlcance,
  type CentralDeAlarme,
  type ConversaComACentral,
} from '../../../domain/ports/central-de-alarme.js'
import { registrarRotaDoAlarme } from './alarme.js'

/** Uma central de mentira, com a falha que o teste mandar. */
class CentralFalsa implements CentralDeAlarme {
  armada = false
  /** Abertos agora: o armar forçado os anula. */
  abertos: number[] = []
  anulados: number[] = []
  conversas = 0
  falha: Error | undefined
  /** Preso aqui, o pedido fica em curso até o teste soltar. */
  porta: Promise<void> = Promise.resolve()

  async conversar<T>(
    conversa: (central: ConversaComACentral) => Promise<T>,
  ): Promise<T> {
    this.conversas += 1
    await this.porta
    if (this.falha !== undefined) throw this.falha
    return conversa({
      ler: () =>
        Promise.resolve({
          armada: this.armada,
          setoresAbertos: this.abertos,
          setoresAnulados: this.anulados,
        }),
      armar: () => {
        this.armada = true
        return Promise.resolve()
      },
      desarmar: () => {
        this.armada = false
        this.anulados = []
        return Promise.resolve()
      },
      anular: (setores) => {
        this.anulados = [...setores]
        return Promise.resolve()
      },
    })
  }
}

interface Painel {
  readonly eventos: EventoDoAlarme[]
  pedir(tipo: 'armar' | 'desarmar' | 'atualizar'): void
  /** O primeiro evento, a partir de `desde`, que satisfaz `quando`. */
  esperar(
    quando: (evento: EventoDoAlarme) => boolean,
    desde?: number,
  ): Promise<EventoDoAlarme>
  fechar(): void
}

async function montar(central: CentralFalsa): Promise<{
  abrir(): Promise<Painel>
  avancar(ms: number): void
  encerrar(): Promise<void>
}> {
  const servidor = Fastify()
  await servidor.register(websocket)
  let relogio = new Date('2026-10-07T15:00:00.000Z').getTime()
  registrarRotaDoAlarme(servidor, {
    alarme: new ComandarAlarme({
      central,
      esperar: () => Promise.resolve(),
    }),
    agora: () => new Date(relogio),
  })
  const endereco = await servidor.listen({ host: '127.0.0.1', port: 0 })
  const abertos: Painel[] = []

  return {
    abrir: () =>
      new Promise((pronto, falhar) => {
        const socket = new WebSocket(
          `${endereco.replace(/^http/, 'ws')}/alarme`,
        )
        const eventos: EventoDoAlarme[] = []
        const ouvintes = new Set<() => void>()
        const painel: Painel = {
          eventos,
          pedir: (tipo) => {
            socket.send(JSON.stringify({ tipo }))
          },
          esperar: (quando, desde = 0) =>
            new Promise((achado, estourou) => {
              const prazo = setTimeout(() => {
                estourou(new Error('o evento esperado não chegou'))
              }, 2_000)
              const conferir = (): void => {
                const evento = eventos.slice(desde).find(quando)
                if (evento === undefined) return
                clearTimeout(prazo)
                ouvintes.delete(conferir)
                achado(evento)
              }
              ouvintes.add(conferir)
              conferir()
            }),
          fechar: () => {
            socket.close()
          },
        }
        socket.onmessage = (mensagem: MessageEvent) => {
          eventos.push(
            EventoDoAlarmeSchema.parse(JSON.parse(String(mensagem.data))),
          )
          for (const ouvinte of [...ouvintes]) ouvinte()
        }
        socket.onopen = () => {
          abertos.push(painel)
          pronto(painel)
        }
        socket.onerror = () => {
          falhar(new Error('o socket não abriu'))
        }
      }),
    avancar: (ms) => {
      relogio += ms
    },
    encerrar: async () => {
      for (const painel of abertos) painel.fechar()
      await servidor.close()
    },
  }
}

const parado = (evento: EventoDoAlarme): boolean => evento.aguardando === null

test('painel aberto: lê a central uma vez e mostra o que ela disse', async () => {
  const central = new CentralFalsa()
  central.armada = true
  const api = await montar(central)
  try {
    const painel = await api.abrir()

    const lido = await painel.esperar(
      (evento) => parado(evento) && evento.situacao !== null,
    )

    assert.equal(lido.situacao, 'armado')
    assert.equal(lido.falha, null)
    assert.equal(lido.lidaEm, '2026-10-07T15:00:00.000Z')
    // Antes de a central responder, o painel não sabe — e não inventa.
    assert.equal(painel.eventos[0]?.situacao, null)
    assert.equal(central.conversas, 1)
  } finally {
    await api.encerrar()
  }
})

test('armar: carregando até a central confirmar, e todo painel aberto vê', async () => {
  const central = new CentralFalsa()
  const api = await montar(central)
  try {
    const pc = await api.abrir()
    await pc.esperar((evento) => evento.situacao === 'desarmado')
    const celular = await api.abrir()
    await celular.esperar((evento) => evento.situacao === 'desarmado')

    let soltar = (): void => undefined
    central.porta = new Promise((pronto) => {
      soltar = pronto
    })
    const antes = celular.eventos.length
    pc.pedir('armar')

    const carregando = await celular.esperar(
      (evento) => evento.aguardando === 'armar',
      antes,
    )
    // Enquanto a central não responde, continua valendo o que ela disse.
    assert.equal(carregando.situacao, 'desarmado')

    soltar()
    const armado = await celular.esperar(
      (evento) => parado(evento) && evento.situacao === 'armado',
      antes,
    )
    assert.equal(armado.falha, null)
    assert.equal(central.armada, true)
  } finally {
    await api.encerrar()
  }
})

test('armar com setor aberto: arma, e o painel fica sabendo quais ficaram de fora', async () => {
  const central = new CentralFalsa()
  central.abertos = [1, 4]
  const api = await montar(central)
  try {
    const painel = await api.abrir()
    await painel.esperar((evento) => evento.situacao === 'desarmado')

    const antes = painel.eventos.length
    painel.pedir('armar')
    const armado = await painel.esperar(
      (evento) => parado(evento) && evento.situacao === 'armado',
      antes,
    )
    assert.deepEqual(armado.setoresAnulados, [1, 4])

    // Desarmada, a anulação acabou: a lista some.
    painel.pedir('desarmar')
    const desarmado = await painel.esperar(
      (evento) => parado(evento) && evento.situacao === 'desarmado',
      painel.eventos.length,
    )
    assert.deepEqual(desarmado.setoresAnulados, [])
  } finally {
    await api.encerrar()
  }
})

test('a central recusa: a frase chega ao painel e o estado não muda', async () => {
  const central = new CentralFalsa()
  const api = await montar(central)
  try {
    const painel = await api.abrir()
    await painel.esperar((evento) => evento.situacao === 'desarmado')

    central.falha = new CentralRecusouOComando('setores_abertos', 0xe4)
    const antes = painel.eventos.length
    painel.pedir('armar')

    const recusado = await painel.esperar(
      (evento) => parado(evento) && evento.falha !== null,
      antes,
    )
    assert.equal(recusado.situacao, 'desarmado')
    assert.match(recusado.falha ?? '', /setor aberto/)
    assert.deepEqual(recusado.setoresAnulados, [])
  } finally {
    await api.encerrar()
  }
})

test('central fora de alcance na abertura: sem estado, com o motivo', async () => {
  const central = new CentralFalsa()
  central.falha = new CentralDeAlarmeForaDeAlcance('central_ocupada')
  const api = await montar(central)
  try {
    const painel = await api.abrir()

    const falhou = await painel.esperar(
      (evento) => parado(evento) && evento.falha !== null,
    )

    assert.equal(falhou.situacao, null)
    assert.match(falhou.falha ?? '', /ocupada/)
  } finally {
    await api.encerrar()
  }
})

test('leitura recente não é refeita; a velha é', async () => {
  const central = new CentralFalsa()
  const api = await montar(central)
  try {
    const primeiro = await api.abrir()
    await primeiro.esperar((evento) => evento.situacao === 'desarmado')
    assert.equal(central.conversas, 1)

    // Outro painel abre logo em seguida: recebe o estado guardado.
    const segundo = await api.abrir()
    await segundo.esperar((evento) => evento.situacao === 'desarmado')
    segundo.pedir('atualizar')
    assert.equal(central.conversas, 1)

    // Alguém armou no teclado, e o painel volta à aba meio minuto depois.
    central.armada = true
    api.avancar(30_000)
    const antes = segundo.eventos.length
    segundo.pedir('atualizar')
    await segundo.esperar((evento) => evento.situacao === 'armado', antes)
    assert.equal(central.conversas, 2)
  } finally {
    await api.encerrar()
  }
})

test('com um pedido em curso, o segundo clique é ignorado', async () => {
  const central = new CentralFalsa()
  const api = await montar(central)
  try {
    const painel = await api.abrir()
    await painel.esperar((evento) => evento.situacao === 'desarmado')

    let soltar = (): void => undefined
    central.porta = new Promise((pronto) => {
      soltar = pronto
    })
    const antes = painel.eventos.length
    painel.pedir('armar')
    await painel.esperar((evento) => evento.aguardando === 'armar', antes)
    painel.pedir('desarmar')
    painel.pedir('armar')
    soltar()

    await painel.esperar(
      (evento) => parado(evento) && evento.situacao === 'armado',
      antes,
    )
    // A leitura da abertura e o armar: os dois cliques a mais não viraram conversa.
    assert.equal(central.conversas, 2)
  } finally {
    await api.encerrar()
  }
})
