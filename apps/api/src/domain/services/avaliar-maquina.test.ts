import assert from 'node:assert/strict'
import { test } from 'node:test'

import type {
  Hardware,
  PerfilDeMaquina,
  PlacaDeVideo,
} from '../value-objects/perfil-de-maquina.js'
import { avaliarMaquina } from './avaliar-maquina.js'

const RTX_5070: PlacaDeVideo = {
  nome: 'NVIDIA GeForce RTX 5070',
  fabricante: 'nvidia',
  vramMb: 12_227,
  computeCapability: 12,
}
const GTX_1660_SUPER: PlacaDeVideo = {
  nome: 'NVIDIA GeForce GTX 1660 SUPER',
  fabricante: 'nvidia',
  vramMb: 6_144,
  computeCapability: 7.5,
}
const GTX_750: PlacaDeVideo = {
  nome: 'NVIDIA GeForce GTX 750',
  fabricante: 'nvidia',
  vramMb: 4_096,
  computeCapability: 5,
}
const RX_550: PlacaDeVideo = {
  nome: 'Radeon RX 550 Series',
  fabricante: 'amd',
  vramMb: 4_096,
  computeCapability: null,
}

function maquina(parcial: Partial<Hardware>): Hardware {
  return {
    processador: 'Intel(R) Core(TM) i3-10100',
    nucleos: 4,
    threads: 8,
    ramGb: 16,
    placas: [],
    ...parcial,
  }
}

function perfil(hardware: Hardware, nome: PerfilDeMaquina) {
  const limites = avaliarMaquina(hardware).perfis.find(
    (item) => item.perfil === nome,
  )
  assert.ok(limites)
  return limites
}

test('a máquina do Jose (i5-13400F, 32 GB, RTX 5070) é ultra, com 5 câmeras', () => {
  const daqui = maquina({
    processador: '13th Gen Intel(R) Core(TM) i5-13400F',
    nucleos: 10,
    threads: 16,
    ramGb: 32,
    placas: [RTX_5070],
  })
  const avaliacao = avaliarMaquina(daqui)
  assert.equal(avaliacao.recomendado, 'ultra')
  const ultra = perfil(daqui, 'ultra')
  assert.equal(ultra.modeloDeConversa, 'llama3.1:8b')
  assert.equal(ultra.ondeOuve, 'gpu')
  assert.equal(ultra.cameras, 5)
  assert.equal(ultra.deteccoesPorCamera, 15)
  // Com placa, o YOLO fica como está: sem teto e sem mexer nas threads.
  assert.equal(ultra.deteccoesTotais, null)
  assert.equal(ultra.threadsDoYolo, null)
  // O de hoje: BoT-SORT, que compensa o giro ao seguir alguém.
  assert.equal(ultra.rastreador, 'botsort')
})

test('i3 + GTX 1660 Super + 16 GB é alto, com 2 câmeras ao lado do 3B e do Whisper', () => {
  const cliente = maquina({ placas: [GTX_1660_SUPER] })
  assert.equal(avaliarMaquina(cliente).recomendado, 'alto')

  const alto = perfil(cliente, 'alto')
  assert.equal(alto.modeloDeConversa, 'llama3.2:3b')
  assert.equal(alto.ondeOuve, 'gpu')
  assert.equal(alto.cameras, 2)

  // Sem o LLM sobra placa, e com o ByteTrack o i3 vai às 5 medidas.
  assert.equal(perfil(cliente, 'medio').cameras, 5)
  assert.equal(perfil(cliente, 'baixo').cameras, 5)
  assert.equal(perfil(cliente, 'baixo').rastreador, 'bytetrack')

  const ultra = perfil(cliente, 'ultra')
  assert.equal(ultra.cabe, false)
})

test('i5 + GTX 1660 Super: o processador deixa o baixo ir a 5 câmeras', () => {
  const cliente = maquina({
    processador: 'Intel(R) Core(TM) i5-10400',
    nucleos: 6,
    threads: 12,
    placas: [GTX_1660_SUPER],
  })
  assert.equal(perfil(cliente, 'baixo').cameras, 5)
})

