import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  duracaoDaFala,
  FalaDescartada,
  FilaDaAlexa,
  type FalaDaAlexa,
  type RespostaDaAmazon,
} from './fila-da-alexa.js'

/** Uma fila com relógio de mentira: esperar anda o relógio, e mais nada. */
function montar(respostas: (RespostaDaAmazon | Error)[] = []) {
  const relogio = { ms: 1_000_000 }
  const enviadas: { em: number; frase: string }[] = []
  const fila = new FilaDaAlexa({
    agora: () => relogio.ms,
    esperar: (ms) => {
      relogio.ms += ms
      return Promise.resolve()
    },
    enviar: (fala: FalaDaAlexa) => {
      enviadas.push({ em: relogio.ms, frase: fala.frase })
      const resposta = respostas.shift() ?? 'ok'
      return resposta instanceof Error
        ? Promise.reject(resposta)
        : Promise.resolve(resposta)
    },
  })
  return { fila, enviadas, relogio, inicio: relogio.ms }
}

test('uma fala de cada vez: a segunda espera a primeira ser dita', async () => {
  const { fila, enviadas, inicio } = montar()
  const campainha = { frase: 'Senhor, José está na entrada.', som: 'campainha' }
  const nome = { frase: 'Senhor, pessoa José identificado na câmera.' }

  await Promise.all([fila.por(campainha), fila.por(nome)])

  assert.deepEqual(
    enviadas.map((enviada) => enviada.frase),
    [campainha.frase, nome.frase],
  )
  assert.equal(enviadas[0]?.em, inicio)
  // A Alexa ainda está dizendo a campainha: a frase seguinte vai depois.
  assert.equal(enviadas[1]?.em, inicio + duracaoDaFala(campainha))
})

test('recusada por limite: tenta de novo, e é dita uma vez só', async () => {
  const { fila, enviadas, inicio } = montar(['limite', 'ok'])

  await fila.por({ frase: 'Senhor, pessoa identificada.' })

  assert.equal(enviadas.length, 2)
  assert.equal(enviadas[1]?.em, inicio + 3_000)
})

test('a fala que venceu esperando o limite não é dita — atrasada é pior que calada', async () => {
  // ATRASO.mp4: a Alexa disse "está na entrada" 45 s depois, sem ninguém lá.
  const { fila, enviadas } = montar([
    'limite',
    'limite',
    'limite',
    'limite',
    'limite',
  ])

  await assert.rejects(
    fila.por({ frase: 'Senhor, pessoa José saiu da entrada.' }),
    (erro: unknown) =>
      erro instanceof FalaDescartada && erro.motivo === 'atrasada',
  )
  // 0, 3, 6 e 9 s: aos 12 s a frase (validade de 10 s) já não vale.
  assert.equal(enviadas.length, 4)
})

test('a mesma frase de novo em seguida não repete na Alexa', async () => {
  const { fila, enviadas, relogio } = montar()
  const frase = 'Senhor, José está na entrada.'

  await fila.por({ frase, som: 'campainha' })
  await assert.rejects(
    fila.por({ frase, som: 'campainha' }),
    (erro: unknown) =>
      erro instanceof FalaDescartada && erro.motivo === 'repetida',
  )
  assert.equal(enviadas.length, 1)

  // Outra visita, meio minuto depois: é notícia de novo.
  relogio.ms += 30_000
  await fila.por({ frase, som: 'campainha' })
  assert.equal(enviadas.length, 2)
})

test('sem resposta da Amazon: não manda outra vez, e a fila segue', async () => {
  const { fila, enviadas } = montar([new Error('sem resposta da Amazon'), 'ok'])

  const primeira = fila.por({ frase: 'Senhor, alguém está na entrada.' })
  const segunda = fila.por({ frase: 'Senhor, era José na entrada.' })

  await assert.rejects(primeira, /sem resposta/)
  await segunda
  assert.deepEqual(
    enviadas.map((enviada) => enviada.frase),
    ['Senhor, alguém está na entrada.', 'Senhor, era José na entrada.'],
  )
})

test('fila cheia: sai a frase mais velha que espera, e a campainha fica', async () => {
  const { fila, enviadas } = montar()
  const promessas = [
    fila.por({ frase: 'campainha 1', som: 'campainha' }),
    fila.por({ frase: 'frase 2' }),
    fila.por({ frase: 'campainha 3', som: 'campainha' }),
    fila.por({ frase: 'frase 4' }),
    fila.por({ frase: 'frase 5' }),
  ]
  const resultados = await Promise.allSettled(promessas)

  const descartada = resultados[1]
  assert.equal(descartada?.status, 'rejected')
  assert.ok(
    descartada.reason instanceof FalaDescartada &&
      descartada.reason.motivo === 'fila cheia',
  )
  assert.ok(enviadas.some((enviada) => enviada.frase === 'campainha 3'))
  assert.ok(!enviadas.some((enviada) => enviada.frase === 'frase 2'))
})
