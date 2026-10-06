import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { CameraSalva } from '../../domain/services/reconhecer-camera.js'
import {
  reencontrarCamera,
  type FerramentasDoReencontro,
} from './reencontrar-camera.js'

const CANAL_1: CameraSalva = {
  id: 'canal-1',
  nome: 'Canal 1',
  tipo: 'rtsp',
  ip: '10.0.0.30',
  caminho: '/cam/realmonitor?channel=1&subtype=0',
  usuario: 'admin',
  senha: 'segredo',
  transporte: 'tcp',
}

/** A rede do teste: quem responde, quem tem o RTSP aberto e quem abre o vídeo. */
function rede(opcoes: {
  respondem?: string[]
  abertos?: string[]
  abrem?: string[]
  recusam?: string[]
  familias?: Record<string, 'intelbras' | 'xm' | 'outra'>
  arp?: [string, string][]
}): FerramentasDoReencontro & { tentados: string[] } {
  const tentados: string[] = []
  return {
    tentados,
    responde: (ip) => Promise.resolve(opcoes.respondem?.includes(ip) === true),
    arp: () => Promise.resolve(new Map(opcoes.arp ?? [])),
    comAPorta: () => Promise.resolve(opcoes.abertos ?? []),
    familia: (ip) => Promise.resolve(opcoes.familias?.[ip] ?? 'intelbras'),
    abrir: (url) => {
      const ip = /@([\d.]+):/.exec(url)?.[1] ?? ''
      tentados.push(ip)
      if (opcoes.abrem?.includes(ip) === true) {
        return Promise.resolve({ codec: 'hevc' })
      }
      return Promise.resolve({
        erro:
          opcoes.recusam?.includes(ip) === true
            ? '401 Unauthorized'
            : 'Connection timed out',
      })
    },
  }
}

test('o DVR que mudou de IP é achado sem MAC: mesma família, e o vídeo abre', async () => {
  const ferramentas = rede({
    abertos: ['10.0.0.9', '10.0.0.31'],
    familias: { '10.0.0.9': 'outra', '10.0.0.31': 'intelbras' },
    abrem: ['10.0.0.31'],
  })
  const achado = await reencontrarCamera(
    CANAL_1,
    [CANAL_1],
    new Set(),
    undefined,
    ferramentas,
  )
  assert.equal(achado.situacao, 'mudou')
  assert.equal(achado.ip, '10.0.0.31')
  // O roteador (10.0.0.9, outra família) não recebeu a senha do DVR.
  assert.deepEqual(ferramentas.tentados, ['10.0.0.31'])
})

test('endereço salvo que responde e abre fica onde está', async () => {
  const ferramentas = rede({ respondem: ['10.0.0.30'], abrem: ['10.0.0.30'] })
  const achado = await reencontrarCamera(
    CANAL_1,
    [CANAL_1],
    new Set(),
    undefined,
    ferramentas,
  )
  assert.equal(achado.situacao, 'no_lugar')
})

test('quem recusa a senha não é tentado de novo na procura seguinte', async () => {
  const recusados = new Set<string>()
  const ferramentas = rede({ abertos: ['10.0.0.40'], recusam: ['10.0.0.40'] })
  const primeira = await reencontrarCamera(
    CANAL_1,
    [CANAL_1],
    recusados,
    undefined,
    ferramentas,
  )
  assert.equal(primeira.situacao, 'nao_achada')
  assert.deepEqual([...recusados], ['10.0.0.40'])
  await reencontrarCamera(CANAL_1, [CANAL_1], recusados, undefined, ferramentas)
  assert.deepEqual(ferramentas.tentados, ['10.0.0.40'])
})

test('o endereço de outra câmera salva não recebe a senha desta', async () => {
  const outra: CameraSalva = { ...CANAL_1, id: 'outra', ip: '10.0.0.50' }
  const ferramentas = rede({ abertos: ['10.0.0.50'], abrem: ['10.0.0.50'] })
  const achado = await reencontrarCamera(
    CANAL_1,
    [CANAL_1, outra],
    new Set(),
    undefined,
    ferramentas,
  )
  assert.equal(achado.situacao, 'nao_achada')
  assert.deepEqual(ferramentas.tentados, [])
})

test('dois aparelhos abrindo com a mesma senha: o Zelo não escolhe', async () => {
  const ferramentas = rede({
    abertos: ['10.0.0.31', '10.0.0.32'],
    abrem: ['10.0.0.31', '10.0.0.32'],
  })
  const achado = await reencontrarCamera(
    CANAL_1,
    [CANAL_1],
    new Set(),
    undefined,
    ferramentas,
  )
  assert.equal(achado.situacao, 'duvida')
  assert.equal(achado.ip, undefined)
})

test('com MAC, o endereço novo vem da tabela ARP — sem varrer a rede', async () => {
  const garagem: CameraSalva = {
    id: 'garagem',
    nome: 'Garagem',
    tipo: 'rtsp',
    ip: '192.168.1.104',
    caminho: '/user=admin_password=x_channel=0_stream=0.sdp',
    usuario: '',
    mac: '7c:aa:de:0b:17:a5',
  }
  let varreu = false
  const ferramentas = {
    ...rede({
      arp: [['192.168.1.105', '7c:aa:de:0b:17:a5']],
    }),
    abrir: () => Promise.resolve({ codec: 'hevc' }),
    comAPorta: () => {
      varreu = true
      return Promise.resolve([])
    },
  }
  const achado = await reencontrarCamera(
    garagem,
    [garagem],
    new Set(),
    undefined,
    ferramentas,
  )
  assert.equal(achado.ip, '192.168.1.105')
  assert.equal(varreu, false)
})
