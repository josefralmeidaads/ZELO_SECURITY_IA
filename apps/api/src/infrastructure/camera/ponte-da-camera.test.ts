import assert from 'node:assert/strict'
import { test } from 'node:test'

import websocket from '@fastify/websocket'
import Fastify from 'fastify'

import { PonteDaCamera } from './ponte-da-camera.js'

interface SocketDaPonte {
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
}

/** A ponte da câmera de mentira: só anota o que a API lhe manda. */
async function ponteFalsa(): Promise<{
  url: string
  recebidas: { tipo: string; ligar?: boolean }[]
  /** Espera até a ponte ter recebido `quantas` mensagens. */
  chegaram(quantas: number): Promise<void>
  encerrar(): Promise<void>
}> {
  const servidor = Fastify()
  await servidor.register(websocket)
  const recebidas: { tipo: string; ligar?: boolean }[] = []
  servidor.get('/fluxo', { websocket: true }, (socket: SocketDaPonte) => {
    socket.on('message', (dados: unknown) => {
      recebidas.push(
        JSON.parse(String(dados)) as { tipo: string; ligar?: boolean },
      )
    })
  })
  const endereco = await servidor.listen({ host: '127.0.0.1', port: 0 })
  return {
    url: `${endereco.replace(/^http/, 'ws')}/fluxo`,
    recebidas,
    chegaram: async (quantas) => {
      for (
        let volta = 0;
        volta < 200 && recebidas.length < quantas;
        volta += 1
      ) {
        await new Promise((pronto) => setTimeout(pronto, 5))
      }
      assert.ok(
        recebidas.length >= quantas,
        `esperava ${String(quantas)} mensagens, chegaram ${JSON.stringify(recebidas)}`,
      )
    },
    encerrar: () => servidor.close(),
  }
}

const painel = (): {
  video: () => void
  audio: () => void
  evento: () => void
} => ({
  video: () => undefined,
  audio: () => undefined,
  evento: () => undefined,
})

const doVideo = (recebidas: { tipo: string; ligar?: boolean }[]): boolean[] =>
  recebidas
    .filter((mensagem) => mensagem.tipo === 'video')
    .map((mensagem) => mensagem.ligar === true)

test('só a vigilância segura a câmera: a ponte é avisada para não codificar vídeo', async () => {
  const falsa = await ponteFalsa()
  const ponte = new PonteDaCamera(falsa.url)
  try {
    ponte.vigiar(true)
    await falsa.chegaram(1)

    assert.equal(ponte.semVideo, true)
    assert.deepEqual(doVideo(falsa.recebidas), [false])
  } finally {
    ponte.vigiar(false)
    await falsa.encerrar()
  }
})

test('o painel abre a câmera vigiada: o vídeo volta, e para de novo quando ele fecha', async () => {
  const falsa = await ponteFalsa()
  const ponte = new PonteDaCamera(falsa.url)
  try {
    ponte.vigiar(true)
    await falsa.chegaram(1)

    const sair = ponte.assistir(painel())
    // O vídeo ligado e, logo em seguida, o pedido do quadro-chave.
    await falsa.chegaram(3)
    assert.equal(ponte.semVideo, false)
    assert.deepEqual(
      falsa.recebidas.slice(1).map((mensagem) => mensagem.tipo),
      ['video', 'quadro-chave'],
    )

    sair()
    await falsa.chegaram(4)
    assert.equal(ponte.semVideo, true)
    assert.deepEqual(doVideo(falsa.recebidas), [false, true, false])
  } finally {
    ponte.vigiar(false)
    await falsa.encerrar()
  }
})

test('câmera aberta só pelo painel: nenhuma mensagem de vídeo, como sempre', async () => {
  const falsa = await ponteFalsa()
  const ponte = new PonteDaCamera(falsa.url)
  try {
    const sair = ponte.assistir(painel())
    ponte.pedirQuadroChave()
    await falsa.chegaram(1)

    assert.equal(ponte.semVideo, false)
    assert.deepEqual(doVideo(falsa.recebidas), [])
    sair()
  } finally {
    await falsa.encerrar()
  }
})

test('dois painéis e a vigilância: o vídeo só para quando o último painel sai', async () => {
  const falsa = await ponteFalsa()
  const ponte = new PonteDaCamera(falsa.url)
  try {
    const sairDoPc = ponte.assistir(painel())
    const sairDoCelular = ponte.assistir(painel())
    ponte.vigiar(true)
    ponte.pedirQuadroChave()
    await falsa.chegaram(1)

    sairDoPc()
    assert.equal(ponte.semVideo, false)
    sairDoCelular()
    assert.equal(ponte.semVideo, true)
    // Antes dela vêm os pedidos de quadro-chave de quem entrou.
    for (let volta = 0; volta < 200; volta += 1) {
      if (doVideo(falsa.recebidas).length > 0) break
      await new Promise((pronto) => setTimeout(pronto, 5))
    }
    assert.deepEqual(doVideo(falsa.recebidas), [false])
  } finally {
    ponte.vigiar(false)
    await falsa.encerrar()
  }
})

test('o FPS do vídeo escolhido no painel vai à ponte, e só uma vez por valor', async () => {
  const falsa = await ponteFalsa()
  const ponte = new PonteDaCamera(falsa.url)
  try {
    const sair = ponte.assistir(painel())
    ponte.definirFpsDoVideo(10)
    ponte.definirFpsDoVideo(10)
    ponte.definirFpsDoVideo(7) // fora da lista: ignorado
    ponte.definirFpsDoVideo(0)
    const doFps = (): (number | undefined)[] =>
      falsa.recebidas
        .filter((mensagem) => mensagem.tipo === 'fps_do_video')
        .map((mensagem) => (mensagem as { fps?: number }).fps)
    for (let volta = 0; volta < 200 && doFps().length < 2; volta += 1) {
      await new Promise((pronto) => setTimeout(pronto, 5))
    }

    assert.equal(ponte.fpsDoVideo, 0)
    assert.deepEqual(doFps(), [10, 0])
    sair()
  } finally {
    await falsa.encerrar()
  }
})
