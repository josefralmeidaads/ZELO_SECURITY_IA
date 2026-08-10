import assert from 'node:assert/strict'
import { test } from 'node:test'

import { horaPorExtenso } from './hora-por-extenso.js'

const FUSO = 'America/Sao_Paulo'

/** São Paulo é UTC-3 em agosto (sem horário de verão desde 2019). */
function emSaoPaulo(hora: number, minuto: number): Date {
  return new Date(Date.UTC(2026, 7, 10, hora + 3, minuto))
}

function dizer(hora: number, minuto: number): string {
  return horaPorExtenso(emSaoPaulo(hora, minuto), FUSO)
}

test('não fala o zero à esquerda do minuto', () => {
  assert.equal(dizer(15, 9), 'quinze horas e nove minutos')
})

test('dez minutos, não "um zero"', () => {
  assert.equal(dizer(15, 10), 'quinze horas e dez minutos')
})

test('meia-noite tem nome — ninguém diz "zero horas"', () => {
  assert.equal(dizer(0, 0), 'meia-noite')
  assert.equal(dizer(0, 30), 'meia-noite e trinta minutos')
})

test('meio-dia também', () => {
  assert.equal(dizer(12, 0), 'meio-dia')
  assert.equal(dizer(12, 1), 'meio-dia e um minuto')
})

test('hora é feminino, minuto é masculino', () => {
  assert.equal(dizer(1, 1), 'uma hora e um minuto')
  assert.equal(dizer(2, 2), 'duas horas e dois minutos')
})

test('minuto zero vira "em ponto", não "e zero minutos"', () => {
  assert.equal(dizer(15, 0), 'quinze horas em ponto')
  // Mas "meia-noite em ponto" seria redundante.
  assert.equal(dizer(0, 0), 'meia-noite')
})

test('minutos compostos', () => {
  assert.equal(dizer(9, 21), 'nove horas e vinte e um minutos')
  assert.equal(dizer(23, 59), 'vinte e três horas e cinquenta e nove minutos')
  assert.equal(dizer(7, 40), 'sete horas e quarenta minutos')
})

test('usa o fuso da casa, não o do servidor', () => {
  // 13:45 UTC é 10:45 em São Paulo.
  const meioDiaUtc = new Date('2026-08-10T13:45:00.000Z')
  assert.equal(
    horaPorExtenso(meioDiaUtc, FUSO),
    'dez horas e quarenta e cinco minutos',
  )
})
