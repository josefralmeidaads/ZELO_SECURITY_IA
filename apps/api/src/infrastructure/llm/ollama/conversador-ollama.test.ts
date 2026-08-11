import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Turno } from '../../../domain/value-objects/turno.js'
import { ConversadorOllama } from './conversador-ollama.js'
import { OllamaIndisponivel, OllamaRecusou } from './erros.js'

const EM = new Date('2026-08-10T12:00:00.000Z')
const TURNOS = [Turno.de('usuario', 'como foi seu dia?', EM)]

/** Devolve os blocos exatamente como listados — inclusive linhas partidas. */
function respostaEmBlocos(blocos: string[], status = 200): typeof fetch {
  return () =>
    Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controlador) {
            const codificador = new TextEncoder()
            for (const bloco of blocos) {
              controlador.enqueue(codificador.encode(bloco))
            }
            controlador.close()
          },
        }),
        { status },
      ),
    )
}

function pedaco(conteudo: string): string {
  return `${JSON.stringify({ message: { content: conteudo }, done: false })}\n`
}

function conversador(buscar: typeof fetch): ConversadorOllama {
  return new ConversadorOllama({
    url: 'http://127.0.0.1:11434',
    modelo: 'llama3.1:8b',
    buscar,
  })
}

async function juntar(pedacos: AsyncIterable<string>): Promise<string> {
  let texto = ''
  for await (const p of pedacos) texto += p
  return texto
}

test('remonta linhas NDJSON partidas entre blocos da rede', async () => {
  // O caso que quebra parser ingênuo: o bloco termina no meio do JSON.
  const inteiro = pedaco('Produ') + pedaco('tivo, ') + pedaco('senhor.')
  const meio = Math.floor(inteiro.length / 2)
  const llm = conversador(
    respostaEmBlocos([inteiro.slice(0, meio), inteiro.slice(meio)]),
  )

  assert.equal(await juntar(llm.conversar(TURNOS)), 'Produtivo, senhor.')
})

test('para no done e ignora o que vier depois', async () => {
  const llm = conversador(
    respostaEmBlocos([
      pedaco('Produtivo'),
      `${JSON.stringify({ message: { content: ', senhor.' }, done: true })}\n`,
      pedaco(' ISSO NÃO DEVE SAIR'),
    ]),
  )

  assert.equal(await juntar(llm.conversar(TURNOS)), 'Produtivo, senhor.')
})

test('linha corrompida não derruba a conversa', async () => {
  const llm = conversador(
    respostaEmBlocos([
      pedaco('Produtivo'),
      '{ isto não é json }\n',
      pedaco(', senhor.'),
    ]),
  )

  assert.equal(await juntar(llm.conversar(TURNOS)), 'Produtivo, senhor.')
})

test('erro declarado pelo Ollama vira OllamaRecusou', async () => {
  const llm = conversador(
    respostaEmBlocos([`${JSON.stringify({ error: 'model not found' })}\n`]),
  )

  await assert.rejects(() => juntar(llm.conversar(TURNOS)), OllamaRecusou)
})

test('HTTP fora do 2xx vira OllamaRecusou', async () => {
  const llm = conversador(respostaEmBlocos(['sem modelo'], 404))
  await assert.rejects(() => juntar(llm.conversar(TURNOS)), OllamaRecusou)
})

test('servidor fora do ar vira OllamaIndisponivel, com o caminho da correção', async () => {
  const llm = conversador(() => {
    throw new Error('ECONNREFUSED')
  })

  await assert.rejects(
    () => juntar(llm.conversar(TURNOS)),
    (erro: unknown) => {
      assert.ok(erro instanceof OllamaIndisponivel)
      assert.match(erro.message, /ollama serve/)
      return true
    },
  )
})

