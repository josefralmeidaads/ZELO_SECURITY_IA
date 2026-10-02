import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { ArquivoDePassagens } from './arquivo-de-passagens.js'

function pasta(): { arquivo: ArquivoDePassagens; fim: () => void } {
  const caminho = mkdtempSync(join(tmpdir(), 'passagens-'))
  return {
    arquivo: new ArquivoDePassagens(caminho, 2),
    fim: () => {
      rmSync(caminho, { recursive: true, force: true })
    },
  }
}

const FOTO = new Uint8Array([1, 2, 3])
const ROSTO_A = [1, 0, 0]
const ROSTO_B = [0, 1, 0]
const ROUPA = [0, 0, 1]

test('cada rosto revisto soma à passagem — nada sobrescreve a foto', () => {
  const { arquivo, fim } = pasta()
  try {
    const { id } = arquivo.abrir({ confianca: 0.9, quantidade: 1 })
    arquivo.fotografar(id, {
      original: FOTO,
      assinaturas: { rosto: ROSTO_A, qualidade: 0.6 },
      trilha: 3,
    })
    arquivo.guardarAmostra(id, {
      trilha: 3,
      assinaturas: { rosto: ROSTO_B, qualidade: 0.7 },
      miniatura: FOTO,
    })
    arquivo.guardarAmostra(id, {
      trilha: 3,
      assinaturas: { aparencia: ROUPA },
      corpo: FOTO,
    })
    // Repetida não entra.
    arquivo.guardarAmostra(id, { trilha: 3, assinaturas: { rosto: ROSTO_B } })

    const amostras = arquivo.amostrasDe(id)
    assert.equal(amostras.length, 3)
    assert.deepEqual(amostras[0]?.assinaturas.rosto, ROSTO_A)
    assert.deepEqual(amostras[1]?.assinaturas.rosto, ROSTO_B)
    // O `deepEqual` acima já garantiu que a segunda amostra existe.
    assert.deepEqual(amostras[1].miniatura, Buffer.from(FOTO))
    assert.deepEqual(amostras[2]?.assinaturas.aparencia, ROUPA)
  } finally {
    fim()
  }
})

test('com duas pessoas, só as amostras da trilha fotografada', () => {
  const { arquivo, fim } = pasta()
  try {
    const { id } = arquivo.abrir({ confianca: 0.9, quantidade: 2 })
    arquivo.fotografar(id, {
      original: FOTO,
      assinaturas: { rosto: ROSTO_A },
      trilha: 1,
    })
    arquivo.guardarAmostra(id, { trilha: 1, assinaturas: { rosto: ROSTO_B } })
    arquivo.guardarAmostra(id, { trilha: 2, assinaturas: { aparencia: ROUPA } })
    const amostras = arquivo.amostrasDe(id)
    assert.equal(amostras.length, 2)
    assert.equal(
      amostras.some((amostra) => amostra.assinaturas.aparencia !== undefined),
      false,
    )
  } finally {
    fim()
  }
})

test('a "Chamada": sem nome e sem rosto reconhecido; o teto não apaga pendente', () => {
  const { arquivo, fim } = pasta()
  try {
    const ids = [0, 1, 2, 3].map(() => {
      const { id } = arquivo.abrir({ confianca: 0.9, quantidade: 1 })
      arquivo.fotografar(id, { original: FOTO, assinaturas: {} })
      return id
    })
    const [nomeada, reconhecida, pela, pendente] = ids as [
      string,
      string,
      string,
      string,
    ]
    arquivo.marcar(nomeada, 'Maria')
    arquivo.anotarReconhecimento(reconhecida, {
      nome: 'José',
      semelhanca: 0.9,
      por: 'rosto',
    })
    arquivo.anotarReconhecimento(pela, {
      nome: 'José',
      semelhanca: 0.85,
      por: 'aparencia',
    })
    // Criadas no mesmo milissegundo, a ordem entre elas é do acaso do id.
    assert.deepEqual(
      arquivo
        .pendentes()
        .map((passagem) => passagem.id)
        .sort(),
      [pendente, pela].sort(),
    )

    // Mais duas resolvidas: o teto (2, neste teste) apaga as resolvidas mais
    // velhas, nunca as pendentes.
    for (let i = 0; i < 2; i++) {
      const { id } = arquivo.abrir({ confianca: 0.9, quantidade: 1 })
      arquivo.marcar(id, null)
    }
    arquivo.abrir({ confianca: 0.9, quantidade: 1 })
    assert.equal(arquivo.ler(nomeada), undefined)
    assert.notEqual(arquivo.ler(pendente), undefined)
    assert.notEqual(arquivo.ler(pela), undefined)
  } finally {
    fim()
  }
})
