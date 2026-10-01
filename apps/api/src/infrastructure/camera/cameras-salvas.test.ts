import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CamerasSalvas } from './cameras-salvas.js'

function memoria(): {
  ler(c: string): string | null
  gravar(c: string, v: string): void
} {
  const dados = new Map<string, string>()
  return {
    ler: (chave) => dados.get(chave) ?? null,
    gravar: (chave, valor) => {
      dados.set(chave, valor)
    },
  }
}

test('sem nada salvo, a Entrada pela Yoosee é a ativa', () => {
  const cameras = new CamerasSalvas(memoria())
  assert.deepEqual(cameras.paraPainel(), [
    {
      id: 'entrada',
      nome: 'Entrada',
      tipo: 'yoosee',
      ativa: true,
      temSenha: false,
    },
  ])
  assert.deepEqual(cameras.fonte(), {
    camera: 'yoosee',
    nome: 'Entrada',
    id: 'entrada',
  })
})

test('a senha fica guardada, nunca vai ao painel, e edição vazia a mantém', () => {
  const cameras = new CamerasSalvas(memoria())
  const nova = cameras.salvar({
    nome: 'Garagem',
    tipo: 'rtsp',
    ip: '192.168.2.50',
    usuario: 'admin',
    senha: 'a@b',
  })
  cameras.salvar({
    id: nova.id,
    nome: 'Garagem',
    tipo: 'rtsp',
    ip: '192.168.2.51',
    senha: '',
  })

  const noPainel = cameras.paraPainel().find((camera) => camera.id === nova.id)
  assert.equal(noPainel?.temSenha, true)
  assert.equal(Object.hasOwn(noPainel, 'senha'), false)
  assert.deepEqual(cameras.fonte(cameras.ativar(nova.id)), {
    camera: 'rtsp',
    nome: 'Garagem',
    url: 'rtsp://admin:a%40b@192.168.2.51:554/onvif1',
    id: nova.id,
  })
})

test('a câmera ativa não pode ser removida', () => {
  const cameras = new CamerasSalvas(memoria())
  const nova = cameras.salvar({
    nome: 'Garagem',
    tipo: 'rtsp',
    ip: '192.168.2.50',
  })
  assert.equal(cameras.remover('entrada'), false)
  cameras.ativar(nova.id)
  assert.equal(cameras.remover('entrada'), true)
  assert.deepEqual(
    cameras.listar().map((camera) => camera.id),
    [nova.id],
  )
})
