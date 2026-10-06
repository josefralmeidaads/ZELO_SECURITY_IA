import assert from 'node:assert/strict'
import { test } from 'node:test'

import { carregarAmbiente } from '../../infrastructure/config/ambiente.js'
import { redigirUrl } from './autenticacao.js'

/**
 * O token só existe se for cobrado.
 *
 * Estes testes nasceram de um defeito real: `carregarAmbiente` abortava o boot
 * sem `API_TOKEN`, a API anunciava "token exigido em toda requisição", e
 * nenhuma rota conferia nada. A garantia estava escrita e não implementada.
 */
const TOKEN = 'a'.repeat(40)

function ambienteExposto(): ReturnType<typeof carregarAmbiente> {
  return carregarAmbiente({
    NODE_ENV: 'test',
    API_HOST: '0.0.0.0',
    API_TOKEN: TOKEN,
  })
}

test('expor sem token continua abortando o boot', () => {
  assert.throws(
    () => carregarAmbiente({ NODE_ENV: 'test', API_HOST: '0.0.0.0' }),
    /API_TOKEN/,
  )
})

test('exposto exige token de quem vem de fora', async () => {
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(ambienteExposto())

  const sem = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '192.168.1.50',
  })
  assert.equal(sem.statusCode, 401)

  const errado = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '192.168.1.50',
    headers: { authorization: `Bearer ${'b'.repeat(40)}` },
  })
  assert.equal(errado.statusCode, 401)

  const certo = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '192.168.1.50',
    headers: { authorization: `Bearer ${TOKEN}` },
  })
  assert.equal(certo.statusCode, 200)

  await servidor.close()
})

test('o WebSocket aceita o token por parâmetro, porque o navegador não manda cabeçalho', async () => {
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(ambienteExposto())

  const resposta = await servidor.inject({
    method: 'GET',
    url: `/diagnostico?token=${TOKEN}`,
    remoteAddress: '192.168.1.50',
  })
  assert.equal(resposta.statusCode, 200)

  await servidor.close()
})

test('loopback passa sem token: o pipeline e o dev.mjs rodam na mesma máquina', async () => {
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(ambienteExposto())

  const resposta = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '127.0.0.1',
  })
  assert.equal(resposta.statusCode, 200)

  await servidor.close()
})

test('`/saude` responde sem token, para o dev.mjs saber que a API subiu', async () => {
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(ambienteExposto())

  const resposta = await servidor.inject({
    method: 'GET',
    url: '/saude',
    remoteAddress: '192.168.1.50',
  })
  assert.equal(resposta.statusCode, 200)

  await servidor.close()
})

test('API fechada não exige nada — é o padrão e não pode mudar de comportamento', async () => {
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(carregarAmbiente({ NODE_ENV: 'test' }))

  const resposta = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '192.168.1.50',
  })
  assert.equal(resposta.statusCode, 200)

  await servidor.close()
})

test('o token some do log: URL com segredo acaba em arquivo', () => {
  assert.equal(redigirUrl(`/eventos?token=${TOKEN}`), '/eventos?token=***')
  assert.equal(redigirUrl('/diagnostico'), '/diagnostico')
})

test('o 401 carrega o cabeçalho de origem, senão o navegador esconde o erro', async () => {
  // Este teste nasceu de um defeito real: o hook do token corria antes do de
  // CORS, o 401 saía sem `access-control-allow-origin`, e o painel no celular
  // mostrava "Failed to fetch" — sintoma de rede quebrada para um problema de
  // credencial. O erro tem que conseguir chegar até quem o causou.
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(ambienteExposto())

  const resposta = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '192.168.1.50',
    headers: { origin: 'http://127.0.0.1:5173' },
  })

  assert.equal(resposta.statusCode, 401)
  assert.equal(
    resposta.headers['access-control-allow-origin'],
    'http://127.0.0.1:5173',
  )

  await servidor.close()
})

test('atrás de um proxy, nem o loopback passa sem token', async () => {
  // `tailscale serve` termina o HTTPS e repassa para o localhost: TODA
  // requisição chega como loopback, a do celular inclusive. Com a confiança
  // ligada, o token deixaria de ser cobrado de qualquer um que alcance o
  // proxy — e a única autenticação seria a do Tailscale.
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(
    carregarAmbiente({
      NODE_ENV: 'test',
      API_HOST: '0.0.0.0',
      API_TOKEN: TOKEN,
      API_CONFIAR_LOOPBACK: 'false',
    }),
  )

  const sem = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '127.0.0.1',
  })
  assert.equal(sem.statusCode, 401)

  const com = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '127.0.0.1',
    headers: { authorization: `Bearer ${TOKEN}` },
  })
  assert.equal(com.statusCode, 200)

  await servidor.close()
})

test('atrás de um proxy com a API em 127.0.0.1, o token também vale', async () => {
  // A receita do Tailscale do `.env.example`: bind local e `tailscale serve`
  // na frente. `exposto` é falso, e o token não era cobrado de ninguém — o
  // tailnet inteiro alcançava a API (achado no notebook, 2026-10-06).
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(
    carregarAmbiente({
      NODE_ENV: 'test',
      API_HOST: '127.0.0.1',
      API_TOKEN: TOKEN,
      API_CONFIAR_LOOPBACK: 'false',
    }),
  )

  const sem = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '127.0.0.1',
  })
  assert.equal(sem.statusCode, 401)

  const com = await servidor.inject({
    method: 'GET',
    url: `/diagnostico?token=${TOKEN}`,
    remoteAddress: '127.0.0.1',
  })
  assert.equal(com.statusCode, 200)

  // O `dev.mjs` continua sabendo que a API subiu.
  const saude = await servidor.inject({
    method: 'GET',
    url: '/saude',
    remoteAddress: '127.0.0.1',
  })
  assert.equal(saude.statusCode, 200)

  await servidor.close()
})

test('token definido com a API fechada não muda nada: a confiança é o padrão', async () => {
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(
    carregarAmbiente({ NODE_ENV: 'test', API_TOKEN: TOKEN }),
  )

  const resposta = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '127.0.0.1',
  })
  assert.equal(resposta.statusCode, 200)

  await servidor.close()
})

test('o padrão continua confiando no loopback', async () => {
  // O uso normal não pode ficar mais chato: o pipeline de voz e o dev.mjs
  // falam por 127.0.0.1, e exigir credencial deles não protegeria ninguém.
  const { servidorDeTeste } = await import('./servidor-de-teste.js')
  const servidor = await servidorDeTeste(ambienteExposto())

  const resposta = await servidor.inject({
    method: 'GET',
    url: '/diagnostico',
    remoteAddress: '127.0.0.1',
  })
  assert.equal(resposta.statusCode, 200)

  await servidor.close()
})
