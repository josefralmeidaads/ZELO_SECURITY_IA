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
    // Sem desenho, a Entrada fica com a zona da porta do `.env` (ausente).
    zonaDeInvasao: '',
    zonaDeIgnorar: '',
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
    // Fora da Entrada, sem desenho é sem zona — explícito, para a ponte não
    // usar a do `.env`.
    zonaDaPorta: '',
    zonaDeInvasao: '',
    zonaDeIgnorar: '',
  })
})

test('o transporte escolhido vai à ponte; sem escolha, ela decide', () => {
  const cameras = new CamerasSalvas(memoria())
  const loja = cameras.salvar({
    nome: 'Loja',
    tipo: 'rtsp',
    ip: '10.0.0.30',
    caminho: '/cam/realmonitor?channel=1&subtype=0',
    transporte: 'tcp',
  })
  const garagem = cameras.salvar({
    nome: 'Garagem',
    tipo: 'rtsp',
    ip: '192.168.2.50',
  })
  assert.equal(
    (cameras.fonte(loja) as { transporte?: string }).transporte,
    'tcp',
  )
  assert.equal(Object.hasOwn(cameras.fonte(garagem), 'transporte'), false)
})

test('zona apagada vai vazia à ponte; desligada também, mas o desenho fica salvo', () => {
  const cameras = new CamerasSalvas(memoria())
  const quintal = cameras.salvar({
    nome: 'Quintal',
    tipo: 'yoosee',
    dispositivo: '5500253166',
    zonaDaPorta: '0.1,0.1;0.2,0.1;0.2,0.2',
    zonaDeInvasao: '0.5,0.5;0.6,0.5;0.6,0.6',
  })
  cameras.trocar({ ...quintal, zonaDaPorta: '', zonaDeInvasaoDesligada: true })
  const fonte = cameras.fonte(cameras.ativar(quintal.id))
  assert.equal(fonte.zonaDaPorta, '')
  assert.equal(fonte.zonaDeInvasao, '')
  const salva = cameras.listar().find((camera) => camera.id === quintal.id)
  assert.equal(salva?.zonaDeInvasao, '0.5,0.5;0.6,0.5;0.6,0.6')
})

test('a zona de ignorar vai à ponte; desligada vai vazia e o desenho fica salvo', () => {
  const cameras = new CamerasSalvas(memoria())
  const canal3 = cameras.salvar({
    nome: 'Canal 3',
    tipo: 'rtsp',
    ip: '10.0.0.30',
    zonaDeIgnorar: '0.05,0.2;0.3,0.2;0.3,0.8;0.05,0.8',
  })
  assert.equal(
    cameras.fonte(cameras.ativar(canal3.id)).zonaDeIgnorar,
    '0.05,0.2;0.3,0.2;0.3,0.8;0.05,0.8',
  )
  cameras.trocar({ ...canal3, zonaDeIgnorarDesligada: true })
  const desligada = cameras.listar().find((camera) => camera.id === canal3.id)
  assert.equal(desligada && cameras.fonte(desligada).zonaDeIgnorar, '')
  assert.equal(desligada?.zonaDeIgnorar, '0.05,0.2;0.3,0.2;0.3,0.8;0.05,0.8')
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
