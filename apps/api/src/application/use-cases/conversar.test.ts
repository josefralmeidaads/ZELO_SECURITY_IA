import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Sessao } from '../../domain/entities/sessao.js'
import type { Conversador } from '../../domain/ports/conversador.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import type { Turno } from '../../domain/value-objects/turno.js'
import { Conversar } from './conversar.js'

class RelogioFalso implements Relogio {
  agora(): Date {
    return new Date('2026-08-10T12:00:00.000Z')
  }
}

/** Dublê do port: o caso de uso é testado sem Ollama nenhum por perto. */
class ConversadorFalso implements Conversador {
  readonly identificador = 'falso'
  recebeu: readonly Turno[] = []

  constructor(
    private readonly pedacos: string[],
    private readonly falharApos?: number,
  ) {}

  async *conversar(turnos: readonly Turno[]): AsyncIterable<string> {
    this.recebeu = turnos
    for (const [indice, pedaco] of this.pedacos.entries()) {
      if (indice === this.falharApos) throw new Error('conexão caiu')
      // Cada pedaço chega em seu próprio tick, como chegaria pela rede.
      await Promise.resolve()
      yield pedaco
    }
  }
}

function novaSessao(): Sessao {
  return Sessao.iniciar(
    'sessao-de-teste',
    { janela: 20, inatividadeMs: 15 * 60_000 },
    new RelogioFalso(),
  )
}

async function juntar(pedacos: AsyncIterable<string>): Promise<string> {
  let texto = ''
  for await (const pedaco of pedacos) texto += pedaco
  return texto
}

test('transmite em pedaços e fecha o turno com a resposta inteira', async () => {
  const sessao = novaSessao()
  const conversar = new Conversar(
    new ConversadorFalso(['Produ', 'tivo, ', 'senhor.']),
  )

  const texto = await juntar(
    conversar.executar(sessao, Enunciado.de('como foi seu dia?')),
  )

  assert.equal(texto, 'Produtivo, senhor.')
  assert.deepEqual(
    sessao.turnos.map((turno) => turno.texto),
    ['como foi seu dia?', 'Produtivo, senhor.'],
  )
})

test('o port recebe o enunciado já dentro da janela de contexto', async () => {
  const sessao = novaSessao()
  const falso = new ConversadorFalso(['ok'])
  const conversar = new Conversar(falso)

  await juntar(conversar.executar(sessao, Enunciado.de('primeira')))
  await juntar(conversar.executar(sessao, Enunciado.de('segunda')))

  assert.deepEqual(
    falso.recebeu.map((turno) => turno.texto),
    ['primeira', 'ok', 'segunda'],
  )
})

test('conversa interrompida não deixa meia resposta virando contexto', async () => {
  const sessao = novaSessao()
  const conversar = new Conversar(
    new ConversadorFalso(['Produ', 'tivo, ', 'senhor.'], 1),
  )

  await assert.rejects(() =>
    juntar(conversar.executar(sessao, Enunciado.de('como foi seu dia?'))),
  )

  assert.deepEqual(
    sessao.turnos.map((turno) => turno.papel),
    ['usuario'],
  )
})