test('a persona vai como system, e os turnos viram user e assistant', async () => {
  interface CorpoDaChamada {
    messages: { role: string; content: string }[]
  }
  let corpo: CorpoDaChamada | undefined

  const buscar: typeof fetch = (_entrada, init) => {
    const bruto = typeof init?.body === 'string' ? init.body : '{"messages":[]}'
    corpo = JSON.parse(bruto) as CorpoDaChamada
    return Promise.resolve(
      new Response(
        new ReadableStream({
          start(controlador) {
            controlador.close()
          },
        }),
      ),
    )
  }

  await juntar(
    conversador(buscar).conversar([
      Turno.de('usuario', 'oi', EM),
      Turno.de('agente', 'Senhor.', EM),
    ]),
  )

  const mensagens = corpo?.messages ?? []
  const sistema = mensagens[0]
  assert.ok(sistema, 'a chamada saiu sem mensagem de sistema')
  assert.equal(sistema.role, 'system')
  assert.match(sistema.content, /JARVIS/)

  // A conversa em si vem depois de todas as mensagens de sistema.
  const conversa = mensagens.filter((m) => m.role !== 'system')
  assert.deepEqual(
    conversa.map((mensagem) => mensagem.role),
    ['user', 'assistant'],
  )
})

test('o modelo recebe a data e a hora — ele não tem relógio', async () => {
  // Perguntado que horas eram, respondeu "São 07h45 da manhã, senhor" às 10h.
  // Mandar a persona não inventar não resolve: sem o dado ele preenche a
  // lacuna. Com o dado, acerta.
  let corpo: { messages: { role: string; content: string }[] } | undefined

  const buscar: typeof fetch = (_entrada, init) => {
    const bruto = typeof init?.body === 'string' ? init.body : '{"messages":[]}'
    corpo = JSON.parse(bruto) as typeof corpo
    return Promise.resolve(
      new Response(
        new ReadableStream({
          start(controlador) {
            controlador.close()
          },
        }),
      ),
    )
  }

  const llm = new ConversadorOllama({
    url: 'http://127.0.0.1:11434',
    modelo: 'llama3.1:8b',
    buscar,
    relogio: { agora: () => new Date('2026-08-10T13:45:00.000Z') },
  })

  await juntar(llm.conversar(TURNOS))

  const sistemas = (corpo?.messages ?? []).filter((m) => m.role === 'system')
  const relogio = sistemas.find((m) => m.content.includes('Agora é'))
  assert.ok(relogio, 'nenhuma mensagem de sistema com a data e hora')

  // 13:45 UTC = 10:45 em São Paulo. O fuso é da casa, não do servidor.
  assert.match(relogio.content, /dez horas e quarenta e cinco minutos/)
  assert.match(relogio.content, /10 de agosto de 2026/)

  // Formato de relógio não pode aparecer: a resposta vai para o Piper, e
  // "10:45" sintetizado sai robótico. Se o modelo receber o número cru, ele
  // repete o número cru.
  assert.doesNotMatch(relogio.content, /\d{1,2}[:h]\d{2}/)
})

test('aquecer carrega o modelo sem gerar texto', async () => {
  interface CorpoDaChamada {
    messages: unknown[]
    keep_alive: string
    stream: boolean
  }
  let corpo: CorpoDaChamada | undefined

  const buscar: typeof fetch = (_entrada, init) => {
    const bruto = typeof init?.body === 'string' ? init.body : '{}'
    corpo = JSON.parse(bruto) as CorpoDaChamada
    return Promise.resolve(new Response('{}'))
  }

  await conversador(buscar).aquecer()

  assert.ok(corpo, 'aquecer não chamou o Ollama')
  assert.deepEqual(corpo.messages, [])
  assert.equal(corpo.stream, false)
  assert.equal(corpo.keep_alive, '30m')
})

test('aquecer com o servidor fora do ar vira OllamaIndisponivel', async () => {
  const llm = conversador(() => {
    throw new Error('ECONNREFUSED')
  })

  await assert.rejects(() => llm.aquecer(), OllamaIndisponivel)
})

test('identificador expõe o modelo em uso', () => {
  assert.equal(
    conversador(respostaEmBlocos([])).identificador,
    'ollama:llama3.1:8b',
  )
})
