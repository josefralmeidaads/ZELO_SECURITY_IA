import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  AvisoDaCamera,
  CanalDeAviso,
} from '../../domain/ports/canal-de-aviso.js'
import type {
  AmostraDeRosto,
  Assinaturas,
  PessoaConhecida,
} from '../../domain/services/reconhecer-rosto.js'
import {
  normalizarRegras,
  REGRAS_PADRAO,
  type RegrasDeAviso,
} from '../../domain/value-objects/regras-de-aviso.js'
import { AvisarPassagemNaCamera } from './avisar-passagem-na-camera.js'

/** Vetores de rosto como amostras da biometria (cadastro, qualidade boa). */
function amostras(...vetores: number[][]): AmostraDeRosto[] {
  return vetores.map((vetor, i) => ({
    id: `teste${String(i)}-0000000${String(i)}`,
    vetor,
    em: 0,
    origem: 'camera',
    qualidade: 0.9,
  }))
}

// 17:32 em São Paulo.
const AGORA = new Date('2026-09-30T20:32:00Z')
const ROSTO_DO_JOSE = [1, 0, 0]
const ROUPA_DO_JOSE = [0, 1, 0]
const NOME = 'José Francisco de Almeida Filho'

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

function montar(
  conhecidas: PessoaConhecida[] = [],
  assinaturasDaPassagem?: Assinaturas,
  regras: RegrasDeAviso = REGRAS_PADRAO,
) {
  // Os atrasos pedidos: o teste solta cada um quando quiser.
  const esperas: { ms: number; soltar: () => void }[] = []
  const push = gravador('push')
  const whatsapp = gravador('whatsapp')
  const falado: string[] = []
  const perguntas: [string, string | undefined][] = []
  const lembrados: [string, Assinaturas][] = []
  const tocadas: [string, string][] = []
  const sirenes: [string, string][] = []
  const anunciadas: [string, string][] = []
  const relogio = { ms: AGORA.getTime() }
  const campainha = (nome: string) => ({
    nome,
    tocar: (frase: string) => {
      tocadas.push([nome, frase])
      return Promise.resolve()
    },
    sirene: (frase: string) => {
      sirenes.push([nome, frase])
      return Promise.resolve()
    },
    // Só a Alexa fala sem som; o Zelo já fala pela voz.
    ...(nome === 'alexa'
      ? {
          anunciar: (frase: string) => {
            anunciadas.push([nome, frase])
            return Promise.resolve()
          },
        }
      : {}),
  })
  const caso = new AvisarPassagemNaCamera({
    imediatos: [push],
    comFoto: [whatsapp],
    voz: { dizer: (texto) => falado.push(texto) },
    campainhas: [campainha('zelo'), campainha('alexa')],
    fotosDa: (id) => ({ passagemId: id, original: ORIGINAL }),
    relogio: { agora: () => new Date(relogio.ms) },
    rostos: {
      listar: () => conhecidas,
      lembrar: (nome, assinaturas) => lembrados.push([nome, assinaturas]),
      esquecer: () => undefined,
      esquecerAmostra: () => undefined,
    },
    passagens: {
      assinaturasDe: () => assinaturasDaPassagem,
      marcar: () => undefined,
      miniaturasDe: () => ({}),
    },
    perguntar: (id, _hora, sugestao) => {
      perguntas.push([id, sugestao])
      return Promise.resolve()
    },
    regras: () => regras,
    esperar: (ms) =>
      new Promise<void>((soltar) => {
        esperas.push({ ms, soltar })
      }),
  })
  const avancar = (ms: number): void => {
    relogio.ms += ms
  }
  return {
    caso,
    esperas,
    push,
    whatsapp,
    falado,
    perguntas,
    lembrados,
    tocadas,
    sirenes,
    anunciadas,
    avancar,
  }
}

const ORIGINAL = new Uint8Array([1, 2, 3])
const RECORTE = new Uint8Array([4, 5])

test('a detecção vai só para o push, na hora e sem foto', async () => {
  const { caso, push, whatsapp, falado } = montar()

  await caso.detectou({ passagemId: 'p1', confianca: 0.76, quantidade: 1 })

  assert.equal(push.recebidos[0]?.tipo, 'deteccao')
  assert.equal(push.recebidos[0].passagemId, 'p1')
  assert.equal(push.recebidos[0].fotos, undefined)
  assert.equal(whatsapp.recebidos.length, 0)
  // A voz espera a foto: é ela que diz se a pessoa é conhecida.
  assert.deepEqual(falado, [])
})

test('desconhecida: fotos no WhatsApp e a pergunta depois', async () => {
  const { caso, push, whatsapp, falado, perguntas } = montar()

  await caso.detectou({ passagemId: 'p2', confianca: 0.87, quantidade: 1 })
  await caso.fotografou({
    passagemId: 'p2',
    original: ORIGINAL,
    rosto: RECORTE,
    assinaturas: { aparencia: ROUPA_DO_JOSE },
  })

  assert.deepEqual(falado, [
    'Senhor, pessoa identificada na câmera da entrada.',
  ])
  assert.equal(push.recebidos.length, 1) // só o da detecção
  assert.deepEqual(whatsapp.recebidos[0]?.fotos, {
    passagemId: 'p2',
    original: ORIGINAL,
    rosto: RECORTE,
    rostoVisivel: false,
  })
  assert.equal(
    whatsapp.recebidos[0].texto,
    'Pessoa identificada às 17:32 · 87% de confiança.',
  )
  assert.deepEqual(perguntas, [['p2', undefined]])
})

