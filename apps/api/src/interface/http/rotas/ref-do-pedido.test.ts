import assert from 'node:assert/strict'
import { test } from 'node:test'

import { comRef, refDoPedido } from './notificacoes.js'

test('o ref vem do JSON cru, de qualquer pedido', () => {
  assert.equal(refDoPedido({ tipo: 'passagem.nomear', ref: 'a1' }), 'a1')
  assert.equal(refDoPedido({ tipo: 'inventado', ref: 'b2' }), 'b2')
  assert.equal(refDoPedido({ tipo: 'passagem.nomear' }), undefined)
  assert.equal(refDoPedido({ ref: 3 }), undefined)
  assert.equal(refDoPedido({ ref: '' }), undefined)
  assert.equal(refDoPedido('texto'), undefined)
  assert.equal(refDoPedido(null), undefined)
  assert.equal(refDoPedido({ ref: 'x'.repeat(90) })?.length, 40)
})

test('só o resultado leva o ref; o resto passa como veio', () => {
  const enviados: string[] = []
  const socket = comRef(
    {
      send: (dados) => {
        enviados.push(dados)
      },
    },
    'r9',
  )
  socket.send(JSON.stringify({ tipo: 'resultado', ok: true, mensagem: 'ok' }))
  const passagem = JSON.stringify({ tipo: 'passagem', id: 'p1' })
  socket.send(passagem)
  assert.deepEqual(JSON.parse(enviados[0] ?? '{}'), {
    tipo: 'resultado',
    ok: true,
    mensagem: 'ok',
    ref: 'r9',
  })
  assert.equal(enviados[1], passagem)
})
