import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  AvisoDaCamera,
  CanalDeAviso,
} from '../../domain/ports/canal-de-aviso.js'
import type { PessoaConhecida } from '../../domain/services/reconhecer-rosto.js'
import { AvisarPassagemNaCamera } from './avisar-passagem-na-camera.js'

// 17:32 em São Paulo.
const AGORA = new Date('2026-09-30T20:32:00Z')
const ROSTO_DO_JOSE = [1, 0, 0]

function montar(canais: CanalDeAviso[], conhecidas: PessoaConhecida[] = []) {
  const falado: string[] = []
  const falhas: string[] = []
  const perguntas: string[] = []
  const lembrados: string[] = []
  const marcas: [string, string | null][] = []
  const caso = new AvisarPassagemNaCamera({
    canais,
    voz: { dizer: (texto) => falado.push(texto) },
    relogio: { agora: () => AGORA },
    rostos: {
      listar: () => conhecidas,
      lembrar: (nome) => lembrados.push(nome),
      esquecer: () => undefined,
    },
    passagens: {
      assinaturaDe: (id) => (id === 'com-rosto' ? ROSTO_DO_JOSE : undefined),
      marcar: (id, nome) => marcas.push([id, nome]),
    },
    perguntarNome: (id) => {
      perguntas.push(id)
      return Promise.resolve()
    },
    aoFalhar: (canal) => falhas.push(canal),
  })
  return { caso, falado, falhas, perguntas, lembrados, marcas }
}

function gravador(nome: string): CanalDeAviso & { recebidos: AvisoDaCamera[] } {
  const recebidos: AvisoDaCamera[] = []
  return {
    nome,
    recebidos,
    enviar: (aviso) => {
      recebidos.push(aviso)
      return Promise.resolve()
    },
  }
}

const ORIGINAL = new Uint8Array([1, 2, 3])
const ROSTO = new Uint8Array([4, 5])

test('a chegada fala, e manda as duas fotos para todos os canais', async () => {
  const push = gravador('push')
  const whatsapp = gravador('whatsapp')
  const { caso, falado } = montar([push, whatsapp])

  await caso.chegou({
    passagemId: 'p1',
    confianca: 0.87,
    quantidade: 1,
    original: ORIGINAL,
    rosto: ROSTO,
  })

  assert.deepEqual(falado, ['Senhor, pessoa identificada passando na câmera.'])
  assert.equal(
    push.recebidos[0]?.texto,
    'Pessoa identificada às 17:32 · 87% de confiança.',
  )
  assert.deepEqual(whatsapp.recebidos[0]?.fotos, {
    passagemId: 'p1',
    original: ORIGINAL,
    rosto: ROSTO,
    rostoVisivel: false,
  })
})

test('desconhecido com rosto: pergunta o nome, e só depois dos avisos', async () => {
  const ordem: string[] = []
  const caso = new AvisarPassagemNaCamera({
    canais: [
      {
        nome: 'whatsapp',
        enviar: async () => {
          // Um envio lento: a pergunta não pode passar na frente dele.
          await new Promise((pronto) => setTimeout(pronto, 20))
          ordem.push('aviso')
        },
      },
    ],
    voz: { dizer: () => undefined },
    relogio: { agora: () => AGORA },
    rostos: {
      listar: () => [],
      lembrar: () => undefined,
      esquecer: () => undefined,
    },
    passagens: { assinaturaDe: () => undefined, marcar: () => undefined },
    perguntarNome: (id) => {
      ordem.push(`pergunta ${id}`)
      return Promise.resolve()
    },
  })

  await caso.chegou({
    passagemId: 'p2',
    confianca: 0.9,
    quantidade: 1,
    assinatura: [0, 1, 0],
  })

  assert.deepEqual(ordem, ['aviso', 'pergunta p2'])
})

test('sem rosto de frente não há o que perguntar', async () => {
  const { caso, perguntas } = montar([gravador('push')])
  await caso.chegou({ passagemId: 'p3', confianca: 0.9, quantidade: 1 })
  assert.deepEqual(perguntas, [])
})

test('quem já foi nomeado é reconhecido pelo nome, na voz e no celular', async () => {
  const push = gravador('push')
  const { caso, falado, perguntas } = montar(
    [push],
    [{ nome: 'José', assinaturas: [ROSTO_DO_JOSE] }],
  )

  const reconhecida = await caso.chegou({
    passagemId: 'p4',
    confianca: 0.9,
    quantidade: 1,
    assinatura: ROSTO_DO_JOSE,
  })
  await caso.saiu(30)

  assert.equal(reconhecida?.nome, 'José')
  assert.equal(falado[0], 'Senhor, reconheci José na câmera.')
  assert.equal(
    falado[1],
    'Senhor, José permaneceu por trinta segundos na câmera.',
  )
  assert.equal(push.recebidos[0]?.titulo, 'José na câmera da entrada')
  assert.deepEqual(perguntas, [])
})

test('nomear guarda o rosto; anônimo não guarda nada', () => {
  const { caso, lembrados, marcas } = montar([])

  assert.match(caso.nomear('com-rosto', 'José'), /Anotado, senhor: José/)
  assert.match(caso.nomear('outra', null), /anônima/)
  assert.deepEqual(lembrados, ['José'])
  assert.deepEqual(marcas, [
    ['com-rosto', 'José'],
    ['outra', null],
  ])
})

test('a saída fala o tempo por extenso e escreve em número', async () => {
  const push = gravador('push')
  const { caso, falado } = montar([push])

  await caso.chegou({ passagemId: 'p5', confianca: 0.5, quantidade: 2 })
  await caso.saiu(125)

  assert.equal(
    falado[1],
    'Senhor, a pessoa identificada anteriormente permaneceu por dois minutos e cinco segundos na câmera.',
  )
  assert.equal(
    push.recebidos[0]?.texto.startsWith('2 pessoas identificadas'),
    true,
  )
  assert.equal(
    push.recebidos[1]?.texto,
    'Permaneceu 2 minutos e 5 segundos na câmera da entrada. Chegou às 17:32.',
  )
})

test('um canal fora do ar não impede os outros', async () => {
  const quebrado: CanalDeAviso = {
    nome: 'whatsapp',
    enviar: () => Promise.reject(new Error('sem sessão')),
  }
  const push = gravador('push')
  const { caso, falhas } = montar([quebrado, push])

  await caso.chegou({ passagemId: 'p6', confianca: 0.9, quantidade: 1 })

  assert.equal(push.recebidos.length, 1)
  assert.deepEqual(falhas, ['whatsapp'])
})
