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

test('várias pessoas na foto: cada uma ganha o próprio nome e as próprias amostras', () => {
  const { arquivo, fim } = pasta()
  try {
    const { id } = arquivo.abrir({ confianca: 0.9, quantidade: 2 })
    arquivo.fotografar(id, {
      original: FOTO,
      assinaturas: { rosto: ROSTO_A },
      trilha: 1,
      caixas: [
        { trilha: 1, x: 0.4, y: 0.2, w: 0.1, h: 0.3 },
        { trilha: 2, x: 0.1, y: 0.3, w: 0.1, h: 0.3 },
      ],
    })
    arquivo.guardarAmostra(id, { trilha: 2, assinaturas: { rosto: ROSTO_B } })
    arquivo.guardarAmostra(id, { trilha: 2, assinaturas: { aparencia: ROUPA } })

    const pessoas = arquivo.pessoasDe(id)
    assert.deepEqual(
      pessoas.map((pessoa) => [pessoa.chave, pessoa.daFoto]),
      // Da esquerda para a direita na foto.
      [
        ['p2', false],
        ['p1', true],
      ],
    )
    // Só as amostras da segunda pessoa — nada da primeira.
    const daSegunda = arquivo.amostrasDe(id, 'p2')
    assert.equal(daSegunda.length, 2)
    assert.equal(
      daSegunda.some((amostra) => amostra.assinaturas.rosto === ROSTO_A),
      false,
    )

    // Nomear a segunda não dá nome à passagem nem à primeira, e ela continua
    // na Chamada: falta a primeira.
    arquivo.marcar(id, 'Bruno', 'p2')
    assert.equal(arquivo.ler(id)?.nome, undefined)
    assert.equal(arquivo.pessoasDe(id)[0]?.nome, 'Bruno')
    assert.equal(arquivo.pendentes().length, 1)

    // A da foto: a passagem ganha o nome também, e sai da Chamada.
    arquivo.marcar(id, 'José', 'p1')
    assert.equal(arquivo.ler(id)?.nome, 'José')
    assert.equal(arquivo.pendentes().length, 0)
  } finally {
    fim()
  }
})

test('a foto pequena de uma amostra é servida; caminho inventado, não', () => {
  const { arquivo, fim } = pasta()
  try {
    const { id } = arquivo.abrir({ confianca: 0.9, quantidade: 1 })
    arquivo.guardarAmostra(id, {
      trilha: 3,
      assinaturas: { rosto: ROSTO_B },
      miniatura: FOTO,
    })
    assert.deepEqual(
      [...(arquivo.foto(id, 'amostra-1-rosto') ?? [])],
      [1, 2, 3],
    )
    assert.equal(arquivo.foto(id, '../../.env'), undefined)
    assert.equal(arquivo.foto(id, 'amostra-1-rosto/../x'), undefined)
  } finally {
    fim()
  }
})

test('os carros da rua não apagam as passagens de gente: cada um no seu teto', () => {
  const { arquivo, fim } = pasta()
  try {
    // Teto de 2 por gente (e 6 por veículo); a pessoa já tem nome.
    const pessoa = arquivo.abrir({ confianca: 0.9, quantidade: 1 })
    arquivo.fotografar(pessoa.id, { original: FOTO, assinaturas: {} })
    arquivo.marcar(pessoa.id, 'José')
    for (let vez = 0; vez < 10; vez += 1) {
      const { id } = arquivo.abrirVeiculo({
        tipo: 'carro',
        confianca: 0.9,
        camera: 'Rua',
      })
      arquivo.fotografarVeiculo(id, {
        original: FOTO,
        ampliadaEPlaca: false,
        placaCerta: false,
        leituras: 0,
        tipo: 'carro',
      })
    }
    assert.equal(arquivo.ler(pessoa.id)?.nome, 'José')
    assert.equal(arquivo.recentes('veiculo').length <= 7, true)
    assert.deepEqual(
      arquivo.recentes('pessoa').map((passagem) => passagem.id),
      [pessoa.id],
    )
  } finally {
    fim()
  }
})
