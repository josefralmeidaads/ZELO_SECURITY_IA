import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { AvisadorDeEscuta } from '../../domain/ports/avisador-de-escuta.js'
import {
  ProgramaEsperandoSalvar,
  type ControladorDoComputador,
} from '../../domain/ports/controlador-do-computador.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import { aplicativo } from '../../domain/value-objects/aplicativo.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { ProcessarEnunciado, type Desfecho } from './processar-enunciado.js'

/**
 * O que o agente disse — e a garantia de que ele disse algo.
 *
 * Todo caso aqui termina em fala do domínio: um desfecho `conversar` já seria
 * a falha, porque significa que a frase escapou para o LLM.
 */
function falado(desfecho: Desfecho): string {
  assert.equal(desfecho.tipo, 'responder')
  return desfecho.texto
}

/**
 * O impasse do bloco de notas, ponta a ponta.
 *
 * Veio de uso real: fechar com texto não salvo travava a conversa inteira. O
 * agente relatava a caixa de diálogo corretamente, e a partir daí não existia
 * frase que a resolvesse — "fechar sem salvar" caía em conversa, era digitada
 * dentro do próprio diálogo, e o modelo terminava anunciando um fechamento que
 * não aconteceu.
 */

const BLOCO = aplicativo('bloco de notas')

class RelogioAjustavel implements Relogio {
  #instante = new Date('2026-08-12T10:00:00.000Z')

  agora(): Date {
    return this.#instante
  }

  avancar(segundos: number): void {
    this.#instante = new Date(this.#instante.getTime() + segundos * 1_000)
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

/** Um bloco de notas de mentira, com ou sem texto pendente de salvar. */
class ComputadorDeTeste implements ControladorDoComputador {
  readonly chamadas: string[] = []
  aberto = true

  constructor(private textoNaoSalvo: boolean) {}

  permitidos(): readonly [typeof BLOCO] {
    return [BLOCO]
  }

  aprender(): typeof BLOCO {
    throw new Error('não deveria aprender programa aqui')
  }

  abrir(): Promise<void> {
    this.chamadas.push('abrir')
    this.aberto = true
    return Promise.resolve()
  }

  fechar(): Promise<void> {
    this.chamadas.push('fechar')
    // O `taskkill` educado: com texto pendente, o programa pergunta e fica.
    if (this.textoNaoSalvo) {
      return Promise.reject(new ProgramaEsperandoSalvar(BLOCO.nome))
    }
    this.aberto = false
    return Promise.resolve()
  }

  fecharDescartando(): Promise<void> {
    this.chamadas.push('fecharDescartando')
    this.textoNaoSalvo = false
    this.aberto = false
    return Promise.resolve()
  }

  digitar(): Promise<void> {
    this.chamadas.push('digitar')
    return Promise.resolve()
  }

  salvar(): Promise<void> {
    this.chamadas.push('salvar')
    // Salvou: o proximo `fechar` passa, como no programa de verdade.
    this.textoNaoSalvo = false
    return Promise.resolve()
  }

  desligar(): Promise<void> {
    return Promise.resolve()
  }

  cancelarDesligamento(): Promise<void> {
    return Promise.resolve()
  }

  get podeDesligar(): boolean {
    return false
  }
}

class EscutaDeTeste implements AvisadorDeEscuta {
  readonly avisos: boolean[] = []

  ditando(ligado: boolean): void {
    this.avisos.push(ligado)
  }
}

function montar(textoNaoSalvo = true) {
  const computador = new ComputadorDeTeste(textoNaoSalvo)
  const escuta = new EscutaDeTeste()
  const relogio = new RelogioAjustavel()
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
    escuta,
    relogio,
    novoId: () => `interacao-${String(++contador)}`,
  })

  const dizer = (texto: string) =>
    processar.executar('sessao-1', Enunciado.de(texto))

  return { dizer, computador, escuta, relogio }
}

