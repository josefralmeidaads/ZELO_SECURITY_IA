import assert from 'node:assert/strict'
import { test } from 'node:test'

import { EventoDeConversaSchema, type EventoDeConversa } from '@zelo/contracts'

import { Conversar } from '../../../application/use-cases/conversar.js'
import { ProcessarEnunciado } from '../../../application/use-cases/processar-enunciado.js'
import type { Conversador } from '../../../domain/ports/conversador.js'
import type { Relogio } from '../../../domain/ports/relogio.js'
import { ResolvedorDeIntencao } from '../../../domain/services/resolvedor-de-intencao.js'
import type { Turno } from '../../../domain/value-objects/turno.js'
import { AutorizarCompartilhamento } from '../../../application/use-cases/autorizar-compartilhamento.js'
import {
  EsquecerFatoPessoal,
  RegistrarFatoPessoal,
} from '../../../application/use-cases/gerenciar-memoria.js'
import { PrepararContexto } from '../../../application/use-cases/preparar-contexto.js'
import { RegistrarInteracao } from '../../../application/use-cases/registrar-interacao.js'
import { SeletorDeModelo } from '../../../domain/services/seletor-de-modelo.js'
import { AutorizacaoNegadaPorOmissao } from '../../../infrastructure/autorizacao/negada-por-omissao.js'
import { ControladorFalso } from '../../../infrastructure/casa/controlador-falso.js'
import { RepositorioDeCompartilhamentosEmMemoria } from '../../../infrastructure/memoria/repositorio-de-compartilhamentos-em-memoria.js'
import { RepositorioDeMemoriaEmMemoria } from '../../../infrastructure/memoria/repositorio-em-memoria.js'
import { carregarAmbiente } from '../../../infrastructure/config/ambiente.js'
import { RepositorioDeInteracoesEmMemoria } from '../../../infrastructure/interacoes/repositorio-em-memoria.js'
import { HubDeEventos } from '../../../infrastructure/painel/hub-de-eventos.js'
import { RepositorioDeSessoesEmMemoria } from '../../../infrastructure/sessoes/repositorio-em-memoria.js'
import { criarServidor } from '../servidor.js'
import { AvisoDeEscuta } from '../../../infrastructure/painel/aviso-de-escuta.js'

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
  const relogio = new RelogioFalso()
  const interacoes = new RepositorioDeInteracoesEmMemoria()
  const hub = new HubDeEventos()
  const memoria = new RepositorioDeMemoriaEmMemoria()
  const rotinasDeTeste = {
    listar: () => Promise.resolve([]),
    guardar: () => Promise.resolve(),
    esquecer: () => Promise.resolve(false),
  }
  const compartilhamentos = new RepositorioDeCompartilhamentosEmMemoria()
  const guardadas = new Map<string, string>()
  const preferenciasDeTeste = {
    ler: (chave: string) => guardadas.get(chave) ?? null,
    gravar: (chave: string, valor: string) => void guardadas.set(chave, valor),
  }
  let contador = 0

  const dependenciasDeMemoria = {
    memoria,
    compartilhamentos,
    relogio,
    novoId: () => `fato-${String(++contador)}`,
  }

  return criarServidor(ambiente, {
    conversar: new Conversar(conversador),
    processar: new ProcessarEnunciado({
      resolvedor: new ResolvedorDeIntencao(ambiente.INTENCAO_LIMIAR_CONFIANCA),
      controlador: new ControladorFalso(),
      rotinas: rotinasDeTeste,
      registrarFato: new RegistrarFatoPessoal(dependenciasDeMemoria),
      relogio,
      novoId: () => `interacao-${String(++contador)}`,
    }),
    prepararContexto: new PrepararContexto({
      memoria,
      seletor: new SeletorDeModelo(ambiente.LLM_NUVEM_HABILITADO),
      autorizar: new AutorizarCompartilhamento({
        apresentador: new AutorizacaoNegadaPorOmissao(),
        compartilhamentos,
        resumidor: { resumir: () => 'hash-de-teste' },
        relogio,
        novoId: () => `compartilhamento-${String(++contador)}`,
      }),
    }),
    registrar: new RegistrarInteracao(interacoes, hub),
    sessoes: new RepositorioDeSessoesEmMemoria(
      { janela: 20, inatividadeMs: 15 * 60_000 },
      relogio,
    ),
    interacoes,
    historico: interacoes,
    hub,
    modeloLocal: conversador.identificador,
    apresentadorDeAutorizacao: 'negada-por-omissao',
    memoria,
    registrarFato: new RegistrarFatoPessoal(dependenciasDeMemoria),
    esquecerFato: new EsquecerFatoPessoal(dependenciasDeMemoria),
    compartilhamentos,
    rotinas: rotinasDeTeste,
    preferencias: preferenciasDeTeste,
    novoId: () => `rotina-${String(++contador)}`,
    autorizacaoPeloPainel: undefined,
    avisoDeEscuta: new AvisoDeEscuta(),
  })
}

function eventos(corpo: string): EventoDeConversa[] {
  return corpo
    .split('\n')
    .filter((linha) => linha.trim() !== '')
    .map((linha) => EventoDeConversaSchema.parse(JSON.parse(linha)))
}

test('responde NDJSON com os pedaços e um fim', async () => {
  const servidor = await servidorCom(
    new ConversadorFalso(['Produ', 'tivo, ', 'senhor.']),
  )

  const resposta = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: 'como foi seu dia?' },
  })

  assert.equal(resposta.statusCode, 200)
  assert.match(resposta.headers['content-type'] ?? '', /application\/x-ndjson/)

  const linhas = eventos(resposta.body)
  assert.deepEqual(
    linhas.filter((e) => e.tipo === 'pedaco').map((e) => e.texto),
    ['Produ', 'tivo, ', 'senhor.'],
  )

  const fim = linhas.at(-1)
  assert.equal(fim?.tipo, 'fim')
  assert.equal(fim.resposta, 'Produtivo, senhor.')
  assert.ok(fim.sessaoId.length > 0)

  await servidor.close()
})

