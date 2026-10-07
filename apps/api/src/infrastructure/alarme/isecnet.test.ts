import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  COMANDO,
  bytesDoMac,
  comandoDeAnular,
  conferencia,
  interpretarQuadro,
  pedidoDeConexao,
  pedidoDoByte,
  quadroDeComando,
  respostaDaConexao,
} from './isecnet.js'

function bytes(hex: string): Buffer {
  return Buffer.from(hex.replace(/\s+/g, ''), 'hex')
}

/**
 * O estado que a central do MR Despachante devolveu em 2026-10-07, 14:55,
 * desarmada — uma ANM 24 Net G2 (`0x25`), 54 bytes de corpo.
 */
const ESTADO_REAL = bytes(
  `36 e9 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 25 00 01 00
   00 14 55 07 10 26 00 00 00 00 00 00 00 00 00 40 00 00 00 00 00 01 00 02
   02 7f 00 00 00 00 00 4a`,
)

/** O mesmo quadro com um byte trocado e a conferência refeita. */
function comByte(quadro: Buffer, posicao: number, valor: number): Buffer {
  const novo = Buffer.from(quadro)
  novo[posicao] = valor
  novo[novo.length - 1] = conferencia(novo.subarray(0, novo.length - 1))
  return novo
}

test('o quadro de comando bate com o vetor do isecnet-go (senha 1234, estado)', () => {
  assert.deepEqual(
    quadroDeComando('1234', [COMANDO.estado]),
    bytes('08 e9 21 31 32 33 34 5a 21 40'),
  )
})

test('armar e desarmar são um byte só depois da senha', () => {
  assert.equal(quadroDeComando('1234', [COMANDO.armar])[7], 0x41)
  assert.equal(quadroDeComando('1234', [COMANDO.desarmar])[7], 0x44)
  // Senha de seis dígitos: o tamanho acompanha.
  assert.equal(quadroDeComando('123456', [COMANDO.armar])[0], 10)
})

test('senha que não é de 4 a 6 dígitos nem chega a virar quadro', () => {
  assert.throws(() => quadroDeComando('123', [COMANDO.estado]), /ALARME_SENHA/)
  assert.throws(() => quadroDeComando('12a4', [COMANDO.estado]), /ALARME_SENHA/)
  assert.throws(
    () => quadroDeComando('1234567', [COMANDO.estado]),
    /ALARME_SENHA/,
  )
})

test('o pedido do byte é o do app: 01 FB 05', () => {
  assert.deepEqual(pedidoDoByte(), bytes('01 fb 05'))
})

test('o MAC vale com dois-pontos, com hífen e sem nada', () => {
  const esperado = [0xaa, 0xbb, 0xcc, 0x01, 0x02, 0x03]
  assert.deepEqual(bytesDoMac('AA:BB:CC:01:02:03'), esperado)
  assert.deepEqual(bytesDoMac('aa-bb-cc-01-02-03'), esperado)
  assert.deepEqual(bytesDoMac('aabbcc010203'), esperado)
  assert.throws(() => bytesDoMac('AA:BB:CC'), /ALARME_MAC/)
})

test('o pedido de conexão vai embaralhado com o byte do servidor', () => {
  const cliente = [1, 2, 3, 4, 5, 6, 7, 8]
  const cifrado = pedidoDeConexao(
    'AA:BB:CC:01:02:03',
    0x72,
    'ethernet',
    cliente,
  )
  const claro = Buffer.from(cifrado.map((valor) => valor ^ 0x72))

  assert.deepEqual(
    [...claro.subarray(0, 19)],
    [18, 0xe5, 5, ...cliente, 0xaa, 0xbb, 0xcc, 0x01, 0x02, 0x03, 0, 0x45],
  )
  assert.equal(claro[19], conferencia(claro.subarray(0, 19)))
  // Pelo chip do celular, muda só o canal.
  const peloChip = pedidoDeConexao('AA:BB:CC:01:02:03', 0, 'chip', cliente)
  assert.equal(peloChip[18], 0x47)
})

