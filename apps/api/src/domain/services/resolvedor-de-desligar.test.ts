import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Enunciado } from '../value-objects/enunciado.js'
import { ResolvedorDeIntencao } from './resolvedor-de-intencao.js'

function resolver(texto: string) {
  return new ResolvedorDeIntencao(0.4).resolver(Enunciado.de(texto), [], [], [])
}

test('pede para desligar, confirma e cancela', () => {
  const pedido = resolver('desligue o computador')
  assert.equal(pedido.tipo, 'desligar')

  const confirma = resolver('confirmar')
  assert.equal(confirma.tipo, 'desligar')
  assert.equal((confirma as { confirmado: boolean }).confirmado, true)

  const cancela = resolver('cancele o desligamento')
  assert.equal((cancela as { cancelar: boolean }).cancelar, true)
})

test('a primeira pessoa do Whisper também é pedido', () => {
  /*
   * Aconteceu de verdade em 2026-08-12: dito "desligue o computador", o Whisper
   * transcreveu **"desligo o computador"**. Fora da lista, o pedido caiu em
   * conversa — e o modelo respondeu "isso é função do sistema, não minha" e
   * ainda inventou um status: "ativado e conectado à rede".
   *
   * Aceitar a primeira pessoa é barato porque **o primeiro turno só pergunta**:
   * nada desliga sem a confirmação do turno seguinte. O preço de um falso
   * positivo aqui é uma pergunta a mais, não uma máquina desligando.
   */
  for (const frase of [
    'desligo o computador',
    'desligo o pc',
    'pode desligar o computador',
    'desliga esse computador',
  ]) {
    assert.equal(resolver(frase).tipo, 'desligar', frase)
    // E continua sendo só o pedido: confirmar é outro turno.
    assert.equal((resolver(frase) as { confirmado: boolean }).confirmado, false)
  }
})

test('as formas de confirmar que o Whisper devolve', () => {
  /*
   * "Confirma!" foi o que o Jose disse. Fora da lista, caiu em conversa e o
   * modelo respondeu a data do dia — com a máquina esperando confirmação.
   *
   * Ampliar aqui é seguro por construção: a confirmação só significa algo
   * quando há um desligamento pendente, e quem checa isso é o caso de uso.
   */
  for (const frase of ['confirma', 'confirmar', 'confirmo', 'pode confirmar']) {
    const intencao = resolver(frase)
    assert.equal(intencao.tipo, 'desligar', frase)
    assert.equal((intencao as { confirmado: boolean }).confirmado, true, frase)
  }
})

test('verbo sozinho NÃO desliga a máquina', () => {
  // "desligue" sem alvo é ordem de apagar luz. Desligar o computador por causa
  // de um verbo solto seria o pior falso positivo que este agente poderia ter.
  for (const frase of [
    'desligue',
    'desligue a luz',
    'desliga a luz da sala',
    'desligue o ar condicionado',
  ]) {
    assert.notEqual(resolver(frase).tipo, 'desligar', frase)
  }
})

test('o casamento é exato, sem tolerância a erro de transcrição', () => {
  // Diferente dos aplicativos, onde errar por uma letra custava um pedido
  // perdido. Aqui acertar por uma letra a mais custaria a máquina desligando
  // sozinha — os dois erros não têm o mesmo preço.
  for (const frase of [
    'desligue o computadar',
    'desligue o computa',
    'religue o computador',
  ]) {
    assert.notEqual(resolver(frase).tipo, 'desligar', frase)
  }
})
