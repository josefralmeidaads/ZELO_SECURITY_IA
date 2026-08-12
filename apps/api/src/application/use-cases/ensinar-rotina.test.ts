import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Dispositivo } from '../../domain/entities/dispositivo.js'
import type { Rotina } from '../../domain/entities/rotina.js'
import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { RepositorioDeRotinas } from '../../domain/ports/repositorio-de-rotinas.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import type { Comando } from '../../domain/value-objects/comando.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'
import { ProcessarEnunciado, type Desfecho } from './processar-enunciado.js'

/**
 * Ensinar uma rotina falando, e ela funcionar depois.
 *
 * Até aqui rotina era coisa de painel. O que este arquivo protege é o ciclo
 * inteiro: a frase ensinada vira `Rotina` persistida, e a mesma frase dita
 * depois executa — sem o LLM em nenhum dos dois momentos.
 */

const CASA: readonly Dispositivo[] = [
  Dispositivo.de({
    id: 'luz-sala',
    nome: 'luz da sala',
    comodo: 'sala',
    tipo: 'luz',
  }),
  Dispositivo.de({
    id: 'luz-cozinha',
    nome: 'luz da cozinha',
    comodo: 'cozinha',
    tipo: 'luz',
  }),
]

class RelogioFalso implements Relogio {
  agora(): Date {
    return new Date('2026-08-12T12:00:00.000Z')
  }
}

class CasaDeTeste implements ControladorDeDispositivos {
  readonly aplicados: Comando[] = []

  listar(): Promise<Dispositivo[]> {
    return Promise.resolve([...CASA])
  }

  aplicar(comando: Comando): Promise<EstadoDoDispositivo> {
    this.aplicados.push(comando)
    return Promise.resolve(
      comando.acao === 'ligar'
        ? EstadoDoDispositivo.ligado()
        : EstadoDoDispositivo.desligado(),
    )
  }
}

/** Guarda de verdade: é o que permite ensinar num turno e disparar no outro. */
class RotinasEmMemoria implements RepositorioDeRotinas {
  readonly guardadas: Rotina[] = []

  listar(): Promise<readonly Rotina[]> {
    return Promise.resolve(this.guardadas)
  }

  guardar(rotina: Rotina): Promise<void> {
    this.guardadas.push(rotina)
    return Promise.resolve()
  }

  esquecer(): Promise<boolean> {
    return Promise.resolve(false)
  }
}

function falado(desfecho: Desfecho): string {
  assert.equal(desfecho.tipo, 'responder')
  return desfecho.texto
}

function montar() {
  const casa = new CasaDeTeste()
  const rotinas = new RotinasEmMemoria()
  let contador = 0

  const processar = new ProcessarEnunciado({
    resolvedor: new ResolvedorDeIntencao(0.5),
    controlador: casa,
    rotinas,
    registrarFato: {
      executar: () => {
        throw new Error('não deveria guardar fato aqui')
      },
    },
    relogio: new RelogioFalso(),
    novoId: () => `id-${String(++contador)}`,
  })

  const dizer = (texto: string) =>
    processar.executar('sessao-1', Enunciado.de(texto))

  return { dizer, casa, rotinas }
}

test('ensina, guarda, e repete o que guardou', async () => {
  const { dizer, rotinas } = montar()

  const desfecho = await dizer(
    'ensine que quando eu disser cinema, apague a luz da sala',
  )

  const rotina = rotinas.guardadas[0]
  assert.ok(rotina)
  assert.deepEqual(rotina.frases, ['cinema'])
  assert.deepEqual(rotina.acoes, [
    { dispositivoId: 'luz-sala', acao: 'desligar' },
  ])

  // A releitura substitui a confirmação: se o STT ouviu errado, aparece agora.
  assert.match(falado(desfecho), /cinema/)
  assert.match(falado(desfecho), /apago luz da sala/)
})

test('a rotina ensinada dispara no turno seguinte', async () => {
  // O ciclo inteiro, que é o ponto: sem isto, "aprendeu" seria só uma frase.
  const { dizer, casa } = montar()

  await dizer('ensine que quando eu disser cinema, apague a luz da sala')
  await dizer('cinema')

  assert.equal(casa.aplicados.length, 1)
  const executado = casa.aplicados[0]
  assert.ok(executado)
  assert.equal(executado.dispositivoId, 'luz-sala')
  assert.equal(executado.acao, 'desligar')
})

test('ensinar não executa o comando que está dentro da frase', async () => {
  // O risco que o verbo de ensinar existe para cobrir.
  const { dizer, casa } = montar()

  await dizer('ensine que quando eu disser cinema, apague a luz da sala')

  assert.deepEqual(casa.aplicados, [])
})

test('recusa gatilho que já significa outra coisa', async () => {
  // Uma rotina com gatilho "apague a luz" nasceria morta: o resolvedor acha o
  // verbo antes de chegar às rotinas, e o usuário passaria a semana achando
  // que ela funciona.
  const { dizer, rotinas } = montar()

  const desfecho = await dizer(
    'ensine que quando eu disser apague a luz, apague a luz da sala',
  )

  assert.deepEqual(rotinas.guardadas, [])
  assert.match(falado(desfecho), /já significa outra coisa/)
})

test('recusa gatilho que colide com rotina já ensinada', async () => {
  const { dizer, rotinas } = montar()

  await dizer('ensine que quando eu disser cinema, apague a luz da sala')
  const desfecho = await dizer(
    'ensine que quando eu disser cinema, acenda a luz da cozinha',
  )

  assert.equal(rotinas.guardadas.length, 1)
  assert.match(falado(desfecho), /já significa outra coisa/)
})

test('efeito ambíguo pede o nome do aparelho em vez de escolher', async () => {
  // apps/api/CLAUDE.md: "prefira perguntar a adivinhar". Aqui pesa mais que no
  // comando avulso — a escolha errada ficaria guardada para sempre.
  const { dizer, rotinas } = montar()

  const desfecho = await dizer(
    'ensine que quando eu disser cinema, apague a luz',
  )

  assert.deepEqual(rotinas.guardadas, [])
  assert.match(falado(desfecho), /qual aparelho/i)
})

test('efeito que o agente não sabe executar é recusado, não guardado', async () => {
  // Guardar uma rotina que não faz nada seria pior que recusar: ela ficaria na
  // lista, disparando em silêncio, e o usuário levaria semanas para notar.
  const { dizer, rotinas } = montar()

  const desfecho = await dizer('ensine que quando eu disser cinema, faça café')

  assert.deepEqual(rotinas.guardadas, [])
  assert.match(falado(desfecho), /não entendi o que fazer/i)
})

test('cômodo que não existe vira pergunta, não rotina errada', async () => {
  // "luz do porão" não nomeia aparelho nenhum e o cômodo é desconhecido —
  // sobram as duas luzes. Escolher uma aqui deixaria a escolha errada
  // guardada para sempre.
  const { dizer, rotinas } = montar()

  const desfecho = await dizer(
    'ensine que quando eu disser cinema, apague a luz do porão',
  )

  assert.deepEqual(rotinas.guardadas, [])
  assert.match(falado(desfecho), /qual aparelho/i)
})

test('rotina de fala guarda a resposta e a diz depois', async () => {
  const { dizer, rotinas, casa } = montar()

  await dizer(
    'ensine que quando eu disser bom dia, responda que hoje vai chover',
  )
  assert.equal(rotinas.guardadas[0]?.resposta, 'hoje vai chover')

  const desfecho = await dizer('bom dia')
  assert.match(falado(desfecho), /hoje vai chover/)
  assert.deepEqual(casa.aplicados, [])
})
