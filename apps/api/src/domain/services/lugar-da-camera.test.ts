import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  casaNome,
  daCamera,
  fraseDaInvasao,
  fraseDaPorta,
  fraseDeIdentificado,
  fraseDeIdentificadoDepois,
  fraseDoNomeDepois,
  aCamera,
  naCamera,
  resumoDoReparo,
} from './lugar-da-camera.js'

test('o artigo sai do nome da câmera', () => {
  assert.equal(daCamera('Entrada'), 'da entrada')
  assert.equal(daCamera('Quintal'), 'do quintal')
  assert.equal(daCamera('Garagem'), 'da garagem')
  assert.equal(daCamera('Portão'), 'do portão')
})

test('a campainha diz "está na entrada" da câmera', () => {
  assert.equal(
    fraseDaPorta('pessoa identificada', 'Quintal'),
    'pessoa identificada está na entrada do quintal',
  )
  // Na câmera que já se chama Entrada, sem "na entrada da entrada".
  assert.equal(fraseDaPorta('José', 'Entrada'), 'José está na entrada')
})

test('o nome dito casa com o salvo sem acento, caixa ou "câmera"', () => {
  assert.equal(casaNome('quintal', 'Quintal'), true)
  assert.equal(casaNome('entrada', 'Câmera Entrada'), true)
  assert.equal(casaNome('garagem', 'Quintal'), false)
  assert.equal(casaNome('', 'Quintal'), false)
})

test('o resumo do reparo diz como cada câmera ficou', () => {
  assert.equal(
    resumoDoReparo([
      { nome: 'Entrada', fase: 'ao_vivo' },
      { nome: 'Quintal', fase: 'ao_vivo' },
    ]),
    'Pronto, senhor. As câmeras Entrada e Quintal estão ao vivo de novo.',
  )
  assert.equal(
    resumoDoReparo([
      { nome: 'Entrada', fase: 'ao_vivo' },
      { nome: 'Quintal', fase: 'erro', mensagem: 'a câmera não respondeu' },
    ]),
    'Senhor, reiniciei as câmeras. Entrada ao vivo e Quintal não abriu: a câmera não respondeu.',
  )
  assert.match(
    resumoDoReparo([{ nome: 'Entrada', fase: 'sem_resposta' }]),
    /a ponte das câmeras não respondeu/,
  )
})

test('a invasão diz quem está invadindo e onde', () => {
  assert.equal(naCamera('Quintal'), 'no quintal')
  assert.equal(aCamera('Entrada'), 'a entrada')
  assert.equal(
    fraseDaInvasao(undefined, 'Quintal'),
    'Senhor, pessoa identificada está invadindo o quintal.',
  )
  assert.equal(
    fraseDaInvasao('José francisco', 'Entrada'),
    'Senhor, José francisco está invadindo a entrada.',
  )
})

test('o nome que chega depois da campainha corrige o "pessoa identificada"', () => {
  assert.equal(
    fraseDoNomeDepois('José francisco', 'Quintal'),
    'Senhor, era José francisco na entrada do quintal.',
  )
})

test('identificado ou identificada: só pelo gênero que o dono deu', () => {
  assert.equal(
    fraseDeIdentificado('José', 'Quintal', { genero: 'masculino' }),
    'Senhor, pessoa José identificado na câmera do quintal.',
  )
  assert.equal(
    fraseDeIdentificado('Maria', 'Quintal', { genero: 'feminino' }),
    'Senhor, pessoa Maria identificada na câmera do quintal.',
  )
  // Sem gênero, concorda com "pessoa" — nunca se adivinha pelo nome.
  assert.equal(
    fraseDeIdentificado('José', 'Quintal'),
    'Senhor, pessoa José identificada na câmera do quintal.',
  )
  assert.equal(
    fraseDeIdentificadoDepois('José francisco', 'Quintal', {
      genero: 'masculino',
    }),
    'Senhor, José francisco, que ainda está na câmera do quintal, foi identificado.',
  )
  assert.equal(
    fraseDeIdentificadoDepois('José francisco', 'Quintal'),
    'Senhor, a pessoa que ainda está na câmera do quintal foi identificada como José francisco.',
  )
})
