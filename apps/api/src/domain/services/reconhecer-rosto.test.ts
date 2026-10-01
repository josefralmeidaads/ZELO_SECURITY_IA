import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  nomeRespondido,
  reconhecer,
  simOuNao,
  VALIDADE_DA_APARENCIA_MS,
} from './reconhecer-rosto.js'

function unitario(...valores: number[]): number[] {
  const norma = Math.hypot(...valores)
  return valores.map((v) => v / norma)
}

const AGORA = 1_000_000_000
const ROUPA_DO_JOSE = unitario(1, 0, 0)

const JOSE = {
  nome: 'José',
  assinaturas: [unitario(1, 0, 0), unitario(0.9, 0.1, 0)],
  aparencias: [{ vetor: ROUPA_DO_JOSE, em: AGORA - 60_000 }],
}
const MARIA = { nome: 'Maria', assinaturas: [unitario(0, 1, 0)] }

test('pelo rosto: vale a assinatura mais parecida de cada pessoa', () => {
  const resultado = reconhecer(
    { rosto: unitario(0.95, 0.05, 0) },
    [JOSE, MARIA],
    AGORA,
  )
  assert.ok((resultado?.semelhanca ?? 0) > 0.99)
  assert.equal(resultado?.nome, 'José')
  assert.equal(resultado.por, 'rosto')
})

test('abaixo do limiar é desconhecido, não o mais próximo', () => {
  assert.equal(
    reconhecer({ rosto: unitario(0, 0, 1) }, [JOSE, MARIA], AGORA),
    undefined,
  )
})

test('pela aparência, só no mesmo período — roupa muda de um dia para outro', () => {
  const agora = reconhecer({ aparencia: ROUPA_DO_JOSE }, [JOSE], AGORA)
  assert.equal(agora?.por, 'aparencia')

  const amanha = reconhecer(
    { aparencia: ROUPA_DO_JOSE },
    [JOSE],
    AGORA + VALIDADE_DA_APARENCIA_MS + 1,
  )
  assert.equal(amanha, undefined)
})

test('rosto visível que não bate não vira conhecido pela roupa', () => {
  const resultado = reconhecer(
    { rosto: unitario(0, 0, 1), aparencia: ROUPA_DO_JOSE },
    [JOSE],
    AGORA,
  )
  assert.equal(resultado, undefined)
})

test('dois motociclistas diferentes (0,66, medido) não são a mesma pessoa', () => {
  const outro = [0.66, Math.sqrt(1 - 0.66 ** 2), 0]
  assert.equal(reconhecer({ aparencia: outro }, [JOSE], AGORA), undefined)
})

test('a resposta do WhatsApp vira nome, anônimo, ou nada', () => {
  assert.equal(nomeRespondido('  José  Almeida '), 'José Almeida')
  assert.equal(nomeRespondido('Anônimo'), null)
  assert.equal(nomeRespondido('anonima'), null)
  assert.equal(nomeRespondido('kkkk 😂'), undefined)
  assert.equal(nomeRespondido(''), undefined)
  // "Sim" não é nome de ninguém aqui: é a resposta do chatbot.
  assert.equal(nomeRespondido('Sim'), undefined)
})

test('SIM e NÃO como o teclado do celular escreve', () => {
  assert.equal(simOuNao('SIM'), 'sim')
  assert.equal(simOuNao('Sim.'), 'sim')
  assert.equal(simOuNao('não'), 'nao')
  assert.equal(simOuNao('NAO'), 'nao')
  assert.equal(simOuNao('Não conheço'), 'nao')
  assert.equal(simOuNao('José'), undefined)
})