test('conhecida pelo rosto: as frases do Jose, push com o nome, sem pergunta', async () => {
  const { caso, push, falado, perguntas } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])

  await caso.detectou({ passagemId: 'p3', confianca: 0.9, quantidade: 1 })
  await caso.fotografou({
    passagemId: 'p3',
    original: ORIGINAL,
    assinaturas: { rosto: ROSTO_DO_JOSE },
  })
  await caso.saiu(15)

  assert.equal(
    falado[0],
    `Senhor, pessoa ${NOME} identificada na câmera da entrada.`,
  )
  assert.equal(
    falado[1],
    `Senhor, pessoa ${NOME} permaneceu por quinze segundos e saiu da câmera da entrada.`,
  )
  assert.equal(push.recebidos[1]?.titulo, `${NOME} na câmera da entrada`)
  assert.equal(push.recebidos[2]?.titulo, `${NOME} saiu da câmera da entrada`)
  assert.deepEqual(perguntas, [])
})

test('pela roupa diz de onde veio; rosto visível que não bate vira desconhecida', async () => {
  const jose = {
    nome: 'José',
    rostos: amostras(),
    aparencias: [{ vetor: ROUPA_DO_JOSE, em: AGORA.getTime() - 60_000 }],
  }

  const semRosto = montar([jose])
  await semRosto.caso.fotografou({
    passagemId: 'p4',
    original: ORIGINAL,
    assinaturas: { aparencia: ROUPA_DO_JOSE },
  })
  assert.equal(
    semRosto.falado[0],
    'Senhor, pessoa José identificada na câmera da entrada, pela roupa.',
  )
  assert.deepEqual(semRosto.perguntas, [])

  const comRosto = montar([jose])
  await comRosto.caso.fotografou({
    passagemId: 'p5',
    original: ORIGINAL,
    assinaturas: { rosto: [0, 0, 1], aparencia: ROUPA_DO_JOSE },
  })
  assert.equal(
    comRosto.falado[0],
    'Senhor, pessoa identificada na câmera da entrada.',
  )
  assert.deepEqual(comRosto.perguntas, [['p5', undefined]])
})

test('nomear guarda rosto e roupa; sem rosto avisa o que dá para prometer', () => {
  const comRosto = montar([], {
    rosto: ROSTO_DO_JOSE,
    aparencia: ROUPA_DO_JOSE,
  })
  assert.match(comRosto.caso.nomear('p', 'José'), /Quando passar de frente/)
  assert.equal(comRosto.lembrados[0]?.[0], 'José')

  const soRoupa = montar([], { aparencia: ROUPA_DO_JOSE })
  assert.match(soRoupa.caso.nomear('p', 'José'), /pela roupa até o fim do dia/)

  // Rosto de perfil, pequeno: nem com o nome do dono vira biometria de rosto.
  const perfil = montar([], {
    rosto: ROSTO_DO_JOSE,
    aparencia: ROUPA_DO_JOSE,
    qualidade: 0.1,
  })
  assert.match(perfil.caso.nomear('p', 'José'), /o rosto não serve/)
  assert.equal(perfil.lembrados[0]?.[1].rosto, undefined)
  assert.deepEqual(perfil.lembrados[0]?.[1].aparencia, ROUPA_DO_JOSE)

  const anonima = montar([], { aparencia: ROUPA_DO_JOSE })
  assert.match(anonima.caso.nomear('p', null), /desconhecida/)
  assert.deepEqual(anonima.lembrados, [])
})

test('reconhecido pelo rosto: a roupa vira a de hoje, e a biometria cresce', async () => {
  const { caso, lembrados } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])

  await caso.detectou({ passagemId: 'p30', confianca: 0.9, quantidade: 1 })
  await caso.fotografou({
    passagemId: 'p30',
    assinaturas: {
      rosto: ROSTO_DO_JOSE,
      aparencia: ROUPA_DO_JOSE,
      qualidade: 0.8,
    },
    trilha: 1,
  })

  // Rosto firme e nítido: entra como amostra aprendida, com a roupa.
  assert.equal(lembrados[0]?.[0], NOME)
  assert.deepEqual(lembrados[0][1].rosto, ROSTO_DO_JOSE)
  assert.deepEqual(lembrados[0][1].aparencia, ROUPA_DO_JOSE)

  // Rosto que passa, mas sem nitidez para aprender: só a roupa do dia.
  lembrados.length = 0
  await caso.fotografou({
    passagemId: 'p30',
    assinaturas: {
      rosto: ROSTO_DO_JOSE,
      aparencia: ROUPA_DO_JOSE,
      qualidade: 0.35,
    },
    trilha: 1,
  })
  assert.equal(lembrados[0][1].rosto, undefined)
  assert.deepEqual(lembrados[0][1].aparencia, ROUPA_DO_JOSE)
})

