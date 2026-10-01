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
