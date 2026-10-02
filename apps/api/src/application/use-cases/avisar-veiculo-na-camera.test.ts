import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  AvisoDaCamera,
  CanalDeAviso,
} from '../../domain/ports/canal-de-aviso.js'
import type {
  RegistroDePassagensDeVeiculo,
  RepositorioDeVeiculos,
  VeiculoConhecido,
  VeiculoDaPassagem,
} from '../../domain/ports/veiculos.js'
import type { DadosDaPlaca } from '../../domain/services/veiculo.js'
import { AvisarVeiculoNaCamera } from './avisar-veiculo-na-camera.js'

const PALIO: DadosDaPlaca = {
  marca: 'FIAT',
  modelo: 'PALIO ELX FLEX',
  ano: '2008',
  anoModelo: '2008',
  cor: 'Cinza',
  fonte: 'teste',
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

/** Os veículos em memória — as mesmas regras do arquivo: a placa é a chave. */
function veiculosEmMemoria(): RepositorioDeVeiculos {
  const todos = new Map<string, VeiculoConhecido>()
  return {
    ler: (placa) => todos.get(placa),
    listar: () => [...todos.values()],
    avistar: (placa, visto, em) => {
      const antes = todos.get(placa)
      const novo: VeiculoConhecido = {
        ...antes,
        placa,
        tipo: visto.tipo,
        ...(visto.cor === undefined ? {} : { cor: visto.cor }),
        avistamentos: (antes?.avistamentos ?? 0) + 1,
        confirmacoes: antes?.confirmacoes ?? 0,
        primeiraVez: antes?.primeiraVez ?? em,
        ultimaVez: em,
        ultimaCamera: visto.camera,
        passagens: [...(antes?.passagens ?? []), visto.passagemId],
      }
      todos.set(placa, novo)
      return novo
    },
    viuPorUltimo: (placa, em) => {
      const antes = todos.get(placa)
      if (antes !== undefined) todos.set(placa, { ...antes, ultimaVez: em })
    },
    guardarDados: (placa, dados, em) => {
      const antes = todos.get(placa)
      if (antes !== undefined) {
        todos.set(placa, { ...antes, dados, consultadoEm: em })
      }
    },
    nomear: (placa, nome) => {
      const antes = todos.get(placa)
      if (antes === undefined) return undefined
      const { nome: _velho, ...resto } = antes
      const novo =
        nome === null
          ? resto
          : { ...resto, nome, confirmacoes: antes.confirmacoes + 1 }
      todos.set(placa, novo)
      return novo
    },
    esquecer: (placa) => {
      todos.delete(placa)
    },
  }
}

function passagensEmMemoria(): RegistroDePassagensDeVeiculo {
  const todas = new Map<string, VeiculoDaPassagem>()
  let proxima = 0
  return {
    abrirVeiculo: ({ tipo, camera }) => {
      proxima += 1
      const id = `p${String(proxima)}`
      todas.set(id, { tipo, camera, placaCerta: false })
      return { id }
    },
    fotografarVeiculo: (id, dados) => {
      const antes = todas.get(id)
      if (antes === undefined) return
      todas.set(id, {
        ...antes,
        placaCerta: dados.placaCerta,
        ...(dados.placa === undefined ? {} : { placa: dados.placa }),
        ...(dados.cor === undefined ? {} : { cor: dados.cor }),
      })
    },
    anotarVeiculo: (id, campos) => {
      const antes = todas.get(id)
      if (antes === undefined) return
      const { conhecido: _c, ampliada: _a, ...resto } = campos
      todas.set(id, { ...antes, ...resto })
    },
    lerVeiculo: (id) => todas.get(id),
    marcar: () => undefined,
  }
}

function montar(dados: DadosDaPlaca | undefined = PALIO) {
  const push = gravador('push')
  const whatsapp = gravador('whatsapp')
  const falado: string[] = []
  const naAlexa: string[] = []
  const perguntas: { veiculo: string; sugestao?: string }[] = []
  const consultadas: string[] = []
  const relogio = { ms: Date.parse('2026-10-02T18:00:00Z') }
  const passagens = passagensEmMemoria()
  const veiculos = veiculosEmMemoria()
  const aviso = new AvisarVeiculoNaCamera({
    imediatos: [push],
    comFoto: [whatsapp],
    voz: { dizer: (texto) => falado.push(texto) },
    campainhas: [
      {
        nome: 'alexa',
        tocar: () => Promise.resolve(),
        anunciar: (frase) => {
          naAlexa.push(frase)
          return Promise.resolve()
        },
      },
    ],
    camera: () => 'Quintal',
    relogio: { agora: () => new Date(relogio.ms) },
    veiculos,
    passagens,
    consulta: {
      nome: 'teste',
      consultar: (placa) => {
        consultadas.push(placa)
        return Promise.resolve(dados)
      },
    },
    perguntar: (_id, _hora, pergunta) => {
      perguntas.push(pergunta)
      return Promise.resolve()
    },
  })
  const passou = async (placa: string | undefined, placaCerta = true) => {
    const { id } = passagens.abrirVeiculo({
      tipo: 'carro',
      confianca: 0.97,
      camera: 'Quintal',
    })
    aviso.chegou(id, 'carro')
    const rotulo = await aviso.fotografou({
      passagemId: id,
      tipo: 'carro',
      original: new Uint8Array([1]),
      ampliada: new Uint8Array([2]),
      ampliadaEPlaca: placa !== undefined,
      ...(placa === undefined ? {} : { placa }),
      placaCerta,
      leituras: 3,
      cor: 'cinza',
    })
    return { id, rotulo }
  }
  return {
    aviso,
    passou,
    push,
    whatsapp,
    falado,
    naAlexa,
    perguntas,
    consultadas,
    relogio,
    veiculos,
  }
}

test('carro novo: Zelo e Alexa dizem tipo, câmera, placa, cor e modelo; todo canal recebe', async () => {
  const t = montar()
  const { rotulo } = await t.passou('HEO2C84')
  const [frase] = t.falado
  assert.match(
    frase ?? '',
    /um carro foi identificado passando na câmera do quintal/,
  )
  assert.match(
    frase ?? '',
    /placa agá, é, ó, dois, cê, oito, quatro, cor cinza/,
  )
  assert.match(frase ?? '', /Fiat Palio Elx Flex, ano dois mil e oito/)
  assert.deepEqual(t.naAlexa, [frase])
  assert.equal(t.push.recebidos.length, 1)
  assert.equal(
    t.whatsapp.recebidos[0]?.fotos?.legendaDoRecorte,
    'Placa ampliada — lida: HEO2C84',
  )
  assert.deepEqual(t.perguntas, [
    { veiculo: 'Carro Fiat Palio Elx Flex 2008, cinza, placa HEO2C84' },
  ])
  assert.deepEqual(rotulo, {
    placa: 'HEO2C84',
    modelo: 'Fiat Palio Elx Flex',
    ano: '2008',
    cor: 'cinza',
  })
})

test('nome dado vai para a placa, e a próxima passagem dela é dita pelo nome', async () => {
  const t = montar()
  const { id } = await t.passou('HEO2C84')
  assert.match(
    t.aviso.nomear(id, 'Palio do José'),
    /placa HEO2C84 é Palio do José/,
  )
  t.relogio.ms += 60_000
  await t.passou('HEO2C84')
  assert.match(
    t.falado.at(-1) ?? '',
    /^Senhor, veículo Palio do José, placa agá/,
  )
  // Conhecido: a pergunta é de confirmar, com o nome sugerido.
  assert.equal(t.perguntas.at(-1)?.sugestao, 'Palio do José')
})

test('placa incerta não vira nome, não é consultada e não pergunta', async () => {
  const t = montar()
  const { id } = await t.passou('HEO2C84', false)
  assert.match(t.falado[0] ?? '', /placa não legível/)
  assert.deepEqual(t.consultadas, [])
  assert.deepEqual(t.perguntas, [])
  assert.match(
    t.aviso.nomear(id, 'Palio do José'),
    /só reconheço veículo pela placa/i,
  )
  assert.equal(t.veiculos.ler('HEO2C84'), undefined)
})

test('outro carro cinza, de outra placa, não herda o nome', async () => {
  const t = montar()
  const { id } = await t.passou('HEO2C84')
  t.aviso.nomear(id, 'Palio do José')
  t.relogio.ms += 60_000
  await t.passou('ABC1D23')
  assert.doesNotMatch(t.falado.at(-1) ?? '', /Palio do José/)
})

test('a mesma placa na mesma câmera em menos de 20 s fica calada; depois, fala de novo', async () => {
  const t = montar()
  await t.passou('HEO2C84')
  t.relogio.ms += 10_000
  await t.passou('HEO2C84')
  assert.equal(t.falado.length, 1)
  t.relogio.ms += 30_000
  await t.passou('HEO2C84')
  assert.equal(t.falado.length, 2)
  assert.match(t.falado[1] ?? '', /identificado anteriormente, passou de novo/)
})

test('a saída diz quanto tempo ficou, pelo nome da placa', async () => {
  const t = montar()
  const { id } = await t.passou('HEO2C84')
  t.aviso.nomear(id, 'Palio do José')
  await t.aviso.saiu(id, 300)
  assert.match(
    t.falado.at(-1) ?? '',
    /veículo Palio do José, placa .* permaneceu por cinco minutos na câmera do quintal/,
  )
})