test('de longe e de costas: a roupa do dia dá o nome, e fala uma vez só', () => {
  const { caso, falado } = montar([
    {
      nome: NOME,
      rostos: amostras(ROSTO_DO_JOSE),
      aparencias: [{ vetor: ROUPA_DO_JOSE, em: AGORA.getTime() - 60_000 }],
    },
  ])

  const pelaRoupa = caso.reviu({
    trilha: 5,
    assinaturas: { aparencia: ROUPA_DO_JOSE },
  })
  assert.equal(pelaRoupa?.por, 'aparencia')
  assert.deepEqual(falado, [
    `Senhor, pessoa ${NOME} identificada na câmera da entrada, pela roupa.`,
  ])

  // Outra trilha, a mesma roupa, segundos depois: nome no overlay, sem voz.
  assert.equal(
    caso.reviu({ trilha: 6, assinaturas: { aparencia: ROUPA_DO_JOSE } })?.nome,
    NOME,
  )
  assert.equal(falado.length, 1)

  // Roupa de outra pessoa: nada.
  assert.equal(
    caso.reviu({ trilha: 7, assinaturas: { aparencia: [0, 0, 1] } }),
    undefined,
  )
})

test('a saída fala o tempo por extenso e escreve em número', async () => {
  const { caso, push, falado } = montar()

  await caso.detectou({ passagemId: 'p6', confianca: 0.5, quantidade: 2 })
  await caso.saiu(125)

  assert.equal(
    falado[0],
    'Senhor, a pessoa identificada anteriormente permaneceu por dois minutos e cinco segundos e saiu da câmera da entrada.',
  )
  assert.equal(
    push.recebidos[1]?.texto,
    'Permaneceu 2 minutos e 5 segundos e saiu da câmera da entrada. Chegou às 17:32.',
  )
})

test('um canal fora do ar não impede os outros', async () => {
  const push = gravador('push')
  const falhas: string[] = []
  const caso = new AvisarPassagemNaCamera({
    imediatos: [
      { nome: 'quebrado', enviar: () => Promise.reject(new Error('fora')) },
      push,
    ],
    comFoto: [],
    voz: { dizer: () => undefined },
    relogio: { agora: () => AGORA },
    rostos: {
      listar: () => [],
      lembrar: () => undefined,
      esquecer: () => undefined,
      esquecerAmostra: () => undefined,
    },
    passagens: {
      assinaturasDe: () => undefined,
      marcar: () => undefined,
      miniaturasDe: () => ({}),
    },
    aoFalhar: (canal) => falhas.push(canal),
  })

  await caso.detectou({ passagemId: 'p7', confianca: 0.9, quantidade: 1 })

  assert.equal(push.recebidos.length, 1)
  assert.deepEqual(falhas, ['quebrado'])
})

test('porta, desconhecida: campainha em todos, foto e a pergunta', async () => {
  const { caso, push, whatsapp, perguntas, tocadas } = montar()

  await caso.detectou({ passagemId: 'p9', confianca: 0.95, quantidade: 1 })
  await caso.fotografou({
    passagemId: 'p9',
    original: ORIGINAL,
    assinaturas: { aparencia: ROUPA_DO_JOSE },
    trilha: 1,
  })
  perguntas.length = 0
  await caso.naPorta({ passagemId: 'p9', trilha: 1 })

  const frase = 'Senhor, pessoa identificada está na entrada.'
  assert.deepEqual(tocadas, [
    ['zelo', frase],
    ['alexa', frase],
  ])
  const naPorta = push.recebidos.find((aviso) => aviso.tipo === 'porta')
  assert.equal(naPorta?.titulo, '🔔 Pessoa identificada está na entrada')
  assert.equal(naPorta.passagemId, 'p9')
  const comFoto = whatsapp.recebidos.find((aviso) => aviso.tipo === 'porta')
  assert.equal(comFoto?.fotos?.original, ORIGINAL)
  assert.deepEqual(perguntas, [['p9', undefined]])
})

test('porta, conhecida: chama pelo nome e não pergunta', async () => {
  const { caso, push, perguntas, tocadas } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])

  await caso.detectou({ passagemId: 'p10', confianca: 0.95, quantidade: 1 })
  await caso.fotografou({
    passagemId: 'p10',
    original: ORIGINAL,
    assinaturas: { rosto: ROSTO_DO_JOSE },
    trilha: 1,
  })
  perguntas.length = 0
  await caso.naPorta({ passagemId: 'p10', trilha: 1 })

  assert.equal(tocadas[0]?.[1], `Senhor, ${NOME} está na entrada.`)
  assert.equal(
    push.recebidos.find((aviso) => aviso.tipo === 'porta')?.titulo,
    `🔔 ${NOME} está na entrada`,
  )
  assert.deepEqual(perguntas, [])
})

test('porta antes da foto: toca na hora, sem esperar o nome', async () => {
  const { caso, tocadas } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])

  await caso.detectou({ passagemId: 'p11', confianca: 0.95, quantidade: 1 })
  // Nenhuma foto ainda, nenhum nome no overlay: "alguém", já.
  await caso.naPorta({ passagemId: 'p11', trilha: 4 })
  // O overlay já dizia o nome da trilha: ele vale.
  await caso.naPorta({ passagemId: 'p11', trilha: 4, nome: 'Maria' })

  assert.deepEqual(
    tocadas.filter(([quem]) => quem === 'zelo').map(([, frase]) => frase),
    [
      'Senhor, pessoa identificada está na entrada.',
      'Senhor, Maria está na entrada.',
    ],
  )
})