test('i3 sem placa: vídeo em 4 câmeras, detecção em 1, e o YOLO com teto', () => {
  const cliente = maquina({})
  const avaliacao = avaliarMaquina(cliente)
  assert.equal(avaliacao.placa, null)
  assert.equal(avaliacao.recomendado, 'medio')

  const baixo = perfil(cliente, 'baixo')
  assert.equal(baixo.ondeDetecta, 'cpu')
  assert.equal(baixo.cameras, 4)
  assert.equal(baixo.camerasComDeteccao, 1)
  assert.equal(baixo.deteccoesPorCamera, 4)
  assert.equal(baixo.deteccoesTotais, 4)
  assert.equal(baixo.threadsDoYolo, 3)

  assert.equal(perfil(cliente, 'medio').ondeOuve, 'cpu')
  // Conversar a 10 palavras por segundo não é conversar.
  assert.equal(perfil(cliente, 'alto').cabe, false)
})

test('i3 antigo de 4 threads sem placa: o essencial, e o baixo com aviso de detecção lenta', () => {
  const antigo = maquina({
    processador: 'Intel(R) Core(TM) i3-7100',
    nucleos: 2,
    threads: 4,
    ramGb: 8,
  })
  const avaliacao = avaliarMaquina(antigo)
  // Sem NVIDIA e com 8 GB, reconhecer custa a detecção (2026-10-07).
  assert.equal(avaliacao.recomendado, 'essencial')
  const baixo = perfil(antigo, 'baixo')
  assert.equal(baixo.cameras, 2)
  assert.ok(baixo.deteccoesPorCamera < 3)
  assert.ok(baixo.motivos.some((motivo) => motivo.includes('campainha')))
  assert.equal(perfil(antigo, 'medio').cabe, false)
})

test('GTX 750 e RX 550 não rodam a IA: o caminho é o do processador', () => {
  for (const placa of [GTX_750, RX_550]) {
    const avaliacao = avaliarMaquina(maquina({ placas: [placa] }))
    assert.equal(avaliacao.placa, null, placa.nome)
    assert.equal(
      perfil(maquina({ placas: [placa] }), 'baixo').ondeDetecta,
      'cpu',
    )
  }
  assert.match(
    avaliarMaquina(maquina({ placas: [GTX_750] })).sobreAPlaca,
    /anterior à série 16/,
  )
  assert.match(
    avaliarMaquina(maquina({ placas: [RX_550] })).sobreAPlaca,
    // Desde 2026-10-06 a Intel integrada ajuda; a AMD, só no vídeo.
    /ainda não roda em AMD/,
  )
})

test('NVIDIA sem nvidia-smi: a geração sai do nome', () => {
  const semSmi = { ...GTX_1660_SUPER, computeCapability: null }
  assert.notEqual(avaliarMaquina(maquina({ placas: [semSmi] })).placa, null)
  const antigaSemSmi = { ...GTX_750, computeCapability: null }
  assert.equal(avaliarMaquina(maquina({ placas: [antigaSemSmi] })).placa, null)
})

test('pouca RAM derruba o perfil e diz quanto falta', () => {
  const pouca = maquina({ ramGb: 6 })
  const baixo = perfil(pouca, 'baixo')
  assert.equal(baixo.cabe, false)
  assert.match(baixo.motivos[0] ?? '', /8 GB de RAM; a máquina tem 6 GB/)
  // O essencial ainda cabe em 6 GB: é ele o recomendado.
  assert.equal(perfil(pouca, 'essencial').cabe, true)
  assert.equal(avaliarMaquina(pouca).recomendado, 'essencial')
  // Com menos ainda, nada cabe: o recomendado cai no degrau de baixo.
  assert.equal(avaliarMaquina(maquina({ ramGb: 4 })).recomendado, 'essencial')
  assert.equal(perfil(maquina({ ramGb: 4 }), 'essencial').cabe, false)
})

