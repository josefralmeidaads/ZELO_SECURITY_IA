import assert from 'node:assert/strict'
import { test } from 'node:test'

import { lerCamerasVigiadas } from './notificacoes.js'

test('sem escolha guardada, a vigilância cobre todas — o de antes', () => {
  assert.equal(lerCamerasVigiadas(null), null)
  assert.equal(lerCamerasVigiadas('todas'), null)
})

test('a escolha volta como a lista de ids', () => {
  assert.deepEqual(lerCamerasVigiadas('["entrada","quintal"]'), [
    'entrada',
    'quintal',
  ])
})

test('valor estragado vale como todas, e nunca como nenhuma', () => {
  assert.equal(lerCamerasVigiadas('{quebrado'), null)
  assert.equal(lerCamerasVigiadas('{"a":1}'), null)
  assert.deepEqual(lerCamerasVigiadas('["entrada",3]'), ['entrada'])
})
