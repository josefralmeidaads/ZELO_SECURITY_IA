import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CentralNaoConfirmou } from '../../domain/errors/central-nao-confirmou.js'
import { CentralRecusouOComando } from '../../domain/errors/central-recusou-o-comando.js'
import type {
  CentralDeAlarme,
  ConversaComACentral,
  EstadoDaCentral,
} from '../../domain/ports/central-de-alarme.js'
import { ComandarAlarme } from './comandar-alarme.js'

/**
 * Uma central de mentira com as regras da de verdade: não arma com setor
 * aberto que não esteja anulado, a anulação cai no desarme, e ela anota o
 * que lhe pediram e quantas conversas abriu e fechou.
 */
class CentralFalsa implements CentralDeAlarme {
  armada: boolean
  /** Os setores abertos a cada leitura: a última lista vale dali em diante. */
  abertosPorLeitura: number[][] = [[]]
  /** Aberto de verdade no instante do armar, apareça ou não na leitura. */
  abertosAoArmar: number[] | undefined
  anulados: number[] = []
  /** Quantos "armar" seguidos ela recusa com tudo anulado, como a de verdade. */
  recusasGratuitas = 0
  /** Aceita o comando e não muda de estado. */
  surda = false
  /** A recusa a qualquer comando, quando o teste quer uma. */
  recusa: CentralRecusouOComando | undefined
  podeAnular = true
  readonly pedidos: string[] = []
  abertas = 0
  fechadas = 0
  #leituras = 0

  constructor(armada = false) {
    this.armada = armada
  }

  async conversar<T>(
    conversa: (central: ConversaComACentral) => Promise<T>,
  ): Promise<T> {
    this.abertas += 1
    try {
      return await conversa({
        ler: () => Promise.resolve(this.#ler()),
        armar: () => this.#armar(),
        desarmar: () => this.#desarmar(),
        anular: (setores) => this.#anular(setores),
      })
    } finally {
      this.fechadas += 1
    }
  }

  #abertos(): number[] {
    return (
      this.abertosPorLeitura[
        Math.min(this.#leituras, this.abertosPorLeitura.length) - 1
      ] ?? []
    )
  }

  #ler(): EstadoDaCentral {
    this.pedidos.push('ler')
    this.#leituras += 1
    return {
      armada: this.armada,
      setoresAbertos: this.#abertos(),
      setoresAnulados: [...this.anulados],
    }
  }

  #armar(): Promise<void> {
    this.pedidos.push('armar')
    if (this.recusa !== undefined) return Promise.reject(this.recusa)
    const abertos = this.abertosAoArmar ?? this.#abertos()
    if (
      abertos.some((setor) => !this.anulados.includes(setor)) ||
      this.recusasGratuitas-- > 0
    ) {
      return Promise.reject(new CentralRecusouOComando('setores_abertos', 0xe4))
    }
    if (!this.surda) this.armada = true
    return Promise.resolve()
  }

  #desarmar(): Promise<void> {
    this.pedidos.push('desarmar')
    if (this.recusa !== undefined) return Promise.reject(this.recusa)
    if (!this.surda) {
      this.armada = false
      this.anulados = []
    }
    return Promise.resolve()
  }

  #anular(setores: readonly number[]): Promise<void> {
    this.pedidos.push(`anular ${setores.join(',')}`)
    if (!this.podeAnular) {
      return Promise.reject(
        new CentralRecusouOComando('sem_permissao_de_anular', 0xe6),
      )
    }
    this.anulados = [...setores]
    return Promise.resolve()
  }
}

function alarme(central: CentralDeAlarme, leituras = 4): ComandarAlarme {
  return new ComandarAlarme({
    central,
    leituras,
    esperar: () => Promise.resolve(),
  })
}

test('armar com tudo fechado: manda o comando e devolve o que a central confirmou', async () => {
  const central = new CentralFalsa()

  const estado = await alarme(central).executar('armar')

  assert.deepEqual(estado, {
    armada: true,
    setoresAbertos: [],
    setoresAnulados: [],
  })
  assert.deepEqual(central.pedidos, ['ler', 'armar', 'ler'])
})