test('emulado na máquina do Jose: i3 sem placa vira o i3 de 8 threads, sem GPU', () => {
  const daqui = maquina({
    processador: '13th Gen Intel(R) Core(TM) i5-13400F',
    nucleos: 10,
    threads: 16,
    ramGb: 32,
    placas: [RTX_5070],
  })
  const avaliacao = avaliarMaquina(daqui, 'i3-sem-placa')
  assert.equal(avaliacao.emulada, 'i3-sem-placa')
  assert.equal(avaliacao.hardware.threads, 8)
  assert.equal(avaliacao.placa, null)
  assert.equal(avaliacao.recomendado, 'medio')

  // Com placa, a emulada é a 1660 Super do relatório.
  const comPlaca = avaliarMaquina(daqui, 'i3-com-placa')
  assert.equal(comPlaca.placa?.vramMb, 6_144)
  assert.equal(comPlaca.recomendado, 'alto')
})

test('emular nunca dá mais do que a máquina tem', () => {
  const fraca = maquina({ threads: 4, nucleos: 2, ramGb: 8 })
  const avaliacao = avaliarMaquina(fraca, 'i5-com-placa')
  assert.equal(avaliacao.hardware.threads, 4)
  // Sem NVIDIA de verdade, não existe 1660 emulada.
  assert.equal(avaliacao.placa, null)
})

// --- Intel integrada (2026-10-06): o notebook i5 com Iris -------------------

const IRIS_XE: PlacaDeVideo = {
  nome: 'Intel(R) Iris(R) Xe Graphics',
  fabricante: 'intel',
  vramMb: 1_024,
  computeCapability: null,
}
const NOTEBOOK_I5 = {
  processador: '11th Gen Intel(R) Core(TM) i5-1135G7',
  nucleos: 4,
  threads: 8,
  ramGb: 16,
}

test('notebook i5 com Iris Xe: no baixo, o vídeo e o YOLO vão para a placa Intel', () => {
  const notebook = maquina({ ...NOTEBOOK_I5, placas: [IRIS_XE] })
  const avaliacao = avaliarMaquina(notebook)
  // A placa da IA "de sempre" é a NVIDIA: aqui não há.
  assert.equal(avaliacao.placa, null)
  assert.match(avaliacao.sobreAPlaca, /Iris.*OpenVINO/)
  assert.match(avaliacao.sobreAPlaca, /até 2 câmeras/)

  const baixo = perfil(notebook, 'baixo')
  assert.equal(baixo.cabe, true)
  assert.equal(baixo.ondeDetecta, 'gpu')
  assert.deepEqual(baixo.componentes, {
    yolo: true,
    reconhecimento: true,
    escuta: false,
    conversa: false,
  })
  assert.equal(baixo.cameras, 5)
  // O teto da ponte segue em 12/s, mas a detecção é em duas câmeras: foi o
  // que o notebook i5-1235U com Iris Xe aguentou (5,0/s cada, 2026-10-07).
  assert.equal(baixo.deteccoesTotais, 12)
  assert.equal(baixo.camerasComDeteccao, 2)
  assert.equal(baixo.deteccoesPorCamera, 6)
  // O teto de threads fica: é o que segura o processador se o OpenVINO faltar.
  assert.equal(baixo.threadsDoYolo, 3)
  assert.equal(baixo.rastreador, 'bytetrack')
})

