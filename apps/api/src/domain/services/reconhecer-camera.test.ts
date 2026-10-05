import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  cameraSalvaDe,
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
