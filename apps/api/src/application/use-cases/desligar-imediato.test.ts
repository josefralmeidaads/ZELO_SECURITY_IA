import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { ControladorDoComputador } from '../../domain/ports/controlador-do-computador.js'
import type { InterpretadorDeCapacidades } from '../../domain/ports/interpretador-de-capacidades.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import type { ChamadaDeCapacidade } from '../../domain/value-objects/capacidade.js'
import {
  aplicativo,
  type Aplicativo,
} from '../../domain/value-objects/aplicativo.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'
import { ProcessarEnunciado, type Desfecho } from './processar-enunciado.js'

/**
 * Desligar sem confirmação — pedido do Jose em 2026-08-12.
 *
 * Cai a trava 2 de D28. O que este arquivo protege é o que **não** cai junto:
 * a permissão no `.env`, a contagem cancelável, e — a mais importante — o
 * classificador continuar precisando de confirmação mesmo assim.
 */

class RelogioFalso implements Relogio {
  agora(): Date {
    return new Date('2026-08-12T12:00:00.000Z')
  }
}

class CasaVazia implements ControladorDeDispositivos {
  listar(): Promise<never[]> {
    return Promise.resolve([])
  }

  aplicar(): Promise<EstadoDoDispositivo> {
    return Promise.resolve(EstadoDoDispositivo.desligado())
  }
}

class ComputadorDeTeste implements ControladorDoComputador {
  readonly desligamentos: number[] = []
  cancelamentos = 0

  permitidos(): readonly Aplicativo[] {
    return []
  }

  aprender(nome: string): Aplicativo {
    return aplicativo(nome)
  }

  abrir(): Promise<void> {
    return Promise.resolve()
  }

  fechar(): Promise<void> {
    return Promise.resolve()
  }

  fecharDescartando(): Promise<void> {
    return Promise.resolve()
  }

  salvar(): Promise<void> {
    return Promise.resolve()
  }

  digitar(): Promise<void> {
    return Promise.resolve()
  }

  desligar(segundos: number): Promise<void> {
    this.desligamentos.push(segundos)
    return Promise.resolve()
  }

  cancelarDesligamento(): Promise<void> {
    this.cancelamentos += 1
    return Promise.resolve()
  }

  get podeDesligar(): boolean {
    return true
  }
}

function falado(desfecho: Desfecho): string {
  assert.equal(desfecho.tipo, 'responder')
  return desfecho.texto
}

function montar(opcoes: {
  exigirConfirmacao: boolean
  segundos?: number
  doModelo?: ChamadaDeCapacidade
}) {
  const computador = new ComputadorDeTeste()
  const interpretador: InterpretadorDeCapacidades = {
    interpretar: () => Promise.resolve(opcoes.doModelo),
  }
  let contador = 0

  const processar = new ProcessarEnunciado({
    resolvedor: new ResolvedorDeIntencao(0.5),
    controlador: new CasaVazia(),
    rotinas: {
      listar: () => Promise.resolve([]),
      guardar: () => Promise.resolve(),
      esquecer: () => Promise.resolve(false),
    },
    registrarFato: {
      executar: () => {
        throw new Error('não deveria guardar fato aqui')
      },
    },
    computador,
    interpretador,
    exigirConfirmacaoParaDesligar: opcoes.exigirConfirmacao,
    ...(opcoes.segundos === undefined
      ? {}
      : { segundosAteDesligar: opcoes.segundos }),
    relogio: new RelogioFalso(),
    novoId: () => `id-${String(++contador)}`,
  })

  const dizer = (texto: string) =>
    processar.executar('sessao-1', Enunciado.de(texto))

  return { dizer, computador }
}

test('sem confirmação, o pedido reconhecido desliga na hora', async () => {
  const { dizer, computador } = montar({
    exigirConfirmacao: false,
    segundos: 5,
  })

  const desfecho = await dizer('desligue o computador')

  assert.deepEqual(computador.desligamentos, [5])
  assert.match(falado(desfecho), /desligando/i)
  // A contagem continua sendo dita: é como o usuário sabe que dá para voltar.
  assert.match(falado(desfecho), /cancele o desligamento/i)
})

test('com confirmação, nada mudou — D28 continua valendo', async () => {
  const { dizer, computador } = montar({ exigirConfirmacao: true })

  const desfecho = await dizer('desligue o computador')

  assert.deepEqual(computador.desligamentos, [])
  assert.match(falado(desfecho), /confirmar/i)
})

test('o que veio do modelo continua exigindo confirmação, mesmo sem ela', async () => {
  /*
   * **A trava que não pode cair junto.**
   *
   * Dispensar o segundo turno é uma escolha do usuário sobre o que ele mesmo
   * disse. Sobre o que um modelo deduziu, não é — senão a trava mais forte de
   * D28 viraria a mais fácil de contornar.
   */
  const { dizer, computador } = montar({
    exigirConfirmacao: false,
    doModelo: { nome: 'desligar_computador' },
  })

  // Frase que as regras **não** reconhecem: "apague" é verbo de dispositivo e
  // "computador" não é aparelho da casa, então isto cairia em conversa. É o
  // classificador que a transforma em pedido — e por isso ela pergunta.
  const desfecho = await dizer('apague o computador')

  assert.deepEqual(computador.desligamentos, [])
  assert.match(falado(desfecho), /confirmar/i)
})

test('cancelar continua funcionando depois do desligamento imediato', async () => {
  // Sem a confirmação, esta deixa de ser redundância e vira a única chance de
  // voltar atrás depois de um wake word disparado por engano.
  const { dizer, computador } = montar({
    exigirConfirmacao: false,
    segundos: 5,
  })

  await dizer('desligue o computador')
  const desfecho = await dizer('cancele o desligamento')

  assert.equal(computador.cancelamentos, 1)
  assert.match(falado(desfecho), /cancelado/i)
})
