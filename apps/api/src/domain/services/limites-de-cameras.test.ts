import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PerfilGravado } from '../value-objects/perfil-de-maquina.js'
import {
  indicarFluxos,
  limitesDeCameras,
  qualidadeDoPerfil,
} from './limites-de-cameras.js'

const ULTRA: PerfilGravado = {
  perfil: 'ultra',
  escolhidoEm: '2026-10-03T12:00:00.000Z',
  recomendado: 'ultra',
  componentes: {
    yolo: true,
    reconhecimento: true,
    escuta: true,
    conversa: true,
  },
  modeloDeConversa: 'llama3.1:8b',
  ondeOuve: 'gpu',
  cameras: 5,
  deteccoesTotais: null,
  threadsDoYolo: null,
  rastreador: 'botsort',
  video: 'auto',
  emulada: null,
  nucleosEmulados: null,
  semPlaca: false,
}

test('sem perfil gravado, nenhum teto — o Zelo de sempre', () => {
  assert.deepEqual(limitesDeCameras(null), {
    perfil: null,
    video: null,
    deteccao: null,
  })
})

test('com o YOLO na placa, o teto é só o da detecção', () => {
  assert.deepEqual(limitesDeCameras(ULTRA), {
    perfil: 'ultra',
    video: null,
    deteccao: 5,
  })
})

test('sem placa: vídeo até onde foi medido, detecção só com 3/s ou mais', () => {
  // i3 sem placa: 4 detecções por segundo somando as câmeras.
  const baixo: PerfilGravado = {
    ...ULTRA,
    perfil: 'baixo',
    cameras: 4,
    deteccoesTotais: 4,
    threadsDoYolo: 3,
    rastreador: 'bytetrack',
  }
  assert.deepEqual(limitesDeCameras(baixo), {
    perfil: 'baixo',
    video: 4,
    deteccao: 1,
  })
  // Com o teto medido gravado, vale ele e não a conta: o notebook com Iris
  // tem 12/s de teto (quatro câmeras pela conta) e detecta em duas.
  assert.equal(
    limitesDeCameras({
      ...baixo,
      perfil: 'essencial',
      cameras: 5,
      deteccoesTotais: 12,
      camerasComDeteccao: 2,
    }).deteccao,
    2,
  )
  // Perfil gravado antes do teto medido: a conta de sempre.
  assert.equal(
    limitesDeCameras({ ...baixo, cameras: 5, deteccoesTotais: 12 }).deteccao,
    4,
  )
  // Processador maior: 7/s dá para duas câmeras.
  assert.equal(
    limitesDeCameras({ ...baixo, cameras: 5, deteccoesTotais: 7 }).deteccao,
    2,
  )
})

test('a melhor imagem no alto e no ultra; a mais leve no baixo e no medio', () => {
  assert.equal(qualidadeDoPerfil('ultra'), 'principal')
  assert.equal(qualidadeDoPerfil('alto'), 'principal')
  assert.equal(qualidadeDoPerfil('medio'), 'secundario')
  assert.equal(qualidadeDoPerfil('baixo'), 'secundario')
  assert.equal(qualidadeDoPerfil(null), 'principal')
})

test('indica um vídeo por canal, só entre os que a ponte decodifica', () => {
  const xm = [
    { nome: 'principal', serve: true, largura: 2304, altura: 2592 },
    { nome: 'secundário', serve: true, largura: 640, altura: 720 },
  ]
  const indicado = (fluxos: typeof xm, perfil: 'ultra' | 'baixo'): string[] =>
    indicarFluxos(fluxos, perfil)
      .filter((fluxo) => fluxo.recomendado === true)
      .map((fluxo) => fluxo.nome)
  assert.deepEqual(indicado(xm, 'ultra'), ['principal'])
  assert.deepEqual(indicado(xm, 'baixo'), ['secundário'])

  // O DVR: o secundário é H264, que não serve — o principal em todo perfil.
  const dvr = [
    { canal: 1, nome: 'c1p', serve: true, largura: 1280, altura: 720 },
    { canal: 1, nome: 'c1s', serve: false },
    { canal: 2, nome: 'c2p', serve: true, largura: 1280, altura: 720 },
    { canal: 2, nome: 'c2s', serve: false },
  ]
  assert.deepEqual(
    indicarFluxos(dvr, 'baixo')
      .filter((fluxo) => fluxo.recomendado === true)
      .map((fluxo) => fluxo.nome),
    ['c1p', 'c2p'],
  )
})