test('as respostas do servidor ao pedido da central', () => {
  for (const aceita of [0xfe, 0x45, 0x47, 0xe6]) {
    assert.equal(respostaDaConexao(aceita), 'aceita')
  }
  assert.equal(respostaDaConexao(0xe4), 'central_desconectada')
  assert.equal(respostaDaConexao(0xe8), 'central_ocupada')
  assert.equal(respostaDaConexao(0x00), 'desconhecida')
})

test('o estado real da central: ANM 24 Net G2, desarmada', () => {
  assert.deepEqual(interpretarQuadro(ESTADO_REAL), {
    tipo: 'estado',
    estado: {
      modelo: 0x25,
      armada: false,
      setoresAbertos: [],
      setoresAnulados: [],
    },
  })
})

test('setores abertos e anulados saem dos mapas de bits', () => {
  // O setor 1 aberto, como a central mandou às 15:10 (o primeiro byte em 01).
  const comSetor1 = interpretarQuadro(comByte(ESTADO_REAL, 2, 0x01))
  assert.deepEqual(
    comSetor1.tipo === 'estado' && comSetor1.estado.setoresAbertos,
    [1],
  )

  // Setores 2 e 9 abertos; o 24, o último da ANM 24, anulado.
  let quadro = comByte(ESTADO_REAL, 2, 0x02)
  quadro = comByte(quadro, 3, 0x01)
  quadro = comByte(quadro, 2 + 12 + 2, 0x80)
  const lido = interpretarQuadro(quadro)
  assert.ok(lido.tipo === 'estado')
  assert.deepEqual(lido.estado.setoresAbertos, [2, 9])
  assert.deepEqual(lido.estado.setoresAnulados, [24])
})

test('o comando de anular leva o mapa inteiro, do tamanho do modelo', () => {
  // ANM 24 Net: três bytes. AMT 2018: seis.
  assert.deepEqual(comandoDeAnular(0x25, [1]), [0x42, 0x01, 0x00, 0x00])
  assert.deepEqual(comandoDeAnular(0x25, [1, 9, 24]), [0x42, 0x01, 0x01, 0x80])
  assert.deepEqual(
    comandoDeAnular(0x1e, [48]),
    [0x42, 0x00, 0x00, 0x00, 0x00, 0x00, 0x80],
  )
  // Nenhum: o mapa zerado devolve todos à guarda. Setor que o modelo não tem
  // fica de fora.
  assert.deepEqual(comandoDeAnular(0x25, []), [0x42, 0x00, 0x00, 0x00])
  assert.deepEqual(comandoDeAnular(0x25, [0, 25, 99]), [0x42, 0x00, 0x00, 0x00])
})

test('armada pelo bit da central ou pelo de uma partição', () => {
  // Depois do tamanho e do 0xE9: o byte da central é o 22, o das partições o 21.
  const pelaCentral = interpretarQuadro(comByte(ESTADO_REAL, 2 + 22, 0x08))
  const pelaParticao = interpretarQuadro(comByte(ESTADO_REAL, 2 + 21, 0x01))

  assert.equal(pelaCentral.tipo === 'estado' && pelaCentral.estado.armada, true)
  assert.equal(
    pelaParticao.tipo === 'estado' && pelaParticao.estado.armada,
    true,
  )
})

test('resposta curta: aceito, ou o código da recusa', () => {
  assert.deepEqual(interpretarQuadro(bytes('02 e9 fe ea')), { tipo: 'aceito' })
  assert.deepEqual(interpretarQuadro(bytes('02 e9 e1 f5')), {
    tipo: 'recusado',
    codigo: 0xe1,
  })
})

test('a sobra de outra sessão (0xE7), como a central mandou, é quadro alheio', () => {
  // Chegou à frente do estado em 2026-10-07 — a conferência dela está certa.
  assert.deepEqual(interpretarQuadro(bytes('06 e7 02 95 48 92 ac ff')), {
    tipo: 'alheio',
  })
})

test('conferência errada ou quadro pela metade não vira estado', () => {
  const estragado = Buffer.from(ESTADO_REAL)
  estragado[24] = 0x08

  assert.deepEqual(interpretarQuadro(estragado), { tipo: 'invalido' })
  assert.deepEqual(interpretarQuadro(ESTADO_REAL.subarray(0, 20)), {
    tipo: 'invalido',
  })
  assert.deepEqual(interpretarQuadro(Buffer.alloc(0)), { tipo: 'invalido' })
})