test('rosto visto de novo: fala o nome, pelo rosto, sem repetir à toa', async () => {
  const { caso, falado, avancar } = montar([
    {
      nome: NOME,
      rostos: amostras(ROSTO_DO_JOSE),
      aparencias: [{ vetor: ROUPA_DO_JOSE, em: AGORA.getTime() - 60_000 }],
    },
  ])

  // Saiu de costas: a foto só tinha a roupa.
  await caso.detectou({ passagemId: 'p20', confianca: 0.9, quantidade: 1 })
  await caso.fotografou({
    passagemId: 'p20',
    assinaturas: { aparencia: ROUPA_DO_JOSE },
    trilha: 1,
  })
  falado.length = 0
  // E voltou de frente bem depois — o Bruno de 2026-10-01.
  avancar(10_000)

  // Voltou de frente, na mesma passagem: agora pelo rosto.
  const reconhecida = caso.reviu({
    trilha: 2,
    assinaturas: { rosto: ROSTO_DO_JOSE },
  })
  assert.equal(reconhecida?.por, 'rosto')
  assert.deepEqual(falado, [
    `Senhor, pessoa ${NOME} identificada na câmera da entrada.`,
  ])

  // O rastreador trocou o id logo em seguida: não fala de novo.
  caso.reviu({ trilha: 3, assinaturas: { rosto: ROSTO_DO_JOSE } })
  assert.equal(falado.length, 1)

  // Rosto de quem o Zelo não conhece: silêncio, e nenhum nome.
  assert.equal(
    caso.reviu({ trilha: 4, assinaturas: { rosto: [0, 0, 1] } }),
    undefined,
  )
  assert.equal(falado.length, 1)
})

test('porta com duas pessoas: o nome da foto só vale para a trilha dela', async () => {
  const { caso, tocadas } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])

  await caso.detectou({ passagemId: 'p12', confianca: 0.95, quantidade: 2 })
  await caso.fotografou({
    passagemId: 'p12',
    assinaturas: { rosto: ROSTO_DO_JOSE },
    trilha: 1,
  })
  await caso.naPorta({ passagemId: 'p12', trilha: 2 })
  await caso.naPorta({ passagemId: 'p12', trilha: 3, nome: 'Maria' })

  assert.deepEqual(
    tocadas.filter(([quem]) => quem === 'zelo').map(([, frase]) => frase),
    [
      'Senhor, pessoa identificada está na entrada.',
      'Senhor, Maria está na entrada.',
    ],
  )
})

test('uma campainha fora do ar não cala a outra nem o push', async () => {
  const push = gravador('push')
  const falhas: string[] = []
  const tocadas: string[] = []
  const caso = new AvisarPassagemNaCamera({
    imediatos: [push],
    comFoto: [],
    voz: { dizer: () => undefined },
    campainhas: [
      { nome: 'alexa', tocar: () => Promise.reject(new Error('sem login')) },
      {
        nome: 'zelo',
        tocar: (frase) => {
          tocadas.push(frase)
          return Promise.resolve()
        },
      },
    ],
    relogio: { agora: () => AGORA },
    rostos: {
      listar: () => [],
      lembrar: () => undefined,
      esquecer: () => undefined,
      esquecerAmostra: () => undefined,
    },
    passagens: {
      assinaturasDe: () => undefined,
      marcar: () => undefined,
      miniaturasDe: () => ({}),
    },
    aoFalhar: (canal) => falhas.push(canal),
  })

  await caso.naPorta({})

  assert.deepEqual(falhas, ['alexa'])
  assert.equal(tocadas.length, 1)
  assert.equal(push.recebidos[0]?.tipo, 'porta')
})

test('Quintal: o nome da câmera na frase, e canal desligado não toca', async () => {
  const push = gravador('push')
  const whatsapp = gravador('whatsapp')
  const tocadas: string[] = []
  const caso = new AvisarPassagemNaCamera({
    imediatos: [push],
    comFoto: [whatsapp],
    voz: { dizer: () => undefined },
    camera: () => 'Quintal',
    canais: () => ({ zelo: true, alexa: false, push: true, whatsapp: false }),
    campainhas: [
      {
        nome: 'zelo',
        tocar: (frase) => {
          tocadas.push(`zelo: ${frase}`)
          return Promise.resolve()
        },
      },
      {
        nome: 'alexa',
        tocar: (frase) => {
          tocadas.push(`alexa: ${frase}`)
          return Promise.resolve()
        },
      },
    ],
    relogio: { agora: () => AGORA },
    rostos: {
      listar: () => [],
      lembrar: () => undefined,
      esquecer: () => undefined,
      esquecerAmostra: () => undefined,
    },
    passagens: {
      assinaturasDe: () => undefined,
      marcar: () => undefined,
      miniaturasDe: () => ({}),
    },
  })

  await caso.naPorta({ motivo: 'entrou' })

  assert.deepEqual(tocadas, [
    'zelo: Senhor, pessoa identificada está na entrada do quintal.',
  ])
  assert.equal(
    push.recebidos[0]?.titulo,
    '🔔 Pessoa identificada está na entrada do quintal',
  )
  assert.equal(whatsapp.recebidos.length, 0)
})

