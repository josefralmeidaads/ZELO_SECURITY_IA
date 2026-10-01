import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  casaNome,
  daCamera,
  fraseDaPorta,
  resumoDoReparo,
} from './lugar-da-camera.js'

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

test('o resumo do reparo diz como cada câmera ficou', () => {
  assert.equal(
    resumoDoReparo([
      { nome: 'Entrada', fase: 'ao_vivo' },
      { nome: 'Quintal', fase: 'ao_vivo' },
    ]),
    'Pronto, senhor. As câmeras Entrada e Quintal estão ao vivo de novo.',
  )
  assert.equal(
    resumoDoReparo([
      { nome: 'Entrada', fase: 'ao_vivo' },
      { nome: 'Quintal', fase: 'erro', mensagem: 'a câmera não respondeu' },
    ]),
    'Senhor, reiniciei as câmeras. Entrada ao vivo e Quintal não abriu: a câmera não respondeu.',
  )
  assert.match(
    resumoDoReparo([{ nome: 'Entrada', fase: 'sem_resposta' }]),
    /a ponte das câmeras não respondeu/,
  )
})