test('armar forçado: setor aberto é anulado antes, e volta na lista', async () => {
  const central = new CentralFalsa()
  central.abertosPorLeitura = [[1, 9]]

  const estado = await alarme(central).executar('armar')

  assert.equal(estado.armada, true)
  assert.deepEqual(estado.setoresAnulados, [1, 9])
  assert.deepEqual(central.pedidos, ['ler', 'anular 1,9', 'armar', 'ler'])
})

test('sensor que pisca: fechado na leitura, aberto no armar — lê de novo e anula', async () => {
  const central = new CentralFalsa()
  // A primeira leitura vê tudo fechado; a seguinte pega o setor 1 aberto.
  central.abertosPorLeitura = [[], [1]]
  central.abertosAoArmar = [1]

  const estado = await alarme(central).executar('armar')

  assert.equal(estado.armada, true)
  assert.deepEqual(estado.setoresAnulados, [1])
  assert.deepEqual(central.pedidos, [
    'ler',
    'armar',
    'ler',
    'anular 1',
    'armar',
    'ler',
  ])
})

test('anular soma ao que a central já tinha anulado, sem devolver setor à guarda', async () => {
  const central = new CentralFalsa()
  central.anulados = [5]
  central.abertosPorLeitura = [[2]]

  const estado = await alarme(central).executar('armar')

  assert.deepEqual(estado.setoresAnulados, [2, 5])
  assert.ok(central.pedidos.includes('anular 2,5'))
})

test('o setor só pisca de vez em quando: vigia a central até ele aparecer', async () => {
  const central = new CentralFalsa()
  // Como a central de verdade: recusa o tempo todo, e o setor 1 só aparece
  // aberto na sétima leitura.
  central.abertosPorLeitura = [[], [], [], [], [], [], [1], []]
  central.abertosAoArmar = [1]

  const estado = await alarme(central).executar('armar')

  assert.equal(estado.armada, true)
  assert.deepEqual(estado.setoresAnulados, [1])
  assert.deepEqual(
    central.pedidos.filter((pedido) => pedido !== 'ler'),
    ['armar', 'anular 1', 'armar'],
  )
})

test('dois setores piscando, um depois do outro: soma os dois', async () => {
  const central = new CentralFalsa()
  central.abertosPorLeitura = [[], [], [1], [], [], [4], []]
  central.abertosAoArmar = [1, 4]

  const estado = await alarme(central).executar('armar')

  assert.deepEqual(estado.setoresAnulados, [1, 4])
  assert.deepEqual(
    central.pedidos.filter((pedido) => pedido !== 'ler'),
    ['armar', 'anular 1', 'armar', 'anular 1,4', 'armar'],
  )
})

test('armar recusado logo depois de anular: tenta de novo sem setor novo', async () => {
  const central = new CentralFalsa()
  central.abertosPorLeitura = [[1], []]
  central.abertosAoArmar = [1]
  central.recusasGratuitas = 1

  const estado = await new ComandarAlarme({
    central,
    leiturasDeVigia: 2,
    esperar: () => Promise.resolve(),
  }).executar('armar')

  assert.equal(estado.armada, true)
  assert.deepEqual(estado.setoresAnulados, [1])
  assert.deepEqual(
    central.pedidos.filter((pedido) => pedido !== 'ler'),
    ['anular 1', 'armar', 'anular 1', 'armar'],
  )
})

