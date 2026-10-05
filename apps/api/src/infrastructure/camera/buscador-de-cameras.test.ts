import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  juntarPorMac,
  lerArp,
  lerInformacaoOnvif,
  lerSaltos,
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

test('os roteadores de cima saem do tracert — o CGNAT da operadora, não', () => {
  const windows = `
Rastreando a rota para 1.1.1.1 com no máximo 3 saltos

  1     2 ms    11 ms     4 ms  192.168.1.1
  2    32 ms     *       27 ms  10.0.0.1
  3    55 ms    34 ms    33 ms  100.74.0.1

Rastreamento concluído.
`
  assert.deepEqual(lerSaltos(windows), ['192.168.1.1', '10.0.0.1'])
  assert.deepEqual(
    lerSaltos(
      'traceroute to 1.1.1.1, 3 hops max\n 1  192.168.2.1  1.2 ms\n 2  * \n 3  200.1.2.3  9 ms\n',
    ),
    ['192.168.2.1'],
  )
})

test('dois IPs com o mesmo MAC são um aparelho; sem MAC, cada IP é um', () => {
  const juntas = juntarPorMac([
    { ip: '192.168.1.103', mac: '48:9a:5b:cb:cc:1a' },
    { ip: '192.168.1.10', mac: '48:9a:5b:cb:cc:1a' },
    { ip: '10.0.0.30' },
    { ip: '10.0.0.31' },
  ])
  assert.deepEqual(juntas, [
    { ip: '192.168.1.10', mac: '48:9a:5b:cb:cc:1a', ips: ['192.168.1.103'] },
    { ip: '10.0.0.30' },
    { ip: '10.0.0.31' },
  ])
})
