import assert from 'node:assert/strict'
import { test } from 'node:test'

import { entramSemAlvo, estaVigiada, semAlvo } from './alvos-da-vigilancia.js'

const canal1 = { id: 'canal1' }
const canal3 = { id: 'canal3', vigiarPessoas: false, vigiarVeiculos: false }
const garagem = { id: 'garagem', vigiarPessoas: false }
const cameras = [canal1, canal3, garagem]

const desligada = { ligada: false, cameras: null }

test('sem alvo é só quando pessoas e veículos estão desligados', () => {
  assert.equal(semAlvo(canal1), false)
  assert.equal(semAlvo(garagem), false)
  assert.equal(semAlvo(canal3), true)
})

test('vigiada: ligada e na escolha — sem escolha, todas', () => {
  assert.equal(estaVigiada('canal3', desligada), false)
  assert.equal(estaVigiada('canal3', { ligada: true, cameras: null }), true)
  assert.equal(
    estaVigiada('canal3', { ligada: true, cameras: ['canal1'] }),
    false,
  )
  assert.equal(
    estaVigiada('canal3', { ligada: false, cameras: ['canal3'] }),
    false,
  )
})

test('a câmera marcada sem nada para detectar volta a detectar', () => {
  assert.deepEqual(
    entramSemAlvo(cameras, desligada, { ligada: true, cameras: ['canal3'] }),
    [canal3],
  )
})

test('ligar a de todas pega as sem alvo, e só elas', () => {
  assert.deepEqual(
    entramSemAlvo(cameras, desligada, { ligada: true, cameras: null }),
    [canal3],
  )
})

test('quem escolheu só veículos fica como escolheu', () => {
  assert.deepEqual(
    entramSemAlvo(cameras, desligada, { ligada: true, cameras: ['garagem'] }),
    [],
  )
})

test('quem já estava vigiada não é mexida ao marcar outra câmera', () => {
  assert.deepEqual(
    entramSemAlvo(
      cameras,
      { ligada: true, cameras: ['canal3'] },
      { ligada: true, cameras: ['canal3', 'canal1'] },
    ),
    [],
  )
})

test('desligar a vigilância não mexe em ninguém', () => {
  assert.deepEqual(
    entramSemAlvo(cameras, { ligada: true, cameras: ['canal1'] }, desligada),
    [],
  )
})