test('o sessaoId devolvido retoma o contexto na chamada seguinte', async () => {
  const servidor = await servidorCom(new ConversadorFalso(['ok']))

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
  const servidor = await servidorCom(
    new ConversadorFalso(['Meio-dia'], new Error('conexão caiu')),
  )

  const resposta = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: 'como foi seu dia?' },
  })

  assert.equal(resposta.statusCode, 200)
  const ultimo = eventos(resposta.body).at(-1)
  assert.equal(ultimo?.tipo, 'erro')
  assert.match(ultimo.mensagem, /conexão caiu/)

  await servidor.close()
})

test('comando de dispositivo não chega ao LLM', async () => {
  // O ConversadorFalso responderia isto se fosse consultado; a ausência da
  // frase no corpo é a prova de que o domínio resolveu sozinho.
  const servidor = await servidorCom(
    new ConversadorFalso(['O LLM NAO DEVIA FALAR']),
  )

  const resposta = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: 'acenda a luz da cozinha' },
  })

  const linhas = eventos(resposta.body)
  const fim = linhas.at(-1)
  assert.equal(fim?.tipo, 'fim')
  assert.equal(fim.intencao, 'comando')
  assert.doesNotMatch(fim.resposta, /LLM NAO DEVIA FALAR/)
  assert.match(fim.resposta, /Luz ligada, senhor/)
  assert.ok(fim.etapasMs.execucao !== undefined)

  await servidor.close()
})

test('conversa continua indo para o LLM', async () => {
  const servidor = await servidorCom(
    new ConversadorFalso(['Produtivo, senhor.']),
  )

  const resposta = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: 'como foi seu dia?' },
  })

  const fim = eventos(resposta.body).at(-1)
  assert.equal(fim?.tipo, 'fim')
  assert.equal(fim.intencao, 'conversa')
  assert.equal(fim.resposta, 'Produtivo, senhor.')

  await servidor.close()
})

test('confiança baixa do STT pede repetição sem tocar na casa', async () => {
  const servidor = await servidorCom(new ConversadorFalso(['nunca']))

  const resposta = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: 'acenda a luz da cozinha', confianca: 0.1 },
  })

  const fim = eventos(resposta.body).at(-1)
  assert.equal(fim?.tipo, 'fim')
  assert.equal(fim.intencao, 'pedir_repeticao')

  await servidor.close()
})

test('devolve a origem que pediu, não uma fixa', async () => {
  const servidor = await servidorCom(new ConversadorFalso(['ok']))

  for (const origem of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
    const resposta = await servidor.inject({
      method: 'GET',
      url: '/saude',
      headers: { origin: origem },
    })
    assert.equal(resposta.headers['access-control-allow-origin'], origem)
  }

  // Origem desconhecida não ganha o cabeçalho — o navegador é quem bloqueia,
  // mas não faz sentido convidar.
  const estranha = await servidor.inject({
    method: 'GET',
    url: '/saude',
    headers: { origin: 'http://exemplo.invalido' },
  })
  assert.equal(estranha.headers['access-control-allow-origin'], undefined)

  await servidor.close()
})

test('o preflight anuncia DELETE, senão apagar e esquecer não saem do navegador', async () => {
  const servidor = await servidorCom(new ConversadorFalso(['ok']))

  // O navegador manda este OPTIONS antes de qualquer DELETE. Se o método não
  // estiver na lista, ele bloqueia **antes** de a requisição sair — e o
  // sintoma é botão que não faz nada, sem erro no servidor nem no console da
  // API. Foi assim que "apagar frase" e "esquecer" ficaram quebrados.
  const preflight = await servidor.inject({
    method: 'OPTIONS',
    url: '/rotinas/qualquer-id',
    headers: {
      origin: 'http://127.0.0.1:5173',
      'access-control-request-method': 'DELETE',
    },
  })

  assert.equal(preflight.statusCode, 204)
  const permitidos = String(
    preflight.headers['access-control-allow-methods'],
  ).split(',')
  for (const metodo of ['GET', 'POST', 'DELETE', 'OPTIONS']) {
    assert.ok(
      permitidos.includes(metodo),
      `${metodo} precisa estar em access-control-allow-methods`,
    )
  }

  await servidor.close()
})

test('o preflight autoriza `authorization`, senão toda chamada com token falha', async () => {
  const servidor = await servidorCom(new ConversadorFalso(['ok']))

  // Cabeçalho fora da lista de "simples" faz o navegador mandar este OPTIONS
  // antes. Recusado, ele vira "Failed to fetch" sem mencionar CORS — e o
  // WebSocket continua funcionando, porque não tem preflight. Foi essa
  // assimetria que escondeu a causa por uma rodada inteira.
  const preflight = await servidor.inject({
    method: 'OPTIONS',
    url: '/diagnostico',
    headers: {
      origin: 'http://127.0.0.1:5173',
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization',
    },
  })

  assert.equal(preflight.statusCode, 204)
  assert.match(
    String(preflight.headers['access-control-allow-headers']),
    /authorization/,
  )

  await servidor.close()
})

test('texto vazio é recusado antes de chegar ao LLM', async () => {
  const servidor = await servidorCom(new ConversadorFalso(['nunca']))

  const resposta = await servidor.inject({
    method: 'POST',
    url: '/conversar',
    payload: { texto: '   ' },
  })

  assert.notEqual(resposta.statusCode, 200)
  await servidor.close()
})
