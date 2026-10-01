import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { RostosConhecidos } from './rostos-conhecidos.js'

function guardado(inicial?: string) {
  const valores = new Map<string, string>()
  if (inicial !== undefined) valores.set('camera.rostos', inicial)
  return {
    ler: (chave: string) => valores.get(chave) ?? null,
    gravar: (chave: string, valor: string) => {
      valores.set(chave, valor)
    },
  }
}

const UM = [1, 0, 0]
const OUTRO = [0, 1, 0]
const JPEG = new Uint8Array([0xff, 0xd8, 0xff])

test('o formato antigo vira amostras de passagem, sem as repetidas', () => {
  // Os 14 rostos do Bruno em 2026-10-01 eram 7: a mesma assinatura várias vezes.
  const antigo = JSON.stringify([
    { nome: 'Bruno', assinaturas: [UM, UM, UM, OUTRO], aparencias: [] },
  ])
  const [bruno] = new RostosConhecidos(guardado(antigo)).listar()
  assert.equal(bruno?.rostos.length, 2)
  assert.equal(bruno.rostos[0]?.origem, 'passagem')
  assert.equal(bruno.rostos[0].qualidade, null)
  // O id sai do vetor: estável entre leituras, para a tela poder apagar.
  const denovo = new RostosConhecidos(guardado(antigo)).listar()[0]
  assert.equal(denovo?.rostos[0]?.id, bruno.rostos[0].id)
})

test('guarda a foto da amostra, ignora a repetida e apaga uma só', () => {
  const pasta = mkdtempSync(join(tmpdir(), 'biometria-'))
  const rostos = new RostosConhecidos(guardado(), pasta)

  rostos.lembrar(
    'José',
    { rosto: UM, qualidade: 0.9, origem: 'camera', miniatura: JPEG },
    1000,
  )
  rostos.lembrar('josé', { rosto: UM, origem: 'aprendida' }, 2000)
  rostos.lembrar('José', { rosto: OUTRO, origem: 'navegador' }, 3000)

  const [jose] = rostos.listar()
  assert.equal(jose?.nome, 'José')
  assert.deepEqual(
    jose.rostos.map((amostra) => amostra.origem),
    ['camera', 'navegador'],
  )
  const primeira = jose.rostos[0]?.id ?? ''
  assert.ok(rostos.temFoto(primeira))

  rostos.esquecerAmostra(primeira)
  assert.equal(rostos.listar()[0]?.rostos.length, 1)
  assert.equal(existsSync(join(pasta, `${primeira}.jpg`)), false)
})
