import assert from 'node:assert/strict'
import { test } from 'node:test'

import { FatoPessoal } from '../../domain/entities/fato-pessoal.js'
import type {
  ApresentadorDeAutorizacao,
  PedidoDeAutorizacao,
  Veredicto,
} from '../../domain/ports/apresentador-de-autorizacao.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import type { Compartilhamento } from '../../domain/entities/compartilhamento.js'
import type { RepositorioDeCompartilhamentos } from '../../domain/ports/repositorio-de-compartilhamentos.js'
import { AutorizarCompartilhamento } from './autorizar-compartilhamento.js'

const AGORA = new Date('2026-08-10T12:00:00.000Z')

class RelogioFalso implements Relogio {
  agora(): Date {
    return AGORA
  }
}

/**
 * Dublês locais, e não os adapters de infraestrutura: caso de uso depende de
 * port, nunca de implementação — o dependency-cruiser reprova o contrário. O
 * comportamento do `AutorizacaoNegadaPorOmissao` é testado ao lado dele.
 */
class CompartilhamentosDeTeste implements RepositorioDeCompartilhamentos {
  readonly registros: Compartilhamento[] = []

  guardar(compartilhamento: Compartilhamento): Promise<void> {
    this.registros.unshift(compartilhamento)
    return Promise.resolve()
  }

  listar(limite: number): Promise<readonly Compartilhamento[]> {
    return Promise.resolve(this.registros.slice(0, limite))
  }

  descartarConteudoDoFato(fatoId: string): Promise<number> {
    let apagados = 0
    for (const registro of this.registros) {
      if (registro.contemFato(fatoId) && registro.payload !== undefined) {
        registro.descartarConteudo()
        apagados += 1
      }
    }
    return Promise.resolve(apagados)
  }

  descartarConteudoVencido(agora: Date): Promise<number> {
    let apagados = 0
    for (const registro of this.registros) {
      if (registro.venceuEm(agora) && registro.payload !== undefined) {
        registro.descartarConteudo()
        apagados += 1
      }
    }
    return Promise.resolve(apagados)
  }
}

/** Espelha o padrão de D1 sem importar o adapter. */
class NegaSempre implements ApresentadorDeAutorizacao {
  readonly identificador = 'nega-sempre'

  solicitar(): Promise<Veredicto> {
    return Promise.resolve({
      concedida: false,
      motivo: 'sem_superficie_de_consentimento',
    })
  }
}

class ApresentadorFalso implements ApresentadorDeAutorizacao {
  readonly identificador = 'falso'
  pedidos: PedidoDeAutorizacao[] = []

  constructor(private readonly resposta: Veredicto) {}

  solicitar(pedido: PedidoDeAutorizacao): Promise<Veredicto> {
    this.pedidos.push(pedido)
    return Promise.resolve(this.resposta)
  }
}

const FATO = FatoPessoal.de({
  id: 'fato-1',
  texto: 'meu aniversário é 3 de maio',
  origem: 'dito',
  sensibilidade: 'alta',
  registradoEm: AGORA,
})

function montar(apresentador: ApresentadorDeAutorizacao) {
  const compartilhamentos = new CompartilhamentosDeTeste()
  let contador = 0
  const autorizar = new AutorizarCompartilhamento({
    apresentador,
    compartilhamentos,
    resumidor: { resumir: (payload) => `hash(${String(payload.length)})` },
    relogio: new RelogioFalso(),
    novoId: () => `compartilhamento-${String(++contador)}`,
  })
  return { autorizar, compartilhamentos }
}

test('destino local não pergunta nada — nada sai da máquina', async () => {
  const apresentador = new ApresentadorFalso({ concedida: true, motivo: 'x' })
  const { autorizar, compartilhamentos } = montar(apresentador)

  const veredicto = await autorizar.autorizar({
    interacaoId: 'i-1',
    destino: 'local',
    fatos: [FATO],
    payload: 'qualquer coisa',
  })

  assert.equal(veredicto.concedida, true)
  assert.equal(apresentador.pedidos.length, 0)
  assert.equal((await compartilhamentos.listar(10)).length, 0)
})

