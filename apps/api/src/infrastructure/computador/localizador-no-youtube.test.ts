import assert from 'node:assert/strict'
import { test } from 'node:test'

import { primeiroVideoId } from './localizador-no-youtube.js'

/**
 * A extração do id, sem rede.
 *
 * O que quebra nesta funcionalidade é o formato do HTML do YouTube, e é
 * exatamente isso que precisa estar coberto. O teste com rede provaria só que
 * a internet funciona hoje.
 */

test('acha o id dentro do videoRenderer', () => {
  const html = `lixo{"videoRenderer":{"videoId":"4_rv9Jmgc78","thumbnail":{}}}mais lixo`

  assert.equal(primeiroVideoId(html), '4_rv9Jmgc78')
})

test('pula o que vem antes dos resultados de verdade', () => {
  // Anúncio e carrossel de shorts aparecem primeiro no HTML e carregam
  // `videoId` também. Pegar o primeiro que aparece tocaria o anúncio.
  const html =
    `{"promotedVideoRenderer":{"videoId":"AAAAAAAAAAA"}}` +
    `{"reelItemRenderer":{"videoId":"BBBBBBBBBBB"}}` +
    `{"videoRenderer":{"videoId":"4_rv9Jmgc78"}}`

  assert.equal(primeiroVideoId(html), '4_rv9Jmgc78')
})

test('sem videoRenderer, aceita o primeiro videoId que houver', () => {
  // Recuo para quando o YouTube renomear o container: melhor um vídeo
  // plausível que voltar para a busca.
  assert.equal(
    primeiroVideoId(`{"algoNovo":{"videoId":"CCCCCCCCCCC"}}`),
    'CCCCCCCCCCC',
  )
})

test('HTML sem vídeo nenhum devolve undefined, e não uma string vazia', () => {
  // `undefined` é o que aciona o recuo honesto: abrir a busca e dizer que não
  // escolheu. Uma string vazia viraria uma URL de vídeo inválida.
  assert.equal(primeiroVideoId('<html>nada aqui</html>'), undefined)
  assert.equal(primeiroVideoId(''), undefined)
})

test('id fora do formato é descartado', () => {
  // Onze caracteres do alfabeto fechado, ou nada. É o que impede outra URL de
  // caber dentro do identificador.
  assert.equal(primeiroVideoId(`{"videoId":"curto"}`), undefined)
  assert.equal(primeiroVideoId(`{"videoId":"com/barra/12"}`), undefined)
})
