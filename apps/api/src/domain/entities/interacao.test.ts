import assert from 'node:assert/strict'
import { test } from 'node:test'

import { InteracaoJaConcluida } from '../errors/interacao-ja-concluida.js'
import { EtapaNaoAberta } from '../errors/etapa-nao-aberta.js'
import type { Relogio } from '../ports/relogio.js'
import { Comando } from '../value-objects/comando.js'
import { Enunciado } from '../value-objects/enunciado.js'
import { Interacao } from './interacao.js'

class RelogioFalso implements Relogio {
  constructor(private instante = new Date('2026-08-10T12:00:00.000Z')) {}

  agora(): Date {
    return new Date(this.instante)
  }

  avancarMs(ms: number): void {
    this.instante = new Date(this.instante.getTime() + ms)
  }
}

function nova(relogio: Relogio): Interacao {
  return Interacao.iniciar(
    'interacao-1',
    'sessao-1',
    Enunciado.de('acenda a luz da cozinha', 0.9),
    relogio,
  )
}

test('mede a duração de cada etapa pelo Relogio injetado', () => {
  const relogio = new RelogioFalso()
  const interacao = nova(relogio)

  interacao.iniciarEtapa('resolucao')
  relogio.avancarMs(12)
  interacao.encerrarEtapa('resolucao')

  interacao.iniciarEtapa('execucao')
  relogio.avancarMs(340)
  interacao.encerrarEtapa('execucao')

  assert.equal(interacao.duracaoDaEtapa('resolucao'), 12)
  assert.equal(interacao.duracaoDaEtapa('execucao'), 340)
})

test('etapa aberta não reporta duração — zero mentiria "instantâneo"', () => {
  const interacao = nova(new RelogioFalso())
  interacao.iniciarEtapa('execucao')
  assert.equal(interacao.duracaoDaEtapa('execucao'), undefined)
})

test('concluir fecha as etapas que ficaram abertas', () => {
  const relogio = new RelogioFalso()
  const interacao = nova(relogio)

  interacao.iniciarEtapa('execucao')
  relogio.avancarMs(50)
  interacao.concluir('falha')

  assert.equal(interacao.duracaoDaEtapa('execucao'), 50)
})

test('fechar etapa que não abriu é erro de domínio, não silêncio', () => {
  const interacao = nova(new RelogioFalso())
  assert.throws(() => {
    interacao.encerrarEtapa('sintese')
  }, EtapaNaoAberta)
})

test('ausência de intenção é dado — nasce indefinida', () => {
  const interacao = nova(new RelogioFalso())
  assert.equal(interacao.intencao, undefined)
  assert.equal(interacao.resultado, undefined)
  assert.equal(interacao.concluida, false)
})

test('interação concluída não aceita mais mudanças', () => {
  const interacao = nova(new RelogioFalso())
  interacao.concluir('sucesso')

  assert.equal(interacao.concluida, true)
  assert.throws(() => {
    interacao.registrarComando(Comando.de('ligar', 'luz-cozinha'))
  }, InteracaoJaConcluida)
  assert.throws(() => {
    interacao.concluir('falha')
  }, InteracaoJaConcluida)
})

test('D17: guarda como desfazer, na ordem contrária', () => {
  const interacao = nova(new RelogioFalso())
  interacao.registrarComando(Comando.de('ligar', 'luz-cozinha'))
  interacao.registrarComando(Comando.de('desligar', 'luz-quarto'))

  assert.deepEqual(
    interacao.comoDesfazer.map((c) => [c.acao, c.dispositivoId]),
    [
      ['ligar', 'luz-quarto'],
      ['desligar', 'luz-cozinha'],
    ],
  )
})

test('etapas e comandos devolvidos não são as listas vivas', () => {
  const interacao = nova(new RelogioFalso())
  interacao.registrarComando(Comando.de('ligar', 'luz-cozinha'))

  const antes = interacao.comandos
  interacao.registrarComando(Comando.de('ligar', 'luz-quarto'))

  assert.equal(antes.length, 1)
})
