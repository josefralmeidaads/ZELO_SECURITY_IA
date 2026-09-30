import assert from 'node:assert/strict'
import { test } from 'node:test'

import { nomeRespondido, reconhecer } from './reconhecer-rosto.js'

function unitario(...valores: number[]): number[] {
  const norma = Math.hypot(...valores)
  return valores.map((v) => v / norma)
}

const JOSE = {
  nome: 'José',
  assinaturas: [unitario(1, 0, 0), unitario(0.9, 0.1, 0)],
}
const MARIA = { nome: 'Maria', assinaturas: [unitario(0, 1, 0)] }

test('vale a assinatura mais parecida de cada pessoa', () => {
  const resultado = reconhecer(unitario(0.95, 0.05, 0), [JOSE, MARIA])
  // Nesta ordem: o `assert.equal` estreita o tipo, e depois dele o `?.` sobra.
  assert.ok((resultado?.semelhanca ?? 0) > 0.99)
  assert.equal(resultado?.nome, 'José')
})

test('abaixo do limiar é desconhecido, não o mais próximo', () => {
  assert.equal(reconhecer(unitario(0, 0, 1), [JOSE, MARIA]), undefined)
})

test('sem ninguém nomeado, ninguém é reconhecido', () => {
  assert.equal(reconhecer(unitario(1, 0, 0), []), undefined)
})

test('a resposta do WhatsApp vira nome, anônimo, ou nada', () => {
  assert.equal(nomeRespondido('  José  Almeida '), 'José Almeida')
  assert.equal(nomeRespondido('Anônimo'), null)
  assert.equal(nomeRespondido('anonima'), null)
  assert.equal(nomeRespondido('kkkk 😂'), undefined)
  assert.equal(nomeRespondido(''), undefined)
})
