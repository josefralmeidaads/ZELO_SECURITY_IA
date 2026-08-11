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