test('não armou depois de todas as tentativas: desiste e desfaz a anulação', async () => {
  const central = new CentralFalsa()
  central.anulados = [7]
  central.abertosPorLeitura = [[1]]
  // Um setor que a leitura nunca mostra segura o armar.
  central.abertosAoArmar = [1, 3]

  await assert.rejects(
    new ComandarAlarme({
      central,
      tentativasDeArmar: 3,
      leiturasDeVigia: 2,
      esperar: () => Promise.resolve(),
    }).executar('armar'),
    (erro: unknown) =>
      erro instanceof CentralRecusouOComando &&
      erro.motivo === 'setores_abertos',
  )
  assert.deepEqual(
    central.pedidos.filter((pedido) => pedido !== 'ler'),
    [
      'anular 1,7',
      'armar',
      'anular 1,7',
      'armar',
      'anular 1,7',
      'armar',
      // O que já estava anulado antes continua; o setor 1 volta à guarda.
      'anular 7',
    ],
  )
  assert.equal(central.armada, false)
  assert.deepEqual(central.anulados, [7])
})

test('nada aberto na leitura e a central recusa: desiste sem anular nada', async () => {
  const central = new CentralFalsa()
  central.abertosAoArmar = [3]

  await assert.rejects(
    new ComandarAlarme({
      central,
      tentativasDeArmar: 2,
      leiturasDeVigia: 2,
      esperar: () => Promise.resolve(),
    }).executar('armar'),
    CentralRecusouOComando,
  )
  assert.ok(central.pedidos.every((pedido) => !pedido.startsWith('anular')))
  assert.equal(central.pedidos.filter((pedido) => pedido === 'armar').length, 2)
})

test('senha sem permissão de anular: a recusa chega com o motivo', async () => {
  const central = new CentralFalsa()
  central.abertosPorLeitura = [[1]]
  central.podeAnular = false

  await assert.rejects(
    alarme(central).executar('armar'),
    (erro: unknown) =>
      erro instanceof CentralRecusouOComando &&
      erro.motivo === 'sem_permissao_de_anular',
  )
  assert.equal(central.armada, false)
})

test('armar com ela já armada: o comando sai mesmo assim', async () => {
  const central = new CentralFalsa(true)

  const estado = await alarme(central).executar('armar')

  assert.equal(estado.armada, true)
  assert.deepEqual(central.pedidos, ['ler', 'armar', 'ler'])
})

test('armar recusado porque já estava armada: vale o que foi pedido', async () => {
  const central = new CentralFalsa(true)
  central.recusa = new CentralRecusouOComando('outro', 0xe2)

  const estado = await alarme(central).executar('armar')

  assert.equal(estado.armada, true)
})

test('desarmar: o comando sai sempre, e a anulação cai junto', async () => {
  const central = new CentralFalsa(true)
  central.anulados = [1]

  const estado = await alarme(central).executar('desarmar')

  assert.deepEqual(estado, {
    armada: false,
    setoresAbertos: [],
    setoresAnulados: [],
  })
  assert.deepEqual(central.pedidos, ['ler', 'desarmar', 'ler'])
})

test('desarmar com a leitura dizendo "desarmada": manda do mesmo jeito', async () => {
  const central = new CentralFalsa(false)

  const estado = await alarme(central).executar('desarmar')

  assert.equal(estado.armada, false)
  assert.deepEqual(central.pedidos, ['ler', 'desarmar', 'ler'])
})

test('desarme recusado com a central ainda armada: a recusa chega a quem pediu', async () => {
  const recusa = new CentralRecusouOComando('sem_permissao', 0xe7)
  const central = new CentralFalsa(true)
  central.recusa = recusa

  await assert.rejects(alarme(central).executar('desarmar'), recusa)
  assert.deepEqual(central.pedidos, ['ler', 'desarmar', 'ler'])
})

test('aceitou e não mudou: CentralNaoConfirmou, nunca "armada" por conta própria', async () => {
  const central = new CentralFalsa()
  central.surda = true

  await assert.rejects(
    alarme(central, 3).executar('armar'),
    CentralNaoConfirmou,
  )
  assert.deepEqual(central.pedidos, ['ler', 'armar', 'ler', 'ler', 'ler'])
})

test('a conversa fecha com erro ou sem', async () => {
  const central = new CentralFalsa()
  central.surda = true

  await assert.rejects(alarme(central, 1).executar('armar'))
  await alarme(central).ler()

  assert.equal(central.abertas, 2)
  assert.equal(central.fechadas, 2)
})
