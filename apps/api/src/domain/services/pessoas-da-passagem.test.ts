import assert from 'node:assert/strict'
import { test } from 'node:test'

import { agruparPessoas, type AmostraDaPessoa } from './pessoas-da-passagem.js'

const ROSTO_A = [1, 0, 0]
const ROSTO_B = [0, 1, 0]
const ROSTO_C = [0, 0, 1]

function amostra(
  i: number,
  trilha: number,
  rosto?: number[],
  aparencia?: number[],
): AmostraDaPessoa {
  return {
    i,
    trilha,
    ...(rosto === undefined ? {} : { rosto, qualidade: 0.8 }),
    ...(aparencia === undefined ? {} : { aparencia }),
    temMiniatura: rosto !== undefined,
    temCorpo: aparencia !== undefined,
  }
}

const caixa = (trilha: number, x: number, confianca?: number) => ({
  trilha,
  x,
  y: 0.2,
  w: 0.1,
  h: 0.3,
  ...(confianca === undefined ? {} : { confianca }),
})

test('um cartão por pessoa da foto, da esquerda para a direita', () => {
  const pessoas = agruparPessoas({
    trilhaDaFoto: 7,
    amostras: [amostra(0, 7, ROSTO_A), amostra(1, 3, ROSTO_B)],
    caixas: [caixa(7, 0.3, 0.82), caixa(3, 0.1, 0.88)],
  })
  assert.deepEqual(
    pessoas.map((pessoa) => [
      pessoa.chave,
      pessoa.daFoto,
      pessoa.caixa?.confianca,
    ]),
    [
      ['p3', false, 0.88],
      ['p7', true, 0.82],
    ],
  )
})

test('quem está na foto sem amostra nenhuma ainda ganha cartão (o motociclista)', () => {
  const pessoas = agruparPessoas({
    trilhaDaFoto: 2,
    amostras: [amostra(0, 2, ROSTO_A)],
    caixas: [caixa(2, 0.1), caixa(-2, 0.3, 0.67)],
  })
  assert.deepEqual(
    pessoas.map((pessoa) => [pessoa.chave, pessoa.amostras.length]),
    [
      ['p2', 1],
      ['p-2', 0],
    ],
  )
})

test('quem não está na foto não vira cartão: uma pessoa na foto, um cartão', () => {
  // O 11:41 do Canal 3: só José na foto, e cinco trilhas de outra gente que
  // passou durante a passagem.
  const pessoas = agruparPessoas({
    trilhaDaFoto: 2,
    amostras: [
      amostra(0, 2, ROSTO_A),
      amostra(1, 9, ROSTO_B),
      amostra(2, 11, ROSTO_C),
      amostra(3, 14, undefined, [1, 0]),
    ],
    caixas: [caixa(2, 0.4)],
  })
  assert.deepEqual(
    pessoas.map((pessoa) => [pessoa.chave, pessoa.amostras.length]),
    [['p2', 1]],
  )
})

test('o rastreador renumerou a mesma pessoa: as amostras voltam para o cartão dela', () => {
  const pessoas = agruparPessoas({
    trilhaDaFoto: 1,
    amostras: [
      amostra(0, 1, ROSTO_A),
      amostra(1, 2, ROSTO_B),
      amostra(2, 18, [0.98, 0.1, 0]),
      amostra(3, 18, undefined, [1, 1]),
    ],
    caixas: [caixa(1, 0.4), caixa(2, 0.2)],
  })
  assert.deepEqual(
    pessoas
      .filter((pessoa) => pessoa.daFoto)
      .map((pessoa) => [pessoa.trilhas, pessoa.amostras.length]),
    [[[1, 18], 3]],
  )
  assert.equal(pessoas.length, 2)
})

test('rosto parecido com dois da foto, sem folga: não vai para nenhum', () => {
  const pessoas = agruparPessoas({
    trilhaDaFoto: 1,
    amostras: [
      amostra(0, 1, [1, 0, 0]),
      amostra(1, 2, [0.8, 0.6, 0]),
      amostra(2, 5, [0.95, 0.31, 0]),
    ],
    caixas: [caixa(1, 0.1), caixa(2, 0.5)],
  })
  assert.deepEqual(
    pessoas.map((pessoa) => pessoa.trilhas),
    [[1], [2]],
  )
})

test('pela roupa só com mais gente na foto, e nunca numa foto de uma pessoa só', () => {
  const sozinha = agruparPessoas({
    trilhaDaFoto: 1,
    amostras: [
      amostra(0, 1, undefined, [1, 0]),
      amostra(1, 5, undefined, [1, 0]),
    ],
    caixas: [caixa(1, 0.1)],
  })
  assert.deepEqual(sozinha[0]?.trilhas, [1])

  const duas = agruparPessoas({
    trilhaDaFoto: 1,
    amostras: [
      amostra(0, 1, undefined, [1, 0]),
      amostra(1, 2, undefined, [0, 1]),
      amostra(2, 5, undefined, [1, 0.05]),
    ],
    caixas: [caixa(1, 0.1), caixa(2, 0.5)],
  })
  assert.deepEqual(
    duas.map((pessoa) => pessoa.trilhas),
    [[1, 5], [2]],
  )
})

test('passagem antiga, sem caixas: só a pessoa da foto, como antes', () => {
  const pessoas = agruparPessoas({
    trilhaDaFoto: 4,
    amostras: [
      amostra(0, 4, ROSTO_A),
      amostra(1, 9, [0.99, 0.05, 0]),
      amostra(2, 12, ROSTO_B),
    ],
    caixas: [],
  })
  assert.deepEqual(
    pessoas.map((pessoa) => [pessoa.chave, pessoa.trilhas, pessoa.daFoto]),
    [['p4', [4, 9], true]],
  )
})