test('o rosto logo depois da roupa não repete o nome', async () => {
  // ERROS.mp4 (2026-10-02): "José, pela roupa" e, 4 s depois, "José".
  const { caso, falado, avancar } = montar([
    {
      nome: NOME,
      rostos: amostras(ROSTO_DO_JOSE),
      aparencias: [{ vetor: ROUPA_DO_JOSE, em: AGORA.getTime() - 60_000 }],
    },
  ])
  await caso.detectou({ passagemId: 'p30', confianca: 0.9, quantidade: 1 })
  await caso.fotografou({
    passagemId: 'p30',
    assinaturas: { aparencia: ROUPA_DO_JOSE },
    trilha: 1,
  })
  avancar(4_000)
  caso.reviu({ trilha: 1, assinaturas: { rosto: ROSTO_DO_JOSE } })
  assert.deepEqual(falado, [
    `Senhor, pessoa ${NOME} identificada na câmera da entrada, pela roupa.`,
  ])
})

test('o nome que chega depois da campainha corrige o "alguém" em todo lugar', async () => {
  const { caso, falado, push, tocadas, anunciadas, avancar } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])
  await caso.detectou({ passagemId: 'p31', confianca: 0.9, quantidade: 1 })
  // A campainha toca antes de o rosto aparecer.
  await caso.naPorta({ passagemId: 'p31', trilha: 1, motivo: 'parada' })
  assert.deepEqual(
    tocadas.map(([, frase]) => frase)[0],
    ['Senhor, pessoa identificada está na entrada.'][0],
  )
  avancar(4_000)
  caso.reviu({ trilha: 1, assinaturas: { rosto: ROSTO_DO_JOSE } })

  const frase = `Senhor, era ${NOME} na entrada.`
  assert.deepEqual(falado, [frase])
  // A Alexa diz o nome sem tocar de novo; o Zelo não está aqui (já falou).
  assert.deepEqual(anunciadas, [['alexa', frase]])
  await new Promise((pronto) => setImmediate(pronto))
  const ultimo = push.recebidos.at(-1)
  assert.equal(ultimo?.tipo, 'porta')
  assert.equal(ultimo.titulo, `🔔 Era ${NOME} na entrada`)
})

test('reconhecido depois da foto: o push leva o nome, uma vez', async () => {
  const { caso, push } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])
  await caso.detectou({ passagemId: 'p32', confianca: 0.9, quantidade: 1 })
  await caso.fotografou({ passagemId: 'p32', assinaturas: {}, trilha: 1 })
  caso.reviu({ trilha: 1, assinaturas: { rosto: ROSTO_DO_JOSE } })
  await new Promise((pronto) => setImmediate(pronto))
  const comNome = push.recebidos.filter((aviso) => aviso.titulo.includes(NOME))
  assert.equal(comNome.length, 1)
  assert.equal(comNome[0]?.titulo, `${NOME} na câmera da entrada`)
})

test('invasão: a sirene em vez da campainha, com o nome', async () => {
  const { caso, sirenes, tocadas, push, whatsapp } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])
  await caso.detectou({ passagemId: 'p33', confianca: 0.9, quantidade: 1 })
  await caso.invadiu({ passagemId: 'p33', trilha: 5, nome: NOME })
  const frase = `Senhor, ${NOME} está invadindo a entrada.`
  assert.deepEqual(sirenes, [
    ['zelo', frase],
    ['alexa', frase],
  ])
  assert.equal(tocadas.length, 0)
  assert.equal(push.recebidos.at(-1)?.tipo, 'invasao')
  assert.equal(whatsapp.recebidos.at(-1)?.titulo, '🚨 Invasão na entrada')
})

test('invasão de quem não se conhece: "pessoa identificada"', async () => {
  const { caso, sirenes } = montar()
  await caso.detectou({ passagemId: 'p34', confianca: 0.9, quantidade: 1 })
  await caso.invadiu({ passagemId: 'p34', trilha: 5 })
  assert.equal(
    sirenes[0]?.[1],
    'Senhor, pessoa identificada está invadindo a entrada.',
  )
})

test('sem nome primeiro, com nome depois: "ainda está na câmera", no gênero dado', async () => {
  // ERRO_2.mp4 (2026-10-02): "pessoa identificada" e, segundos depois, o nome.
  const { caso, falado, anunciadas, avancar } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE), genero: 'masculino' },
  ])
  await caso.detectou({ passagemId: 'p40', confianca: 0.9, quantidade: 1 })
  await caso.fotografou({ passagemId: 'p40', assinaturas: {}, trilha: 1 })
  // A primeira frase vai ao Zelo e à Alexa.
  const primeira = 'Senhor, pessoa identificada na câmera da entrada.'
  assert.deepEqual(falado, [primeira])
  assert.deepEqual(anunciadas, [['alexa', primeira]])

  avancar(5_000)
  caso.reviu({ trilha: 1, assinaturas: { rosto: ROSTO_DO_JOSE } })
  assert.equal(
    falado.at(-1),
    `Senhor, ${NOME}, que ainda está na câmera da entrada, foi identificado.`,
  )
  // A Alexa diz o mesmo que o Zelo (2026-10-03) — antes, só a primeira frase.
  assert.deepEqual(anunciadas.at(-1), ['alexa', falado.at(-1)])
  assert.equal(anunciadas.length, 2)
})

