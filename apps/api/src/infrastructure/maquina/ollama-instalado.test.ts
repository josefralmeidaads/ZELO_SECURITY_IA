import assert from 'node:assert/strict'
import { test } from 'node:test'

import { lerModelos, OllamaInstalado } from './ollama-instalado.js'

test('lê os nomes dos modelos baixados; resposta estranha é nenhum', () => {
  assert.deepEqual(
    lerModelos({
      models: [
        { name: 'llama3.2:3b', size: 2 },
        { name: 'llama3.1:8b' },
        { modelo: 'sem nome' },
      ],
    }),
    ['llama3.2:3b', 'llama3.1:8b'],
  )
  assert.deepEqual(lerModelos({ models: 'não é lista' }), [])
  assert.deepEqual(lerModelos(null), [])
})

test('Ollama fora do ar: não responde, e não derruba quem perguntou', async () => {
  // Porta 9 (discard) em loopback: nada escuta ali.
  const situacao = await new OllamaInstalado('http://127.0.0.1:9/').conferir()
  assert.deepEqual(situacao, { responde: false, modelos: [] })
})
