import assert from 'node:assert/strict'
import { test } from 'node:test'

import { escolherConexao, type MedidaDeConexao } from './melhor-conexao.js'

const tcp: MedidaDeConexao = {
  transporte: 'tcp',
  abriu: true,
  quadrosPorSegundo: 30,
  perdas: 0,
  maiorBuracoMs: 40,
}
const udp: MedidaDeConexao = { ...tcp, transporte: 'udp' }

test('quem perde pacote perde — mesmo com mais quadros', () => {
  const escolhida = escolherConexao([
    { ...udp, perdas: 12, quadrosPorSegundo: 30 },
    { ...tcp, quadrosPorSegundo: 26 },
  ])
  assert.equal(escolhida?.transporte, 'tcp')
})

test('sem perda nos dois, ganha quem entrega mais quadros (além de 10%)', () => {
  assert.equal(
    escolherConexao([
      { ...tcp, quadrosPorSegundo: 12 },
      { ...udp, quadrosPorSegundo: 20 },
    ])?.transporte,
    'udp',
  )
  // 29 contra 30 é ruído da medida: empate, e o empate é do TCP.
  assert.equal(
    escolherConexao([
      { ...udp, quadrosPorSegundo: 30 },
      { ...tcp, quadrosPorSegundo: 29 },
    ])?.transporte,
    'tcp',
  )
})

test('com os quadros iguais, ganha quem tranca menos', () => {
  assert.equal(
    escolherConexao([
      { ...tcp, maiorBuracoMs: 900 },
      { ...udp, maiorBuracoMs: 60 },
    ])?.transporte,
    'udp',
  )
})

test('só conta o que abriu; nenhuma aberta, nenhuma escolhida', () => {
  assert.equal(
    escolherConexao([{ transporte: 'tcp', abriu: false }, udp])?.transporte,
    'udp',
  )
  assert.equal(
    escolherConexao([
      { transporte: 'tcp', abriu: false },
      { transporte: 'udp', abriu: false },
    ]),
    undefined,
  )
})
