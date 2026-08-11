import assert from 'node:assert/strict'
import { test } from 'node:test'

import { numeroPorExtenso } from './conta-por-extenso.js'
import { calcular, interpretarConta } from './interpretar-conta.js'

function conta(texto: string): string | undefined {
  const pedido = interpretarConta(texto)
  if (pedido === undefined) return undefined
  return numeroPorExtenso(calcular(pedido))
}

test('as quatro operações, em algarismo e por extenso', () => {
  // O Whisper alterna entre os dois sem critério: a mesma pergunta sai como
  // "12 vezes 7" numa vez e "doze vezes sete" na outra.
  assert.equal(conta('quanto é doze vezes sete'), 'oitenta e quatro')
  assert.equal(conta('quanto é 12 vezes 7'), 'oitenta e quatro')
  assert.equal(conta('quanto é quinze mais vinte e sete'), 'quarenta e dois')
  assert.equal(conta('quanto é cem menos trinta e três'), 'sessenta e sete')
  assert.equal(conta('quanto é cem dividido por quatro'), 'vinte e cinco')
})

test('número por extenso segue o que o português impõe', () => {
  assert.equal(numeroPorExtenso(100), 'cem')
  assert.equal(numeroPorExtenso(101), 'cento e um')
  assert.equal(numeroPorExtenso(1_000), 'mil')
  assert.equal(numeroPorExtenso(1_005), 'mil e cinco')
  assert.equal(numeroPorExtenso(2_000), 'dois mil')
  assert.equal(numeroPorExtenso(-7), 'menos sete')
  // Acima de um milhão a fala deixa de ajudar, e o algarismo volta.
  assert.equal(numeroPorExtenso(2_000_000), '2000000')
})

test('divisão que não fecha vira decimal falado', () => {
  assert.equal(
    conta('quanto é dez dividido por quatro'),
    'dois vírgula cinquenta',
  )
})

test('divisão por zero não é conta, e sai daqui', () => {
  // Devolver `undefined` manda para o LLM, que ao menos sabe dizer que não dá.
  assert.equal(interpretarConta('quanto é dez dividido por zero'), undefined)
})

test('frase comum com "mais" ou "menos" não vira conta', () => {
  // O risco do outro lado: responder um número no meio de uma conversa.
  assert.equal(interpretarConta('me diz mais sobre isso'), undefined)
  assert.equal(interpretarConta('quero menos barulho'), undefined)
  assert.equal(interpretarConta('mais ou menos assim'), undefined)
})
