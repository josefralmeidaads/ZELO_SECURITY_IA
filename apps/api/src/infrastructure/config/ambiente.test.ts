import assert from 'node:assert/strict'
import { test } from 'node:test'

import { carregarAmbiente, ConfiguracaoInsegura } from './ambiente.js'

const TOKEN = 'a'.repeat(32)

test('por padrão faz bind local e não é considerado exposto', () => {
  const ambiente = carregarAmbiente({})
  assert.equal(ambiente.API_HOST, '127.0.0.1')
  assert.equal(ambiente.exposto, false)
})

test('aborta quando expõe na rede sem token', () => {
  assert.throws(
    () => carregarAmbiente({ API_HOST: '0.0.0.0' }),
    ConfiguracaoInsegura,
  )
})

test('aceita exposição na rede quando há token', () => {
  const ambiente = carregarAmbiente({ API_HOST: '0.0.0.0', API_TOKEN: TOKEN })
  assert.equal(ambiente.exposto, true)
})

test('token curto demais é recusado', () => {
  assert.throws(() =>
    carregarAmbiente({ API_HOST: '0.0.0.0', API_TOKEN: 'curto' }),
  )
})

test('localhost e ::1 contam como locais', () => {
  for (const host of ['localhost', '::1']) {
    assert.equal(carregarAmbiente({ API_HOST: host }).exposto, false)
  }
})

test('D1: a nuvem nasce desligada', () => {
  assert.equal(carregarAmbiente({}).LLM_NUVEM_HABILITADO, false)
})

test('D1: ligar a nuvem antes do portão de autorização aborta o boot', () => {
  assert.throws(
    () => carregarAmbiente({ LLM_NUVEM_HABILITADO: 'true' }),
    ConfiguracaoInsegura,
  )
})

test('o LLM local tem padrão e não exige configuração', () => {
  const ambiente = carregarAmbiente({})
  assert.equal(ambiente.OLLAMA_URL, 'http://127.0.0.1:11434')
  assert.equal(ambiente.OLLAMA_MODELO, 'llama3.1:8b')
})

test('o painel é liberado em localhost e em 127.0.0.1', () => {
  // São origens diferentes para o navegador. Liberar só uma faz o painel
  // funcionar ou falhar conforme o que a pessoa digitou na barra de endereço.
  const { origensDoPainel } = carregarAmbiente({})
  assert.ok(origensDoPainel.has('http://127.0.0.1:5173'))
  assert.ok(origensDoPainel.has('http://localhost:5173'))
})

test('origens do painel aceitam lista separada por vírgula', () => {
  const { origensDoPainel } = carregarAmbiente({
    PAINEL_ORIGEM: 'http://a.local:1 , http://b.local:2',
  })
  assert.deepEqual(
    [...origensDoPainel],
    ['http://a.local:1', 'http://b.local:2'],
  )
})

test('a janela de contexto é explícita e tem piso', () => {
  assert.equal(carregarAmbiente({ SESSAO_JANELA: '6' }).SESSAO_JANELA, 6)
  assert.throws(() => carregarAmbiente({ SESSAO_JANELA: '1' }))
})
