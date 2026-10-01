import assert from 'node:assert/strict'
import { test } from 'node:test'

import { casaNome, daCamera, fraseDaPorta } from './lugar-da-camera.js'

test('o artigo sai do nome da câmera', () => {
  assert.equal(daCamera('Entrada'), 'da entrada')
  assert.equal(daCamera('Quintal'), 'do quintal')
  assert.equal(daCamera('Garagem'), 'da garagem')
  assert.equal(daCamera('Portão'), 'do portão')
})

test('quem passou pela grade entrou; quem ficou parado está na porta', () => {
  assert.equal(
    fraseDaPorta('alguém', 'Quintal', 'entrou'),
    'alguém entrou pela porta do quintal',
  )
  assert.equal(
    fraseDaPorta('José', 'Entrada', 'parada'),
    'José está na porta da entrada',
  )
})

test('o nome dito casa com o salvo sem acento, caixa ou "câmera"', () => {
  assert.equal(casaNome('quintal', 'Quintal'), true)
  assert.equal(casaNome('entrada', 'Câmera Entrada'), true)
  assert.equal(casaNome('garagem', 'Quintal'), false)
  assert.equal(casaNome('', 'Quintal'), false)
})
