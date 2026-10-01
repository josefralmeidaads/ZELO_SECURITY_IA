import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  lerArp,
  lerInformacaoOnvif,
  redesLocais,
} from './buscador-de-cameras.js'

test('só as redes privadas do PC, uma /24 cada — sem Tailscale', () => {
  const interfaces = {
    Ethernet: [{ family: 'IPv4', internal: false, address: '192.168.2.184' }],
    Hotspot: [{ family: 'IPv4', internal: false, address: '192.168.137.1' }],
    Tailscale: [{ family: 'IPv4', internal: false, address: '100.125.212.57' }],
    Loopback: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
  } as unknown as Parameters<typeof redesLocais>[0]
  assert.deepEqual(
    redesLocais(interfaces).map((rede) => rede.prefixo),
    ['192.168.2', '192.168.137'],
  )
})

test('lê o arp -a do Windows e ignora broadcast e multicast', () => {
  const tabela = lerArp(`
Interface: 192.168.137.1 --- 0x12
  Endereço IP           Endereço físico       Tipo
  192.168.137.237       1c-4e-a2-d1-26-08     dinâmico
  192.168.137.255       ff-ff-ff-ff-ff-ff     estático
  224.0.0.22            01-00-5e-00-00-16     estático
`)
  assert.deepEqual([...tabela], [['192.168.137.237', '1c:4e:a2:d1:26:08']])
})

test('lê fabricante e modelo, ou que o ONVIF pediu senha', () => {
  assert.deepEqual(
    lerInformacaoOnvif(
      '<tds:GetDeviceInformationResponse><tds:Manufacturer>Technology</tds:Manufacturer><tds:Model>IPC</tds:Model></tds:GetDeviceInformationResponse>',
    ),
    { fabricante: 'Technology', modelo: 'IPC', pedeSenha: false },
  )
  assert.deepEqual(
    lerInformacaoOnvif(
      '<SOAP-ENV:Fault><SOAP-ENV:Subcode><SOAP-ENV:Value>ter:NotAuthorized</SOAP-ENV:Value></SOAP-ENV:Subcode></SOAP-ENV:Fault>',
    ),
    { pedeSenha: true },
  )
})
