import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Relogio } from '../ports/relogio.js'
import { Enunciado } from '../value-objects/enunciado.js'
import { RespostaSemEnunciado } from '../errors/resposta-sem-enunciado.js'
import { SessaoExpirada } from '../errors/sessao-expirada.js'
import { Sessao } from './sessao.js'

/** Relógio de teste: o domínio nunca lê o relógio da máquina (D2). */
class RelogioFalso implements Relogio {
  constructor(private instante = new Date('2026-08-10T12:00:00.000Z')) {}

  agora(): Date {
    return new Date(this.instante)
  }

  avancarMinutos(minutos: number): void {
    this.instante = new Date(this.instante.getTime() + minutos * 60_000)
  }
}

const POLITICA = { janela: 4, inatividadeMs: 15 * 60_000 }

function nova(relogio: Relogio, janela = POLITICA.janela): Sessao {
  return Sessao.iniciar('sessao-de-teste', { ...POLITICA, janela }, relogio)
}

function conversar(sessao: Sessao, pergunta: string, resposta: string): void {
  sessao.ouvir(Enunciado.de(pergunta))
  sessao.responder(resposta)
}

test('guarda o par pergunta e resposta na ordem', () => {
  const sessao = nova(new RelogioFalso())
  conversar(sessao, 'como foi seu dia?', 'Produtivo, senhor.')

  assert.deepEqual(
    sessao.turnos.map((turno) => [turno.papel, turno.texto]),
    [
      ['usuario', 'como foi seu dia?'],
      ['agente', 'Produtivo, senhor.'],
    ],
  )
})

test('invariante 1: a janela não cresce além do limite declarado', () => {
  const sessao = nova(new RelogioFalso())
  for (let i = 0; i < 10; i++)
    conversar(sessao, `pergunta ${String(i)}`, `resposta ${String(i)}`)

  assert.equal(sessao.turnos.length, POLITICA.janela)
  assert.equal(sessao.turnos.at(-1)?.texto, 'resposta 9')
})

test('a janela nunca começa por uma resposta órfã', () => {
  // Janela ímpar força o corte no meio de um par: a resposta sem a pergunta
  // que a originou seria contexto que induz o modelo ao erro.
  const sessao = nova(new RelogioFalso(), 3)
  for (let i = 0; i < 5; i++)
    conversar(sessao, `pergunta ${String(i)}`, `resposta ${String(i)}`)

  assert.equal(sessao.turnos[0]?.papel, 'usuario')
})

test('invariante 2: expira depois do silêncio configurado', () => {
  const relogio = new RelogioFalso()
  const sessao = nova(relogio)
  conversar(sessao, 'oi', 'Senhor.')

  relogio.avancarMinutos(14)
  assert.equal(sessao.expirou(), false)

  relogio.avancarMinutos(2)
  assert.equal(sessao.expirou(), true)
  assert.throws(() => {
    sessao.ouvir(Enunciado.de('e agora?'))
  }, SessaoExpirada)
})

test('atividade renova o prazo de inatividade', () => {
  const relogio = new RelogioFalso()
  const sessao = nova(relogio)

  for (let i = 0; i < 3; i++) {
    relogio.avancarMinutos(10)
    conversar(sessao, `pergunta ${String(i)}`, `resposta ${String(i)}`)
  }

  assert.equal(sessao.expirou(), false)
})

test('responder sem enunciado imediatamente antes é recusado', () => {
  const sessao = nova(new RelogioFalso())
  assert.throws(() => {
    sessao.responder('sem pergunta')
  }, RespostaSemEnunciado)

  conversar(sessao, 'oi', 'Senhor.')
  assert.throws(() => {
    sessao.responder('de novo')
  }, RespostaSemEnunciado)
})

test('turnos devolvidos não são a lista viva da sessão', () => {
  const sessao = nova(new RelogioFalso())
  conversar(sessao, 'oi', 'Senhor.')

  const antes = sessao.turnos
  conversar(sessao, 'de novo', 'Pois não.')

  assert.equal(antes.length, 2)
})

test('D15: a sessão não carrega consentimento', () => {
  // docs/decisoes.md D15 — garantido por teste, não por comentário: guardar
  // autorização na sessão transformaria "sim" em "sim para sempre".
  const sessao = nova(new RelogioFalso())
  conversar(sessao, 'oi', 'Senhor.')

  const proibido = /autoriza|consent|compartilh|permiss/i
  const campos = [
    ...Object.keys(sessao),
    ...Object.getOwnPropertyNames(Object.getPrototypeOf(sessao)),
  ]

  for (const campo of campos) {
    assert.ok(
      !proibido.test(campo),
      `Sessao expõe "${campo}" — autorização é pontual, por requisição, e não mora no contexto da conversa.`,
    )
  }
})
