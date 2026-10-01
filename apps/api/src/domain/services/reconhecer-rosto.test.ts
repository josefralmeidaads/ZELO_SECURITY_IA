import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  nomeRespondido,
  reconhecer,
  serveParaAprender,
  simOuNao,
  VALIDADE_DA_APARENCIA_MS,
  type AmostraDeRosto,
} from './reconhecer-rosto.js'

/** Vetores de rosto como amostras da biometria (cadastro, qualidade boa). */
function amostras(...vetores: number[][]): AmostraDeRosto[] {
  return vetores.map((vetor, i) => ({
    id: `teste${String(i)}-0000000${String(i)}`,
    vetor,
    em: 0,
    origem: 'camera',
    qualidade: 0.9,
  }))
}

function unitario(...valores: number[]): number[] {
  const norma = Math.hypot(...valores)
  return valores.map((v) => v / norma)
}

const AGORA = 1_000_000_000
const ROUPA_DO_JOSE = unitario(1, 0, 0)

const JOSE = {
  nome: 'José',
  rostos: amostras(unitario(1, 0, 0), unitario(0.9, 0.1, 0)),
  aparencias: [{ vetor: ROUPA_DO_JOSE, em: AGORA - 60_000 }],
}
const MARIA = { nome: 'Maria', rostos: amostras(unitario(0, 1, 0)) }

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

test('rosto ruim não afirma nome: o perfil de 31 px do "Apelido (Preta)"', () => {
  const perfil = { rosto: unitario(0.95, 0.05, 0), qualidade: 0 }
  assert.equal(reconhecer(perfil, [JOSE, MARIA], AGORA), undefined)
  // …mas não cala a roupa: de costas ou de lado, ela ainda fala.
  const comRoupa = reconhecer(
    { ...perfil, aparencia: ROUPA_DO_JOSE },
    [JOSE, MARIA],
    AGORA,
  )
  assert.equal(comRoupa?.por, 'aparencia')
  assert.equal(comRoupa.nome, 'José')
})

test('margem: parecido com dois quase igual é "pessoa", não um nome', () => {
  // 0,58 para um e 0,63 para o outro — como José e Bruno, no rosto pequeno.
  const a = { nome: 'A', rostos: amostras(unitario(1, 0, 0)) }
  const b = { nome: 'B', rostos: amostras(unitario(0.75, 0.66, 0)) }
  const entre = unitario(0.58, 0.3, 0.76)
  assert.equal(reconhecer({ rosto: entre }, [a, b], AGORA), undefined)
  // Sozinho, o mesmo rosto passa: não há segundo colocado perto.
  assert.equal(reconhecer({ rosto: entre }, [a], AGORA)?.nome, 'A')
})

test('aprender sozinho só pelo rosto e com folga larga', () => {
  const firme = reconhecer({ rosto: unitario(1, 0, 0) }, [JOSE, MARIA], AGORA)
  assert.ok(serveParaAprender(firme, 0.8))
  assert.equal(serveParaAprender(firme, 0.3), false)
  const pelaRoupa = reconhecer({ aparencia: ROUPA_DO_JOSE }, [JOSE], AGORA)
  assert.equal(serveParaAprender(pelaRoupa, 0.9), false)
  assert.equal(serveParaAprender(undefined, 0.9), false)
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