test('fechar com texto não salvo oferece a saída, em vez de só relatar', async () => {
  const { dizer } = montar()

  const desfecho = await dizer('feche o bloco de notas')

  const resposta = falado(desfecho)
  assert.match(resposta, /não foi salvo/)
  // O relato sozinho era o defeito: verdadeiro, e sem saída nenhuma.
  assert.match(resposta, /sem salvar/)
})

test('"sem salvar" no turno seguinte fecha de verdade', async () => {
  const { dizer, computador } = montar()

  await dizer('feche o bloco de notas')
  const desfecho = await dizer('sem salvar')

  assert.deepEqual(computador.chamadas, ['fechar', 'fecharDescartando'])
  assert.equal(computador.aberto, false)
  assert.match(falado(desfecho), /fechado sem salvar/i)
})

test('o ditado morre quando a caixa de diálogo aparece', async () => {
  // A metade que faltava. Com o modo ligado, a frase seguinte não vai para o
  // documento — vai para dentro do diálogo, onde o campo em foco é o nome do
  // arquivo. Foi assim que "fechar sem salvar" virou nome de arquivo.
  const { dizer, computador, escuta } = montar()

  await dizer('escreva no bloco de notas')
  assert.deepEqual(escuta.avisos, [true])

  await dizer('feche o bloco de notas')
  assert.deepEqual(escuta.avisos, [true, false])

  // E a frase que resolve o impasse não pode ser digitada em lugar nenhum.
  await dizer('sem salvar')
  assert.equal(computador.chamadas.filter((c) => c === 'digitar').length, 0)
})

test('"salve e feche" salva antes de fechar, e nessa ordem', async () => {
  // A terceira saída, e a que a maior parte das pessoas quer. Até a segunda
  // versão o agente só sabia oferecer descartar ou desistir.
  const { dizer, computador } = montar()

  await dizer('feche o bloco de notas')
  const desfecho = await dizer('salve e feche')

  assert.deepEqual(computador.chamadas, ['fechar', 'salvar', 'fechar'])
  assert.equal(computador.aberto, false)
  assert.match(falado(desfecho), /salvo e fechado/i)
})

test('salvar que não resolve devolve o impasse, sem dizer que fechou', async () => {
  // O caso do documento sem nome: o Ctrl+S abre um diálogo pedindo um, e nome
  // de arquivo é coisa que este agente não inventa por conta própria.
  const { dizer, computador } = montar()
  computador.salvar = () => Promise.resolve() // salvou nada

  await dizer('feche o bloco de notas')
  const desfecho = await dizer('salve e feche')

  assert.equal(computador.aberto, true)
  assert.doesNotMatch(falado(desfecho), /salvo e fechado/i)
  assert.match(falado(desfecho), /continua aberto/i)
})

test('"deixe aberto" desiste, e não toca no programa', async () => {
  const { dizer, computador } = montar()

  await dizer('feche o bloco de notas')
  const desfecho = await dizer('deixe aberto')

  assert.deepEqual(computador.chamadas, ['fechar'])
  assert.equal(computador.aberto, true)
  assert.match(falado(desfecho), /aberto/)
})

test('"sem salvar" sem nada pendente não vira conversa', async () => {
  // O caminho pelo qual o modelo anunciou um fechamento que não houve. A
  // resposta pode ser "não há nada" — o que ela não pode é ser inventada.
  const { dizer, computador } = montar()

  const desfecho = await dizer('sem salvar')

  assert.match(falado(desfecho), /nada esperando/)
  assert.deepEqual(computador.chamadas, [])
})

test('o descarte expira — diálogo de dez minutos atrás já foi resolvido no mouse', async () => {
  const { dizer, computador, relogio } = montar()

  await dizer('feche o bloco de notas')
  relogio.avancar(60)
  const desfecho = await dizer('sem salvar')

  assert.match(falado(desfecho), /nada esperando/)
  assert.deepEqual(computador.chamadas, ['fechar'])
})

test('fechamento normal não deixa pendência para trás', async () => {
  const { dizer, computador } = montar(false)

  await dizer('feche o bloco de notas')
  const desfecho = await dizer('sem salvar')

  assert.deepEqual(computador.chamadas, ['fechar'])
  assert.match(falado(desfecho), /nada esperando/)
})
