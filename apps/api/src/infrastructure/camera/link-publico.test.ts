import assert from 'node:assert/strict'
import { test } from 'node:test'

import { LinkPublico } from './link-publico.js'

function guardado() {
  const mapa = new Map<string, string>()
  return {
    ler: (chave: string) => mapa.get(chave) ?? null,
    gravar: (chave: string, valor: string) => mapa.set(chave, valor),
  }
}

const AGORA = 1_800_000_000_000

function bilheteDe(url: string | undefined): string {
  return new URL(url ?? '').searchParams.get('t') ?? ''
}

test('o link abre a passagem para a qual foi assinado', () => {
  const link = new LinkPublico(guardado(), 'https://casa.ts.net:10000')
  const url = link.url('muod42ij-a1486acb', AGORA)

  assert.match(
    url ?? '',
    /^https:\/\/casa\.ts\.net:10000\/publico\/passagem\/muod42ij-a1486acb\?t=/,
  )
  assert.equal(link.valido('muod42ij-a1486acb', bilheteDe(url), AGORA), true)
})

test('não abre outra passagem, nem depois de vencer, nem adulterado', () => {
  const link = new LinkPublico(guardado(), 'https://casa.ts.net:10000')
  const bilhete = bilheteDe(link.url('aaaaaaaa-00000000', AGORA))

  assert.equal(link.valido('bbbbbbbb-00000000', bilhete, AGORA), false)
  assert.equal(
    link.valido('aaaaaaaa-00000000', bilhete, AGORA + 8 * 24 * 3600 * 1000),
    false,
  )
  assert.equal(link.valido('aaaaaaaa-00000000', `${bilhete}x`, AGORA), false)
  assert.equal(link.valido('aaaaaaaa-00000000', undefined, AGORA), false)
})

test('outro segredo, outra casa: o link de uma não abre na outra', () => {
  const casa = new LinkPublico(guardado(), 'https://a.ts.net')
  const vizinho = new LinkPublico(guardado(), 'https://a.ts.net')
  const bilhete = bilheteDe(casa.url('aaaaaaaa-00000000', AGORA))
  assert.equal(vizinho.valido('aaaaaaaa-00000000', bilhete, AGORA), false)
})

test('sem PUBLICO_URL não há link', () => {
  assert.equal(
    new LinkPublico(guardado(), undefined).url('x', AGORA),
    undefined,
  )
})
