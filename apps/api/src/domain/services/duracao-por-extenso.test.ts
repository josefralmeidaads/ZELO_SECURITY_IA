import assert from 'node:assert/strict'
import { test } from 'node:test'

import { duracaoEscrita, duracaoFalada } from './duracao-por-extenso.js'

test('segundos soltos', () => {
  assert.equal(duracaoFalada(12), 'doze segundos')
  assert.equal(duracaoEscrita(12), '12 segundos')
  assert.equal(duracaoFalada(1), 'um segundo')
})

test('menos de um segundo ainda é alguém que passou', () => {
  assert.equal(duracaoFalada(0.2), 'um segundo')
})

test('minutos e segundos', () => {
  assert.equal(duracaoFalada(125), 'dois minutos e cinco segundos')
  assert.equal(duracaoEscrita(125), '2 minutos e 5 segundos')
  assert.equal(duracaoFalada(60), 'um minuto')
})

test('hora é feminino, e só as duas unidades maiores entram', () => {
  assert.equal(duracaoFalada(3600 + 2 * 60 + 5), 'uma hora e dois minutos')
  assert.equal(duracaoFalada(2 * 3600 + 5), 'duas horas')
  assert.equal(duracaoEscrita(2 * 3600 + 5), '2 horas')
})
