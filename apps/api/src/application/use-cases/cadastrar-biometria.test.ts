import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { NovaAmostra } from '../../domain/ports/canal-de-aviso.js'
import { CadastrarBiometria } from './cadastrar-biometria.js'

function montar() {
  const lembrados: [string, NovaAmostra][] = []
  const estados: string[] = []
  const cadastro = new CadastrarBiometria({
    rostos: {
      listar: () => [],
      lembrar: (nome, amostra) => lembrados.push([nome, amostra]),
      esquecer: () => undefined,
      esquecerAmostra: () => undefined,
    },
    relogio: { agora: () => new Date('2026-10-01T18:00:00Z') },
    aoMudar: (retrato) => estados.push(retrato.estado),
  })
  return { cadastro, lembrados, estados }
}

const ROSTO = [1, 0, 0]
const ROUPA = [0, 1, 0]

test('pela câmera: junta, o dono descarta a errada, e só o resto entra', () => {
  const { cadastro, lembrados } = montar()

  assert.equal(cadastro.comecar('Bruno Toledo', 'camera'), undefined)
  cadastro.receber({ tipo: 'rosto', vetor: ROSTO, qualidade: 0.8 })
  cadastro.receber({ tipo: 'rosto', vetor: [0, 0, 1], qualidade: 0.6 })
  cadastro.receber({ tipo: 'roupa', vetor: ROUPA })
  cadastro.terminouAColeta()
  assert.equal(cadastro.retrato().estado, 'pronto')

  // A segunda era outra pessoa passando atrás: fora.
  cadastro.descartar(1)
  assert.match(cadastro.salvar(), /1 rostos e 1 roupas/)

  assert.deepEqual(
    lembrados.map(([nome, amostra]) => [nome, amostra.origem, amostra.rosto]),
    [
      ['Bruno Toledo', 'camera', ROSTO],
      ['Bruno Toledo', 'camera', undefined],
    ],
  )
  assert.deepEqual(lembrados[1]?.[1].aparencia, ROUPA)
  assert.equal(cadastro.retrato().estado, 'parado')
})

test('pelo navegador: a foto recusada diz por quê, e nome ruim não começa', () => {
  const { cadastro, lembrados } = montar()

  assert.match(cadastro.comecar('kkkk 😂', 'navegador') ?? '', /nome/)
  assert.equal(cadastro.retrato().estado, 'parado')

  cadastro.comecar('José', 'navegador')
  cadastro.recusar('nenhum rosto de frente na foto')
  assert.match(cadastro.retrato().mensagem ?? '', /nenhum rosto/)
  cadastro.receber({ tipo: 'rosto', vetor: ROSTO, qualidade: 0.9 })
  assert.match(cadastro.salvar(), /José salva: 1 rostos/)
  assert.equal(lembrados[0]?.[1].origem, 'navegador')
})

test('sem cadastro aberto, amostra que chega é ignorada', () => {
  const { cadastro, lembrados } = montar()
  cadastro.receber({ tipo: 'rosto', vetor: ROSTO })
  assert.match(cadastro.salvar(), /Não há amostras/)
  assert.deepEqual(lembrados, [])
})
