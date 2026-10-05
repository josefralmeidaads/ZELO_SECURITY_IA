import assert from 'node:assert/strict'
import { test } from 'node:test'

import { lerNumeros, MAXIMO_DE_NUMEROS } from './aviso-por-whatsapp.js'

function guardado(valores: Record<string, string>): {
  ler(chave: string): string | null
} {
  return { ler: (chave) => valores[chave] ?? null }
}

test('sem lista, vale o número único de antes — ninguém perde o que tinha', () => {
  assert.deepEqual(
    lerNumeros(guardado({ 'whatsapp.numero': '+5532911112222' })),
    ['+5532911112222'],
  )
})

test('sem nada guardado, o número padrão', () => {
  assert.equal(lerNumeros(guardado({})).length, 1)
})

test('a lista manda, sem repetidos e com teto', () => {
  const muitos = Array.from(
    { length: 8 },
    (_, i) => `+55329000000${String(i)}0`,
  )
  assert.deepEqual(
    lerNumeros(
      guardado({
        'whatsapp.numeros': JSON.stringify([
          '+5532911112222',
          '+5532911112222',
          '+5532933334444',
        ]),
        'whatsapp.numero': '+5532955556666',
      }),
    ),
    ['+5532911112222', '+5532933334444'],
  )
  assert.equal(
    lerNumeros(guardado({ 'whatsapp.numeros': JSON.stringify(muitos) })).length,
    MAXIMO_DE_NUMEROS,
  )
})

test('lista vazia é escolha: ninguém recebe', () => {
  assert.deepEqual(lerNumeros(guardado({ 'whatsapp.numeros': '[]' })), [])
})

test('lista quebrada cai no número antigo', () => {
  assert.deepEqual(
    lerNumeros(
      guardado({
        'whatsapp.numeros': '{quebrado',
        'whatsapp.numero': '+5532911112222',
      }),
    ),
    ['+5532911112222'],
  )
})
