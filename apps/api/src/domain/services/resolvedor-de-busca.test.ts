import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  enderecoDe,
  GOOGLE,
  SERVICOS_CONHECIDOS,
  YOUTUBE,
} from '../ports/navegador.js'
import { Enunciado } from '../value-objects/enunciado.js'
import type { Intencao } from '../value-objects/intencao.js'
import { ResolvedorDeIntencao } from './resolvedor-de-intencao.js'

/**
 * "Toque no YouTube a música Grande é o Senhor" — D31, passo 1.
 *
 * O que este arquivo protege é a fronteira: o usuário fala termo, nunca URL.
 * O endereço é montado pelo domínio, com o termo codificado.
 */

function resolver(texto: string): Intencao {
  return new ResolvedorDeIntencao(0.4).resolver(
    Enunciado.de(texto),
    [],
    [],
    [],
    SERVICOS_CONHECIDOS,
  )
}

function busca(texto: string): { servico: string; termo: string } {
  const intencao = resolver(texto)
  assert.equal(intencao.tipo, 'buscar_na_web')
  return { servico: intencao.servico.nome, termo: intencao.termo }
}

test('acha o serviço e o termo', () => {
  const { servico, termo } = busca(
    'procure no youtube grande é o senhor ademar de campos',
  )

  assert.equal(servico, 'YouTube')
  assert.equal(termo, 'grande é o senhor ademar de campos')
})

test('"toque" também pede busca — é assim que se pede música', () => {
  const { servico, termo } = busca('toque no youtube grande é o senhor')

  assert.equal(servico, 'YouTube')
  assert.equal(termo, 'grande é o senhor')
})

test('poda as palavras de ligação do começo do termo', () => {
  // "a música" dentro da busca piora o resultado sem ajudar ninguém.
  const { termo } = busca('toque no youtube a música grande é o senhor')

  assert.equal(termo, 'grande é o senhor')
})

test('sem termo, abre a página inicial', () => {
  const { servico, termo } = busca('abra o youtube')

  assert.equal(servico, 'YouTube')
  assert.equal(termo, '')
})

test('o nome sozinho não abre nada', () => {
  // "o YouTube está lento hoje" é conversa. Abrir uma aba no meio dela seria
  // o agente agindo por conta própria.
  assert.equal(resolver('o youtube está lento hoje').tipo, 'conversa')
  assert.equal(resolver('gosto de vídeo no youtube').tipo, 'conversa')
})

test('sem serviço conhecido, não vira busca', () => {
  // A lista fechada é a garantia de D31: não existe "abra este site".
  const intencao = new ResolvedorDeIntencao(0.4).resolver(
    Enunciado.de('procure no youtube alguma coisa'),
    [],
    [],
    [],
    [],
  )

  assert.notEqual(intencao.tipo, 'buscar_na_web')
})

test('o termo é codificado, e não pode virar outra parte da URL', () => {
  // A razão de `enderecoDe` viver no domínio: a promessa não pode depender de
  // cada adapter lembrar de codificar.
  const endereco = enderecoDe(YOUTUBE, 'grande é o senhor & mais')

  assert.ok(
    endereco.startsWith('https://www.youtube.com/results?search_query='),
  )
  assert.ok(!endereco.includes(' '))
  // O `&` do termo não abre um parâmetro novo.
  assert.equal(endereco.split('&').length, 1)
})

test('termo vazio devolve a página inicial, não uma busca vazia', () => {
  assert.equal(enderecoDe(GOOGLE, '   '), GOOGLE.inicioEm)
})