test('MELHORIA_3: saiu de casa já na zona — a campainha antes da chegada, e o nome na zona diz "está na entrada"', async () => {
  const { caso, falado, push, anunciadas, avancar } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])
  // A campainha toca antes das 3 detecções da chegada.
  await caso.naPorta({ trilha: 1, motivo: 'parada' })
  avancar(1_000)
  await caso.detectou({ passagemId: 'p40', confianca: 0.9, quantidade: 1 })
  avancar(2_000)
  caso.reviu({
    trilha: 1,
    assinaturas: { rosto: ROSTO_DO_JOSE },
    naPorta: true,
  })

  const frase = `Senhor, ${NOME} está na entrada.`
  assert.deepEqual(falado, [frase])
  assert.deepEqual(anunciadas, [['alexa', frase]])
  await new Promise((pronto) => setImmediate(pronto))
  assert.equal(push.recebidos.at(-1)?.titulo, `🔔 ${NOME} está na entrada`)

  // Saiu: de onde estava, a entrada.
  falado.length = 0
  await caso.saiu(5)
  assert.deepEqual(falado, [
    `Senhor, pessoa ${NOME} permaneceu por cinco segundos e saiu da entrada.`,
  ])
  assert.equal(push.recebidos.at(-1)?.titulo, `${NOME} saiu da entrada`)
})

test('o nome que chega depois da campainha, já fora da zona: "era ... na entrada"', async () => {
  const { caso, falado, avancar } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])
  await caso.detectou({ passagemId: 'p41', confianca: 0.9, quantidade: 1 })
  await caso.naPorta({ passagemId: 'p41', trilha: 1, motivo: 'parada' })
  avancar(4_000)
  caso.reviu({
    trilha: 1,
    assinaturas: { rosto: ROSTO_DO_JOSE },
    naPorta: false,
  })
  assert.deepEqual(falado, [`Senhor, era ${NOME} na entrada.`])
})

test('o nome já dito nesta passagem não volta 8 s depois (MELHORIA_3, 94,9 s)', async () => {
  const { caso, falado, avancar } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])
  await caso.detectou({ passagemId: 'p42', confianca: 0.9, quantidade: 1 })
  await caso.fotografou({
    passagemId: 'p42',
    assinaturas: { rosto: ROSTO_DO_JOSE },
    trilha: 1,
  })
  avancar(5_000)
  await caso.naPorta({ passagemId: 'p42', trilha: 1, motivo: 'parada' })
  avancar(9_000)
  caso.reviu({
    trilha: 2,
    assinaturas: { rosto: ROSTO_DO_JOSE },
    naPorta: true,
  })
  // Só a foto falou; a campainha falou pelo Zelo dela; o rosto revisto calou.
  assert.deepEqual(falado, [
    `Senhor, pessoa ${NOME} identificada na câmera da entrada.`,
  ])
})

test('quem invadiu sai "do quintal"; quem só passou sai "da câmera"', async () => {
  const quintal = montar()
  // A câmera do caso padrão é a Entrada; a do quintal vem pelo `camera`.
  const caso = new AvisarPassagemNaCamera({
    imediatos: [],
    comFoto: [],
    voz: { dizer: (texto) => quintal.falado.push(texto) },
    camera: () => 'Quintal',
    relogio: { agora: () => AGORA },
    rostos: {
      listar: () => [],
      lembrar: () => undefined,
      esquecer: () => undefined,
      esquecerAmostra: () => undefined,
    },
    passagens: {
      assinaturasDe: () => undefined,
      marcar: () => undefined,
      miniaturasDe: () => ({}),
    },
  })
  await caso.detectou({ passagemId: 'p43', confianca: 0.9, quantidade: 1 })
  await caso.invadiu({ passagemId: 'p43', trilha: 1 })
  await caso.saiu(30)
  assert.equal(
    quintal.falado.at(-1),
    'Senhor, a pessoa identificada anteriormente permaneceu por trinta segundos e saiu do quintal.',
  )

  await caso.detectou({ passagemId: 'p44', confianca: 0.9, quantidade: 1 })
  await caso.naPorta({ passagemId: 'p44', trilha: 1, motivo: 'parada' })
  await caso.saiu(30)
  assert.match(quintal.falado.at(-1) ?? '', /e saiu da entrada do quintal\.$/)
})

