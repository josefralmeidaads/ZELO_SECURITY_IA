import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Enunciado } from '../value-objects/enunciado.js'
import { ResolvedorDeIntencao } from './resolvedor-de-intencao.js'

function resolver(texto: string) {
  return new ResolvedorDeIntencao(0.4).resolver(Enunciado.de(texto), [], [], [])
}

test('"mova a câmera para a direita" gira, nas quatro direções', () => {
  assert.deepEqual(resolver('Mova a câmera para direita.'), {
    tipo: 'girar_camera',
    direcao: 'DIREITA',
  })
  assert.deepEqual(resolver('Ei Zelo, mova a câmera para a esquerda'), {
    tipo: 'girar_camera',
    direcao: 'ESQUERDA',
  })
  assert.deepEqual(resolver('vire a câmara para cima'), {
    tipo: 'girar_camera',
    direcao: 'CIMA',
  })
  assert.deepEqual(resolver('gire a câmera pra baixo'), {
    tipo: 'girar_camera',
    direcao: 'BAIXO',
  })
})

test('frase curta dispensa o nome da câmera; o verbo de subir já diz a direção', () => {
  assert.deepEqual(resolver('Zelo, mova para a direita'), {
    tipo: 'girar_camera',
    direcao: 'DIREITA',
  })
  assert.deepEqual(resolver('câmera para a esquerda'), {
    tipo: 'girar_camera',
    direcao: 'ESQUERDA',
  })
  assert.deepEqual(resolver('desça a câmera'), {
    tipo: 'girar_camera',
    direcao: 'BAIXO',
  })
})

test('conversa com direção não gira a câmera', () => {
  assert.equal(resolver('mova o sofá para baixo').tipo, 'conversa')
  assert.equal(
    resolver('vire à direita na segunda rua depois da padaria').tipo,
    'conversa',
  )
  assert.equal(resolver('olha lá em cima').tipo, 'conversa')
})

test('abrir e fechar a câmera continuam sendo a camada', () => {
  assert.equal(resolver('abre a câmera da entrada').tipo, 'abrir_painel')
  assert.equal(resolver('feche a câmera').tipo, 'abrir_painel')
})

test('"siga a pessoa detectada" liga, "pare de seguir" desliga', () => {
  assert.deepEqual(resolver('Zelo, siga a pessoa detectada.'), {
    tipo: 'seguir_pessoa',
    ligar: true,
  })
  assert.deepEqual(resolver('acompanhe a pessoa com a câmera'), {
    tipo: 'seguir_pessoa',
    ligar: true,
  })
  assert.deepEqual(resolver('pare de seguir a pessoa'), {
    tipo: 'seguir_pessoa',
    ligar: false,
  })
  assert.deepEqual(resolver('não siga mais'), {
    tipo: 'seguir_pessoa',
    ligar: false,
  })
})

test('seguir sem alvo é conversa', () => {
  assert.equal(resolver('o que segue agora é importante').tipo, 'conversa')
})

test('a câmera pelo nome: abrir, trocar e o nome sozinho', () => {
  assert.deepEqual(resolver('Abra a câmera do quintal.'), {
    tipo: 'abrir_painel',
    painel: 'camera',
    camera: 'quintal',
  })
  assert.deepEqual(resolver('Zelo, troque para a câmera da entrada'), {
    tipo: 'abrir_painel',
    painel: 'camera',
    camera: 'entrada',
  })
  assert.deepEqual(resolver('câmera quintal'), {
    tipo: 'abrir_painel',
    painel: 'camera',
    camera: 'quintal',
  })
  assert.deepEqual(resolver('mostra a câmera da garagem, por favor'), {
    tipo: 'abrir_painel',
    painel: 'camera',
    camera: 'garagem',
  })
})

test('sem nome abre a principal; comentário sobre a câmera não abre nada', () => {
  assert.deepEqual(resolver('abra a câmera'), {
    tipo: 'abrir_painel',
    painel: 'camera',
  })
  assert.deepEqual(resolver('feche a câmera do quintal'), {
    tipo: 'abrir_painel',
    painel: 'camera',
    fechar: true,
  })
  assert.notEqual(
    resolver('a câmera do quintal está suja hoje').tipo,
    'abrir_painel',
  )
})

test('"as câmeras estão com erro" e "reinicie as câmeras" pedem o reparo', () => {
  for (const frase of [
    'Ei Zelo, as câmeras estão com erro',
    'a câmera não abre',
    'reinicie as câmeras',
    'corrija a câmera do quintal',
    'as câmeras travaram',
    'Jarvis, resete as câmeras',
    'resetar a câmera do quintal',
  ]) {
    assert.deepEqual(resolver(frase), { tipo: 'reparar_cameras' }, frase)
  }
})

test('frase de câmera sem problema não vira reparo', () => {
  assert.notEqual(resolver('abra a câmera do quintal').tipo, 'reparar_cameras')
  assert.notEqual(
    resolver('mova a câmera para a direita').tipo,
    'reparar_cameras',
  )
  assert.notEqual(resolver('o erro do código sumiu').tipo, 'reparar_cameras')
})
