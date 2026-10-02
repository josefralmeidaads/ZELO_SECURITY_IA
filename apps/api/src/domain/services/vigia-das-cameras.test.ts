import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  FORA_DO_AR_ANTES_DE_AVISAR_MS as PRAZO,
  VigiaDasCameras,
  avisoDeQueda,
  avisoDeVolta,
  type ConexaoDaCamera,
} from './vigia-das-cameras.js'

const quintal = (noAr: boolean, esperada = true): ConexaoDaCamera => ({
  id: 'q',
  nome: 'Quintal',
  esperada,
  noAr,
})
const entrada = (noAr: boolean): ConexaoDaCamera => ({
  id: 'e',
  nome: 'Entrada',
  esperada: true,
  noAr,
})

test('avisa uma vez depois do prazo, e de novo quando volta', () => {
  const vigia = new VigiaDasCameras()
  assert.deepEqual(vigia.observar([quintal(false)], 0).cairam, [])
  assert.deepEqual(vigia.observar([quintal(false)], PRAZO - 1).cairam, [])
  assert.deepEqual(vigia.observar([quintal(false)], PRAZO).cairam, ['Quintal'])
  assert.deepEqual(vigia.observar([quintal(false)], PRAZO * 5).cairam, [])
  assert.deepEqual(vigia.observar([quintal(true)], PRAZO * 6), {
    cairam: [],
    voltaram: ['Quintal'],
  })
})

test('a piscada que volta antes do prazo não vira aviso', () => {
  const vigia = new VigiaDasCameras()
  vigia.observar([quintal(false)], 0)
  vigia.observar([quintal(true)], 10_000)
  vigia.observar([quintal(false)], 20_000)
  assert.deepEqual(vigia.observar([quintal(false)], 20_000 + PRAZO - 1), {
    cairam: [],
    voltaram: [],
  })
})

test('câmera que ninguém assiste está parada, não caída', () => {
  const vigia = new VigiaDasCameras()
  vigia.observar([quintal(false, false)], 0)
  assert.deepEqual(
    vigia.observar([quintal(false, false)], PRAZO * 2).cairam,
    [],
  )
})

test('duas que caem juntas saem no mesmo aviso', () => {
  const vigia = new VigiaDasCameras()
  vigia.observar([entrada(false), quintal(false)], 0)
  assert.deepEqual(
    vigia.observar([entrada(false), quintal(false)], PRAZO).cairam,
    ['Entrada', 'Quintal'],
  )
  assert.deepEqual([...vigia.foraDoAr].sort(), ['e', 'q'])
})

test('o aviso diz o nome de cada câmera', () => {
  assert.equal(avisoDeQueda(['Quintal']).titulo, 'Câmera Quintal fora do ar')
  assert.match(avisoDeQueda(['Quintal']).fala, /câmera do quintal está fora/)
  assert.match(
    avisoDeQueda(['Entrada', 'Quintal']).texto,
    /^As câmeras Entrada e Quintal estão fora do ar/,
  )
  assert.equal(
    avisoDeVolta(['Entrada']).texto,
    'A câmera Entrada voltou ao ar.',
  )
})