test('o que o Zelo diz, a Alexa diz: o nome que chega depois e a saída', async () => {
  // Pedido do Jose em 2026-10-03: a Alexa calava na saída.
  const { caso, falado, anunciadas } = montar([
    { nome: NOME, rostos: amostras(ROSTO_DO_JOSE) },
  ])
  await caso.detectou({ passagemId: 'p50', confianca: 0.9, quantidade: 1 })
  await caso.fotografou({ passagemId: 'p50', assinaturas: {}, trilha: 1 })
  caso.reviu({ trilha: 1, assinaturas: { rosto: ROSTO_DO_JOSE } })
  await caso.saiu(11)

  assert.equal(falado.length, 3)
  assert.deepEqual(
    anunciadas.map(([, frase]) => frase),
    falado,
  )
  assert.match(falado[2] ?? '', /permaneceu por onze segundos e saiu da câmera/)
})

// --- As regras do dono (2026-10-05) ----------------------------------------

/** As regras de sempre com o que o teste muda. */
function regrasCom(mudancas: {
  pessoa?: Partial<RegrasDeAviso['pessoa']>
  porta?: Partial<RegrasDeAviso['porta']>
  invasao?: Partial<RegrasDeAviso['invasao']>
  textos?: RegrasDeAviso['textos']
}): RegrasDeAviso {
  return normalizarRegras({
    ...REGRAS_PADRAO,
    pessoa: { ...REGRAS_PADRAO.pessoa, ...mudancas.pessoa },
    porta: { ...REGRAS_PADRAO.porta, ...mudancas.porta },
    invasao: { ...REGRAS_PADRAO.invasao, ...mudancas.invasao },
    textos: mudancas.textos ?? {},
  })
}

/** Uma passagem inteira do José: detectou, fotografou e saiu. */
async function passagemDoJose(
  caso: AvisarPassagemNaCamera,
  id: string,
): Promise<void> {
  await caso.detectou({ passagemId: id, confianca: 0.9, quantidade: 1 })
  await caso.fotografou({
    passagemId: id,
    original: ORIGINAL,
    assinaturas: { rosto: ROSTO_DO_JOSE },
  })
  await caso.saiu(15)
}

test('máximo de avisos da mesma pessoa: a passagem além dele cala inteira, e volta com a janela', async () => {
  const { caso, falado, push, whatsapp, avancar } = montar(
    [{ nome: NOME, rostos: amostras(ROSTO_DO_JOSE) }],
    undefined,
    regrasCom({ pessoa: { maximo: 1, janelaMin: 60 } }),
  )

  await passagemDoJose(caso, 'p1')
  const ditas = falado.length
  const noWhatsApp = whatsapp.recebidos.length
  assert.equal(ditas, 2) // identificado + saída

  // Dez minutos depois, de novo: só o push da detecção, que sai antes de se
  // saber quem é. Nem fala, nem WhatsApp, nem saída.
  avancar(10 * 60_000)
  const pushes = push.recebidos.length
  await passagemDoJose(caso, 'p2')
  assert.equal(falado.length, ditas)
  assert.equal(whatsapp.recebidos.length, noWhatsApp)
  assert.deepEqual(
    push.recebidos.slice(pushes).map((aviso) => aviso.tipo),
    ['deteccao'],
  )

  // A janela andou: fala de novo.
  avancar(60 * 60_000)
  await passagemDoJose(caso, 'p3')
  assert.equal(falado.length, ditas + 2)
})

test('máximo de avisos sem nome é por câmera, e a campainha toca do mesmo jeito', async () => {
  const { caso, falado, push, tocadas } = montar(
    [],
    undefined,
    regrasCom({ pessoa: { maximoSemNome: 1, janelaMin: 30 } }),
  )
  const desconhecida = async (id: string): Promise<void> => {
    await caso.detectou({ passagemId: id, confianca: 0.8, quantidade: 1 })
    await caso.fotografou({ passagemId: id, assinaturas: {} })
  }
  await desconhecida('p1')
  await caso.saiu(5)
  assert.equal(falado.length, 2)

  const pushes = push.recebidos.length
  await desconhecida('p2')
  // Calada, até o push da detecção — o balde de gente sem nome já encheu.
  assert.equal(falado.length, 2)
  assert.equal(push.recebidos.length, pushes)

  // A porta não entra na conta: é a campainha.
  await caso.naPorta({ passagemId: 'p2' })
  assert.equal(tocadas.length, 2) // zelo e alexa
})

test('o intervalo do mesmo nome é o das regras', async () => {
  const { caso, falado, avancar } = montar(
    [{ nome: NOME, rostos: amostras(ROSTO_DO_JOSE) }],
    undefined,
    regrasCom({ pessoa: { intervaloS: 30 } }),
  )
  // Sem foto: o nome chega pela primeira vez no meio da passagem.
  await caso.detectou({ passagemId: 'p1', confianca: 0.9, quantidade: 1 })
  caso.reviu({ trilha: 1, assinaturas: { rosto: ROSTO_DO_JOSE } })
  assert.equal(falado.length, 1)
  await caso.saiu(5)
  const ditas = falado.length

  // Outra passagem 10 s depois: com os 8 s de sempre falaria; com 30, não.
  avancar(10_000)
  await caso.detectou({ passagemId: 'p2', confianca: 0.9, quantidade: 1 })
  caso.reviu({ trilha: 2, assinaturas: { rosto: ROSTO_DO_JOSE } })
  assert.equal(falado.length, ditas)
  avancar(25_000)
  caso.reviu({ trilha: 3, assinaturas: { rosto: ROSTO_DO_JOSE } })
  assert.equal(falado.length, ditas + 1)
})

