import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Dispositivo } from '../entities/dispositivo.js'
import { Enunciado } from '../value-objects/enunciado.js'
import type { Intencao } from '../value-objects/intencao.js'
import { ResolvedorDeIntencao } from './resolvedor-de-intencao.js'

/**
 * Como o agente entende que está sendo **ensinado**, e não comandado.
 *
 * A frase ensinada carrega um comando dentro. É todo o problema: sem o verbo
 * de ensinar na frente, "quando eu disser cinema, apague a luz da sala" tem
 * um verbo de ação que o resolvedor encontra — e a luz apaga na hora, em vez
 * de a rotina nascer.
 */

const CASA = [
  Dispositivo.de({
    id: 'luz-sala',
    nome: 'luz da sala',
    comodo: 'sala',
    tipo: 'luz',
  }),
]

function resolver(texto: string): Intencao {
  return new ResolvedorDeIntencao(0.4).resolver(Enunciado.de(texto), CASA)
}

/** O gatilho e o efeito, para o teste ler sem repetir asserção de tipo. */
function ensino(texto: string): { gatilho: string; efeito: string } {
  const intencao = resolver(texto)
  assert.equal(intencao.tipo, 'ensinar_rotina')
  return { gatilho: intencao.gatilho, efeito: intencao.efeito.texto }
}

test('separa o gatilho do efeito pela vírgula', () => {
  const { gatilho, efeito } = ensino(
    'ensine que quando eu disser cinema, apague a luz da sala',
  )

  assert.equal(gatilho, 'cinema')
  assert.equal(efeito, 'apague a luz da sala')
})

test('separa sem vírgula, pelo primeiro verbo de ordem', () => {
  // O Whisper pontua quando quer, e a frase chega inteira com frequência.
  const { gatilho, efeito } = ensino(
    'ensine que quando eu disser cinema apague a luz da sala',
  )

  assert.equal(gatilho, 'cinema')
  assert.equal(efeito, 'apague a luz da sala')
})

test('o gatilho pode ter várias palavras', () => {
  const { gatilho, efeito } = ensino(
    'ensine que quando eu disser hora do filme apague a luz da sala',
  )

  assert.equal(gatilho, 'hora do filme')
  assert.equal(efeito, 'apague a luz da sala')
})

test('as aspas do Whisper não entram na frase guardada', () => {
  // O painel mostra o texto cru, e uma rotina chamada `"cinema"` parece defeito.
  const { gatilho } = ensino(
    'ensine que quando eu disser "cinema", apague a luz da sala',
  )

  assert.equal(gatilho, 'cinema')
})

test('"responda" faz a rotina falar em vez de agir', () => {
  const intencao = resolver(
    'ensine que quando eu disser bom dia, responda que hoje vai chover',
  )

  assert.equal(intencao.tipo, 'ensinar_rotina')
  assert.equal(intencao.efeito.tipo, 'resposta')
  // O "que" é conectivo, não conteúdo.
  assert.equal(intencao.efeito.texto, 'hoje vai chover')
})

test('sem o verbo de ensinar, a mesma frase é uma ordem', () => {
  // A prova de que o marcador não é cerimônia: esta frase, sem "ensine",
  // apaga a luz agora. É o motivo de o ensino exigir declaração explícita.
  const intencao = resolver('quando eu disser cinema, apague a luz da sala')

  assert.notEqual(intencao.tipo, 'ensinar_rotina')
  assert.equal(intencao.tipo, 'comando')
})

test('ensino começado e não terminado vira erro falado, nunca conversa', () => {
  // O verbo já declarou a intenção. Cair no LLM faria o modelo dizer
  // "aprendi, senhor" sem nada ter sido guardado.
  for (const frase of [
    'ensine uma coisa nova',
    'ensine que quando eu disser',
  ]) {
    const intencao = resolver(frase)
    assert.equal(intencao.tipo, 'resposta_de_erro', frase)
    assert.equal(
      (intencao as { codigo: string }).codigo,
      'ensino_incompleto',
      frase,
    )
  }
})

test('falar sobre ensinar sem os dois marcadores continua sendo conversa', () => {
  // O outro lado do risco: um resolvedor ansioso interpretaria qualquer
  // menção a aprender como ordem de guardar.
  for (const frase of [
    'o que você aprendeu hoje',
    'quando eu disser bom dia você entende',
  ]) {
    assert.equal(resolver(frase).tipo, 'conversa', frase)
  }
})
