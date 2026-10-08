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

test('a zona de ignorar vai à ponte com o qual dela (spec E3.6)', async () => {
  const falsa = await ponteFalsa()
  const ponte = new PonteDaCamera(falsa.url)
  try {
    const sair = ponte.assistir(painel())
    ponte.definirZona('0.05,0.2;0.3,0.2;0.3,0.8', 'ignorar')
    const daZona = (): unknown[] =>
      falsa.recebidas.filter((mensagem) => mensagem.tipo === 'zona')
    for (let volta = 0; volta < 200 && daZona().length < 1; volta += 1) {
      await new Promise((pronto) => setTimeout(pronto, 5))
    }

    assert.deepEqual(daZona(), [
      { tipo: 'zona', zona: '0.05,0.2;0.3,0.2;0.3,0.8', qual: 'ignorar' },
    ])
    sair()
  } finally {
    await falsa.encerrar()
  }
})

test('o painel escondido pausa o próprio vídeo: a ponte para de codificar e volta com quadro-chave', async () => {
  const falsa = await ponteFalsa()
  const ponte = new PonteDaCamera(falsa.url)
  try {
    const espectador = painel()
    const sair = ponte.assistir(espectador)
    ponte.pedirQuadroChave()
    await falsa.chegaram(1)

    ponte.pausarVideo(espectador, true)
    ponte.pausarVideo(espectador, true) // repetido: nada novo
    assert.equal(ponte.semVideo, true)
    await falsa.chegaram(2)

    ponte.pausarVideo(espectador, false)
    assert.equal(ponte.semVideo, false)
    await falsa.chegaram(4)
    assert.deepEqual(doVideo(falsa.recebidas), [false, true])
    assert.equal(
      falsa.recebidas[falsa.recebidas.length - 1]?.tipo,
      'quadro-chave',
    )
    sair()
  } finally {
    await falsa.encerrar()
  }
})

test('um painel pausado e outro assistindo: o vídeo continua para quem assiste', async () => {
  const falsa = await ponteFalsa()
  const ponte = new PonteDaCamera(falsa.url)
  try {
    const escondido = painel()
    const sairDoEscondido = ponte.assistir(escondido)
    const sairDoOutro = ponte.assistir(painel())
    ponte.pausarVideo(escondido, true)
    assert.equal(ponte.semVideo, false)
    sairDoOutro()
    assert.equal(ponte.semVideo, true)
    sairDoEscondido()
  } finally {
    await falsa.encerrar()
  }
})

/** A ponte de mentira que responde ao pedido da foto do mosaico (E5). */
async function ponteComFoto(jpeg: string | null): Promise<{
  url: string
  pedidos: () => number
  encerrar(): Promise<void>
}> {
  const servidor = Fastify()
  await servidor.register(websocket)
  let pedidos = 0
  servidor.get(
    '/fluxo',
    { websocket: true },
    (socket: SocketDaPonte & { send(texto: string): void }) => {
      socket.on('message', (dados: unknown) => {
        const pedido = JSON.parse(String(dados)) as {
          tipo: string
          pedido?: number
        }
        if (pedido.tipo !== 'miniatura') return
        pedidos += 1
        socket.send(
          JSON.stringify({ tipo: 'miniatura', pedido: pedido.pedido, jpeg }),
        )
      })
    },
  )
  const endereco = await servidor.listen({ host: '127.0.0.1', port: 0 })
  return {
    url: `${endereco.replace(/^http/, 'ws')}/fluxo`,
    pedidos: () => pedidos,
    encerrar: () => servidor.close(),
  }
}

test('a foto do mosaico nunca abre a câmera: sem conexão, não há foto', async () => {
  const falsa = await ponteFalsa()
  const ponte = new PonteDaCamera(falsa.url)
  try {
    assert.equal(await ponte.miniatura(), undefined)
    await new Promise((pronto) => setTimeout(pronto, 50))
    assert.deepEqual(falsa.recebidas, [])
  } finally {
    await falsa.encerrar()
  }
})

test('a foto do mosaico vem da ponte e serve a quem pedir nos 2 s seguintes', async () => {
  const falsa = await ponteComFoto(
    Buffer.from([0xff, 0xd8, 1]).toString('base64'),
  )
  const ponte = new PonteDaCamera(falsa.url)
  try {
    const sair = ponte.assistir(painel())
    // Abrindo: espera a conexão antes do primeiro pedido.
    let foto: Buffer | undefined
    for (let volta = 0; volta < 200 && foto === undefined; volta += 1) {
      foto = await ponte.miniatura()
      if (foto === undefined) {
        await new Promise((pronto) => setTimeout(pronto, 5))
      }
    }
    assert.deepEqual(foto, Buffer.from([0xff, 0xd8, 1]))
    const [deNovo, outra] = await Promise.all([
      ponte.miniatura(),
      ponte.miniatura(),
    ])
    assert.deepEqual(deNovo, foto)
    assert.deepEqual(outra, foto)
    assert.equal(falsa.pedidos(), 1)
    sair()
  } finally {
    await falsa.encerrar()
  }
})

test('sem detecção na ponte, a foto do mosaico não existe', async () => {
  const falsa = await ponteComFoto(null)
  const ponte = new PonteDaCamera(falsa.url)
  try {
    const sair = ponte.assistir(painel())
    for (let volta = 0; volta < 200 && falsa.pedidos() === 0; volta += 1) {
      assert.equal(await ponte.miniatura(), undefined)
      await new Promise((pronto) => setTimeout(pronto, 5))
    }
    assert.ok(falsa.pedidos() >= 1)
    sair()
  } finally {
    await falsa.encerrar()
  }
})