test('notebook i5-1235U com Iris e 8 GB: o essencial é o recomendado, sem reconhecimento', () => {
  // O notebook medido em 2026-10-07 (`docs/performance/`).
  const notebook = maquina({
    processador: '12th Gen Intel(R) Core(TM) i5-1235U',
    nucleos: 10,
    threads: 12,
    ramGb: 8,
    placas: [IRIS_XE],
  })
  const avaliacao = avaliarMaquina(notebook)
  assert.equal(avaliacao.recomendado, 'essencial')

  const essencial = perfil(notebook, 'essencial')
  assert.equal(essencial.cabe, true)
  assert.deepEqual(essencial.componentes, {
    yolo: true,
    reconhecimento: false,
    escuta: false,
    conversa: false,
  })
  assert.equal(essencial.ondeDetecta, 'gpu')
  assert.equal(essencial.rastreador, 'bytetrack')

  // O baixo continua cabendo — quem quer os nomes escolhe ele —, e diz o preço.
  const baixo = perfil(notebook, 'baixo')
  assert.equal(baixo.cabe, true)
  assert.ok(baixo.motivos.some((motivo) => motivo.includes('essencial')))
})

test('com 16 GB ou NVIDIA, o essencial não é recomendado', () => {
  const notebook16 = maquina({ ...NOTEBOOK_I5, placas: [IRIS_XE] })
  assert.notEqual(avaliarMaquina(notebook16).recomendado, 'essencial')
  const comPlaca = maquina({ ramGb: 8, placas: [GTX_1660_SUPER] })
  assert.notEqual(avaliarMaquina(comPlaca).recomendado, 'essencial')
})

test('com Intel, o LLM continua não cabendo — a placa integrada não o roda', () => {
  const notebook = maquina({ ...NOTEBOOK_I5, placas: [IRIS_XE] })
  assert.equal(perfil(notebook, 'alto').cabe, false)
  assert.equal(perfil(notebook, 'ultra').cabe, false)
  assert.notEqual(avaliarMaquina(notebook).recomendado, 'alto')
})

test('a mesma máquina sem a Iris rende menos: vídeo e YOLO no processador', () => {
  const comIris = perfil(
    maquina({ ...NOTEBOOK_I5, placas: [IRIS_XE] }),
    'baixo',
  )
  const semIris = perfil(maquina({ ...NOTEBOOK_I5, placas: [] }), 'baixo')
  assert.equal(semIris.ondeDetecta, 'cpu')
  assert.ok((semIris.deteccoesTotais ?? 0) < (comIris.deteccoesTotais ?? 0))
  assert.ok(semIris.camerasComDeteccao < comIris.camerasComDeteccao)
})

test('UHD rende metade da Iris Xe; HD de quatro dígitos não serve', () => {
  const uhd = maquina({
    ...NOTEBOOK_I5,
    placas: [{ ...IRIS_XE, nome: 'Intel(R) UHD Graphics 620' }],
  })
  assert.equal(perfil(uhd, 'baixo').ondeDetecta, 'gpu')
  assert.equal(perfil(uhd, 'baixo').deteccoesTotais, 6)

  const antiga = maquina({
    ...NOTEBOOK_I5,
    placas: [{ ...IRIS_XE, nome: 'Intel(R) HD Graphics 4600' }],
  })
  assert.equal(perfil(antiga, 'baixo').ondeDetecta, 'cpu')
  assert.match(avaliarMaquina(antiga).sobreAPlaca, /antiga demais/)
})

test('notebook com Iris e uma NVIDIA fraca: quem ajuda é a Iris', () => {
  const optimus = maquina({
    ...NOTEBOOK_I5,
    placas: [
      {
        nome: 'NVIDIA GeForce MX150',
        fabricante: 'nvidia',
        vramMb: 2_048,
        computeCapability: 6.1,
      },
      IRIS_XE,
    ],
  })
  assert.equal(avaliarMaquina(optimus).placa, null)
  assert.equal(perfil(optimus, 'baixo').ondeDetecta, 'gpu')
})

test('placa AMD: o texto diz que o vídeo usa a placa e a IA não', () => {
  const amd = maquina({ placas: [RX_550] })
  assert.match(avaliarMaquina(amd).sobreAPlaca, /vídeo usa a placa/)
  assert.equal(perfil(amd, 'baixo').ondeDetecta, 'cpu')
})