test('nuvem sem fato pessoal passa direto e não vira registro', async () => {
  // A mitigação de planejamento.md: é ela que impede a autorização de virar
  // fadiga. Registrar isso encheria a auditoria de eventos sem dado pessoal.
  const apresentador = new ApresentadorFalso({ concedida: true, motivo: 'x' })
  const { autorizar, compartilhamentos } = montar(apresentador)

  const veredicto = await autorizar.autorizar({
    interacaoId: 'i-1',
    destino: 'nuvem',
    fatos: [],
    payload: 'Pergunta: como foi seu dia?',
  })

  assert.equal(veredicto.concedida, true)
  assert.equal(apresentador.pedidos.length, 0)
  assert.equal((await compartilhamentos.listar(10)).length, 0)
})

test('nuvem COM fato pessoal sempre pergunta antes', async () => {
  // A regra 4 é inegociável.
  const apresentador = new ApresentadorFalso({ concedida: true, motivo: 'sim' })
  const { autorizar } = montar(apresentador)

  await autorizar.autorizar({
    interacaoId: 'i-1',
    destino: 'nuvem',
    fatos: [FATO],
    payload: 'Pergunta: quando é meu aniversário?',
  })

  assert.equal(apresentador.pedidos.length, 1)
  // O payload exato vai para a tela — não um resumo.
  assert.match(apresentador.pedidos[0]?.payload ?? '', /aniversário/)
})

test('D4: concedida guarda o payload e marca expiração de 30 dias', async () => {
  const { autorizar, compartilhamentos } = montar(
    new ApresentadorFalso({ concedida: true, motivo: 'autorizado' }),
  )

  await autorizar.autorizar({
    interacaoId: 'i-1',
    destino: 'nuvem',
    fatos: [FATO],
    payload: 'conteúdo autorizado',
  })

  const registro = (await compartilhamentos.listar(10))[0]
  assert.ok(registro)
  assert.equal(registro.veredito, 'concedida')
  assert.equal(registro.payload, 'conteúdo autorizado')
  assert.equal(
    registro.expiraEm?.toISOString(),
    new Date('2026-09-09T12:00:00.000Z').toISOString(),
  )
})

test('D4: negada NUNCA guarda conteúdo', async () => {
  // "Guardar o texto de algo que o usuário recusou enviar é o pior resultado
  // possível."
  const { autorizar, compartilhamentos } = montar(
    new ApresentadorFalso({ concedida: false, motivo: 'negado no painel' }),
  )

  await autorizar.autorizar({
    interacaoId: 'i-1',
    destino: 'nuvem',
    fatos: [FATO],
    payload: 'ISTO NAO PODE SER GUARDADO',
  })

  const registro = (await compartilhamentos.listar(10))[0]
  assert.ok(registro)
  assert.equal(registro.veredito, 'negada')
  assert.equal(registro.payload, undefined)
  assert.equal(registro.expiraEm, undefined)
  // O evento sobrevive: destino, veredito, nomes dos fatos e hash.
  assert.deepEqual(registro.nomesDosFatos, ['meu aniversário é 3 de maio'])
  assert.ok(registro.hashDoPayload.length > 0)
})

test('apresentador que nega por omissão registra o motivo certo', async () => {
  const { autorizar, compartilhamentos } = montar(new NegaSempre())

  const veredicto = await autorizar.autorizar({
    interacaoId: 'i-1',
    destino: 'nuvem',
    fatos: [FATO],
    payload: 'nada disso sai',
  })

  assert.equal(veredicto.concedida, false)
  // "o usuário disse não" e "não havia como perguntar" são problemas
  // diferentes, e o histórico precisa separá-los.
  const registro = (await compartilhamentos.listar(10))[0]
  assert.ok(registro)
  assert.equal(registro.veredito, 'sem_superficie_de_consentimento')
  assert.equal(registro.payload, undefined)
})

test('esquecer o fato apaga o payload e preserva o evento', async () => {
  const { autorizar, compartilhamentos } = montar(
    new ApresentadorFalso({ concedida: true, motivo: 'autorizado' }),
  )

  await autorizar.autorizar({
    interacaoId: 'i-1',
    destino: 'nuvem',
    fatos: [FATO],
    payload: 'conteúdo autorizado',
  })

  const apagados = await compartilhamentos.descartarConteudoDoFato('fato-1')
  assert.equal(apagados, 1)

  const registro = (await compartilhamentos.listar(10))[0]
  assert.ok(registro)
  assert.equal(registro.payload, undefined)
  // A trilha de auditoria sobrevive; o dado, não.
  assert.equal(registro.veredito, 'concedida')
  assert.deepEqual(registro.nomesDosFatos, ['meu aniversário é 3 de maio'])
})