test('texto reescrito vale no Zelo, na Alexa, no push e no WhatsApp; o resto fica como era', async () => {
  const { caso, falado, anunciadas, push, whatsapp } = montar(
    [{ nome: NOME, rostos: amostras(ROSTO_DO_JOSE) }],
    undefined,
    regrasCom({
      textos: {
        'pessoa.fala': 'Atenção: {nome} chegou {da_camera}{pela_roupa}.',
        'pessoa.titulo': '{Nome} · {hora}',
        'pessoa.saida.fala': '{Nome} foi embora depois de {duracao}.',
      },
    }),
  )
  await passagemDoJose(caso, 'p1')

  assert.deepEqual(falado, [
    `Atenção: ${NOME} chegou da entrada.`,
    `${NOME} foi embora depois de quinze segundos.`,
  ])
  assert.deepEqual(
    anunciadas.map(([, frase]) => frase),
    falado,
  )
  const chegada = whatsapp.recebidos.find((aviso) => aviso.tipo === 'chegada')
  assert.equal(chegada?.titulo, `${NOME} · 17:32`)
  // O texto do WhatsApp não foi reescrito: é o de sempre.
  assert.match(chegada.texto, /pelo rosto \(100% de semelhança\) às 17:32/)
  assert.equal(
    push.recebidos.at(-1)?.titulo,
    `${NOME} saiu da câmera da entrada`,
  )
})

test('atraso: o nome volta na hora, e a fala e o aviso só depois de soltar a espera', async () => {
  const { caso, falado, whatsapp, esperas } = montar(
    [{ nome: NOME, rostos: amostras(ROSTO_DO_JOSE) }],
    undefined,
    regrasCom({ pessoa: { atrasoS: 4 } }),
  )
  await caso.detectou({ passagemId: 'p1', confianca: 0.9, quantidade: 1 })
  const reconhecida = await caso.fotografou({
    passagemId: 'p1',
    original: ORIGINAL,
    assinaturas: { rosto: ROSTO_DO_JOSE },
  })
  // O nome no vídeo não espera o aviso.
  assert.equal(reconhecida?.nome, NOME)
  assert.deepEqual(falado, [])
  assert.deepEqual(
    esperas.map((espera) => espera.ms),
    [4_000, 4_000], // o push da detecção e o aviso da foto
  )

  for (const espera of esperas) espera.soltar()
  await new Promise((pronto) => setImmediate(pronto))
  assert.equal(falado.length, 1)
  assert.equal(whatsapp.recebidos.length, 1)
})

test('invasão: imediata por padrão; com atraso, a sirene espera — e a frase é a do dono', async () => {
  const imediata = montar()
  await imediata.caso.invadiu({ passagemId: 'p1' })
  assert.equal(imediata.sirenes.length, 2)
  assert.equal(imediata.esperas.length, 0)

  const { caso, sirenes, esperas, push } = montar(
    [],
    undefined,
    regrasCom({
      invasao: { atrasoS: 3 },
      textos: { 'invasao.fala': 'Alerta! {Quem} entrou {na_camera}.' },
    }),
  )
  await caso.invadiu({ passagemId: 'p1' })
  assert.equal(sirenes.length, 0)
  assert.equal(push.recebidos.length, 0)
  assert.deepEqual(
    esperas.map((espera) => espera.ms),
    [3_000],
  )
  esperas[0]?.soltar()
  await new Promise((pronto) => setImmediate(pronto))
  assert.deepEqual(sirenes, [
    ['zelo', 'Alerta! Pessoa identificada entrou na entrada.'],
    ['alexa', 'Alerta! Pessoa identificada entrou na entrada.'],
  ])
  assert.equal(push.recebidos[0]?.tipo, 'invasao')
})

test('campainha: imediata por padrão; com atraso, toca só depois — e o nome volta na hora', async () => {
  const imediata = montar([{ nome: NOME, rostos: amostras(ROSTO_DO_JOSE) }])
  await imediata.caso.naPorta({ passagemId: 'p1', nome: NOME })
  assert.equal(imediata.tocadas.length, 2)
  assert.equal(imediata.esperas.length, 0)

  const { caso, tocadas, push, esperas } = montar(
    [{ nome: NOME, rostos: amostras(ROSTO_DO_JOSE) }],
    undefined,
    regrasCom({
      porta: { atrasoS: 5 },
      textos: { 'porta.fala': '{Quem} chegou {na_entrada}.' },
    }),
  )
  await caso.naPorta({ passagemId: 'p1', nome: NOME })
  assert.equal(tocadas.length, 0)
  assert.equal(push.recebidos.length, 0)
  assert.deepEqual(
    esperas.map((espera) => espera.ms),
    [5_000],
  )
  esperas[0]?.soltar()
  await new Promise((pronto) => setImmediate(pronto))
  assert.deepEqual(tocadas, [
    ['zelo', `${NOME} chegou na entrada.`],
    ['alexa', `${NOME} chegou na entrada.`],
  ])
  assert.equal(push.recebidos[0]?.tipo, 'porta')
})
