import assert from 'node:assert/strict'
import { test } from 'node:test'

import { EventoDeConversaSchema, type EventoDeConversa } from '@iron/contracts'

import { Conversar } from '../../../application/use-cases/conversar.js'
import type { Conversador } from '../../../domain/ports/conversador.js'
import type { Relogio } from '../../../domain/ports/relogio.js'
import type { Turno } from '../../../domain/value-objects/turno.js'
import { carregarAmbiente } from '../../../infrastructure/config/ambiente.js'
import { RepositorioDeSessoesEmMemoria } from '../../../infrastructure/sessoes/repositorio-em-memoria.js'
import { criarServidor } from '../servidor.js'

class RelogioFalso implements Relogio {
  agora(): Date {
    return new Date('2026-08-10T12:00:00.000Z')
  }
}

class ConversadorFalso implements Conversador {
  readonly identificador = 'falso'

  constructor(
    private readonly pedacos: string[],
    private readonly erro?: Error,
  ) {}

  async *conversar(_turnos: readonly Turno[]): AsyncIterable<string> {
    for (const pedaco of this.pedacos) {
      await Promise.resolve()
      yield pedaco
    }
    if (this.erro) throw this.erro
  }
}

function servidorCom(
  conversador: Conversador,
): ReturnType<typeof criarServidor> {
  const ambiente = carregarAmbiente({ NODE_ENV: 'test' })
  return criarServidor(ambiente, {
    conversar: new Conversar(conversador),
    sessoes: new RepositorioDeSessoesEmMemoria(
      { janela: 20, inatividadeMs: 15 * 60_000 },
      new RelogioFalso(),
    ),
  })
}

function eventos(corpo: string): EventoDeConversa[] {
  return corpo
    .split('\n')
    .filter((linha) => linha.trim() !== '')
    .map((linha) => EventoDeConversaSchema.parse(JSON.parse(linha)))
}

test('responde NDJSON com os pedaços e um fim', async () => {
  const servidor = servidorCom(
    new ConversadorFalso(['Meio', '-dia, ', 'senhor.']),
  )

  const resposta = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: 'que horas são?' },
  })

  assert.equal(resposta.statusCode, 200)
  assert.match(resposta.headers['content-type'] ?? '', /application\/x-ndjson/)

  const linhas = eventos(resposta.body)
  assert.deepEqual(
    linhas.filter((e) => e.tipo === 'pedaco').map((e) => e.texto),
    ['Meio', '-dia, ', 'senhor.'],
  )

  const fim = linhas.at(-1)
  assert.equal(fim?.tipo, 'fim')
  assert.equal(fim.resposta, 'Meio-dia, senhor.')
  assert.ok(fim.sessaoId.length > 0)

  await servidor.close()
})

test('o sessaoId devolvido retoma o contexto na chamada seguinte', async () => {
  const servidor = servidorCom(new ConversadorFalso(['ok']))

  const primeira = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: 'primeira' },
  })
  const fim = eventos(primeira.body).at(-1)
  assert.equal(fim?.tipo, 'fim')

  const segunda = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: 'segunda', sessaoId: fim.sessaoId },
  })
  const fimDaSegunda = eventos(segunda.body).at(-1)
  assert.equal(fimDaSegunda?.tipo, 'fim')
  assert.equal(fimDaSegunda.sessaoId, fim.sessaoId)

  await servidor.close()
})

test('falha no meio do stream vira evento de erro, não status HTTP', async () => {
  // Depois do primeiro pedaço o cabeçalho já foi enviado: 200 com um evento
  // de erro no fim é o único canal que sobra.
  const servidor = servidorCom(
    new ConversadorFalso(['Meio-dia'], new Error('conexão caiu')),
  )

  const resposta = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: 'que horas são?' },
  })

  assert.equal(resposta.statusCode, 200)
  const ultimo = eventos(resposta.body).at(-1)
  assert.equal(ultimo?.tipo, 'erro')
  assert.match(ultimo.mensagem, /conexão caiu/)

  await servidor.close()
})

test('texto vazio é recusado antes de chegar ao LLM', async () => {
  const servidor = servidorCom(new ConversadorFalso(['nunca']))

  const resposta = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: '   ' },
  })

  assert.notEqual(resposta.statusCode, 200)
  await servidor.close()
})
