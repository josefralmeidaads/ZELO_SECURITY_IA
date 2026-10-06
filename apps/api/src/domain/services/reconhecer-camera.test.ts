import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  cameraSalvaDe,
  candidatosAoReencontro,
  familiaDoCaminho,
  mudarDeEndereco,
  reenderecar,
  urlRtsp,
  type CameraSalva,
} from './reconhecer-camera.js'

const ENTRADA: CameraSalva = {
  id: 'entrada',
  nome: 'Entrada',
  tipo: 'rtsp',
  ip: '192.168.137.237',
  usuario: 'admin',
  senha: 'Semana@1',
  mac: '1c:4e:a2:d1:26:08',
}

test('a URL escapa o @ da senha — senão ele vira o separador', () => {
  assert.equal(
    urlRtsp(ENTRADA),
    'rtsp://admin:Semana%401@192.168.137.237:554/onvif1',
  )
  assert.equal(
    urlRtsp({ ...ENTRADA, usuario: '', porta: 8554, caminho: 'live' }),
    'rtsp://192.168.137.237:8554/live',
  )
  assert.equal(urlRtsp({ id: 'y', nome: 'Y', tipo: 'yoosee' }), undefined)
})

test('reconhece pelo MAC em qualquer formato, mesmo noutro IP', () => {
  const vista = { ip: '192.168.2.50', mac: '1C-4E-A2-D1-26-08' }
  assert.equal(cameraSalvaDe(vista, [ENTRADA])?.id, 'entrada')
  assert.deepEqual(
    reenderecar([vista], [ENTRADA]).map((camera) => camera.ip),
    ['192.168.2.50'],
  )
})

test('sem MAC salvo, só o mesmo IP casa; IP igual não reendereça', () => {
  const { mac: _semUso, ...semMac } = ENTRADA
  assert.equal(
    cameraSalvaDe({ ip: '192.168.137.237' }, [semMac])?.id,
    'entrada',
  )
  assert.equal(cameraSalvaDe({ ip: '192.168.2.50' }, [semMac]), undefined)
  assert.deepEqual(
    reenderecar(
      [{ ip: '192.168.137.237', mac: '1c:4e:a2:d1:26:08' }],
      [ENTRADA],
    ),
    [],
  )
})

test('aparelho com dois IPs: a salva num deles fica; as duas do mesmo MAC mudam juntas', () => {
  const xm: CameraSalva = {
    id: 'frente',
    nome: 'Frente',
    tipo: 'rtsp',
    ip: '192.168.1.103',
    mac: '48:9a:5b:cb:cc:1a',
  }
  const secundario: CameraSalva = { ...xm, id: 'frente-2', nome: 'Frente 2' }
  // A busca de rotina põe o menor IP na frente — e a câmera está no outro.
  const vista = {
    ip: '192.168.1.10',
    ips: ['192.168.1.103'],
    mac: '48:9a:5b:cb:cc:1a',
  }
  assert.deepEqual(reenderecar([vista], [xm, secundario]), [])
  assert.deepEqual(
    reenderecar(
      [{ ip: '192.168.1.55', mac: '48:9a:5b:cb:cc:1a' }],
      [xm, secundario],
    ).map((camera) => [camera.id, camera.ip]),
    [
      ['frente', '192.168.1.55'],
      ['frente-2', '192.168.1.55'],
    ],
  )
  const { mac: _semUso, ...semMac } = xm
  assert.equal(cameraSalvaDe(vista, [semMac])?.id, 'frente')
})

const CANAL: CameraSalva = {
  id: 'canal-1',
  nome: 'Canal 1',
  tipo: 'rtsp',
  ip: '10.0.0.30',
  caminho: '/cam/realmonitor?channel=1&subtype=0',
  usuario: 'admin',
  senha: 'x',
}

test('a família sai do jeito do endereço salvo', () => {
  assert.equal(familiaDoCaminho(CANAL.caminho), 'intelbras')
  assert.equal(
    familiaDoCaminho('/user=a_password=b_channel=0_stream=0.sdp'),
    'xm',
  )
  assert.equal(familiaDoCaminho('/Streaming/Channels/101'), 'hikvision')
  assert.equal(familiaDoCaminho('/onvif1'), undefined)
})

test('candidatos ao reencontro: nem outra câmera salva, nem quem já recusou', () => {
  const outra: CameraSalva = { ...CANAL, id: 'outra', ip: '10.0.0.50' }
  assert.deepEqual(
    candidatosAoReencontro(
      CANAL,
      ['10.0.0.30', '10.0.0.31', '10.0.0.40', '10.0.0.50'],
      [CANAL, outra],
      new Set(['10.0.0.40']),
    ),
    ['10.0.0.31'],
  )
})

test('com MAC, o aparelho de MAC diferente não é candidato; sem MAC visto, é', () => {
  const comMac: CameraSalva = { ...CANAL, mac: '48:9A:5B:CB:CC:1A' }
  assert.deepEqual(
    candidatosAoReencontro(
      comMac,
      ['192.168.1.104', '192.168.1.105', '192.168.1.106'],
      [comMac],
      new Set(),
      new Map([
        ['192.168.1.104', '48:9a:5b:cb:cc:1a'],
        ['192.168.1.105', '7c:aa:de:0b:17:a5'],
      ]),
    ),
    ['192.168.1.104', '192.168.1.106'],
  )
})

test('os canais do mesmo aparelho mudam de endereço juntos', () => {
  const canal2: CameraSalva = { ...CANAL, id: 'canal-2', nome: 'Canal 2' }
  const garagem: CameraSalva = { ...CANAL, id: 'g', ip: '192.168.1.104' }
  assert.deepEqual(
    mudarDeEndereco([CANAL, canal2, garagem], '10.0.0.30', '10.0.0.31').map(
      (salva) => [salva.id, salva.ip],
    ),
    [
      ['canal-1', '10.0.0.31'],
      ['canal-2', '10.0.0.31'],
    ],
  )
})
