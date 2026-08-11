import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Comando } from '../value-objects/comando.js'
import { Enunciado } from '../value-objects/enunciado.js'
import type { Intencao } from '../value-objects/intencao.js'
import { Dispositivo } from '../entities/dispositivo.js'
import { SeletorDeModelo } from './seletor-de-modelo.js'

const CONVERSA: Intencao = { tipo: 'conversa' }
const COMANDO: Intencao = {
  tipo: 'comando',
  comando: Comando.de('ligar', 'luz-cozinha'),
  alvo: Dispositivo.de({
    id: 'luz-cozinha',
    nome: 'luz da cozinha',
    comodo: 'cozinha',
    tipo: 'luz',
  }),
}

function decidir(texto: string, nuvem = true, intencao = CONVERSA) {
  return new SeletorDeModelo(nuvem).decidir(Enunciado.de(texto), intencao)
}

test('nuvem desligada encerra o assunto antes de qualquer heurística', () => {
  // D1: o default seguro é o que sobrevive à distração.
  const decisao = decidir('me escreva um artigo detalhadamente', false)
  assert.equal(decisao.destino, 'local')
  assert.match(decisao.motivo, /desligada/)
})

test('1. comando de dispositivo é sempre local', () => {
  const decisao = decidir('acenda a luz da cozinha', true, COMANDO)
  assert.equal(decisao.destino, 'local')
})

test('2. conversa comum é local — este é o caminho normal', () => {
  assert.equal(decidir('bom dia, tudo bem?').destino, 'local')
  assert.equal(decidir('como foi seu dia?').destino, 'local')
})

test('3. pedido explícito do usuário manda para a nuvem', () => {
  const decisao = decidir('pergunta pro modelo grande sobre isso')
  assert.equal(decisao.destino, 'nuvem')
  assert.match(decisao.motivo, /o senhor pediu/)
})

test('3. tarefa da lista nomeada de D7 manda para a nuvem', () => {
  for (const dito of [
    'me escreve uma função em python',
    'explique em detalhe como funciona',
    'redija um artigo sobre o assunto',
  ]) {
    assert.equal(decidir(dito).destino, 'nuvem', dito)
  }
})

test('3. modelo local que já falhou manda para a nuvem', () => {
  const decisao = new SeletorDeModelo(true).decidir(
    Enunciado.de('tenta de novo'),
    CONVERSA,
    true,
  )
  assert.equal(decisao.destino, 'nuvem')
  assert.match(decisao.motivo, /não deu conta/)
})

test('toda decisão vem com um motivo em uma frase', () => {
  // D7: "Se o roteador não sabe justificar em uma frase, o destino é local."
  for (const dito of [
    'bom dia',
    'me escreve um script',
    'usa a nuvem para responder',
  ]) {
    const decisao = decidir(dito)
    assert.ok(decisao.motivo.length > 0, dito)
    assert.ok(!decisao.motivo.includes('\n'), dito)
  }
})

test('assunto que apenas menciona a nuvem não vira roteamento para a nuvem', () => {
  // "a nuvem estava bonita hoje" não é pedido de modelo grande.
  assert.equal(decidir('a nuvem estava bonita hoje').destino, 'local')
})
