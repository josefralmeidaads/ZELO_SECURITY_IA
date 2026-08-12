import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type {
  LocalizadorDePrograma,
  ProgramaEncontrado,
  RepositorioDeAplicativos,
} from '../../domain/ports/localizador-de-programa.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import type { ControladorDoComputador } from '../../domain/ports/controlador-do-computador.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import {
  aplicativo,
  type Aplicativo,
} from '../../domain/value-objects/aplicativo.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'
import { ProcessarEnunciado, type Desfecho } from './processar-enunciado.js'

/**
 * "Aprenda a abrir o Spotify" — D31, passo 2.
 *
 * O que este arquivo protege é que a lista de permissão **cresça sem deixar
 * de ser lista**: o que foi aprendido passa a abrir, e o que não foi continua
 * recusado com a frase de D20.
 */

const SPOTIFY: ProgramaEncontrado = {
  nome: 'Spotify',
  executavel:
    'C:\\Users\\Jose\\AppData\\Local\\Microsoft\\WindowsApps\\Spotify.exe',
}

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

class AplicativosEmMemoria implements RepositorioDeAplicativos {
  readonly guardados: ProgramaEncontrado[] = []

  listar(): Promise<readonly ProgramaEncontrado[]> {
    return Promise.resolve(this.guardados)
  }

  guardar(programa: ProgramaEncontrado): Promise<void> {
    this.guardados.push(programa)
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

/**
 * Um controlador que só sabe manter a lista.
 *
 * Dublê e não o adapter real: caso de uso depende de port, e o
 * dependency-cruiser reprova o contrário — com razão. Que o adapter de verdade
 * cresce a lista é problema do teste dele, em `infrastructure/`.
 */
class ComputadorDeTeste implements ControladorDoComputador {
  readonly lista: Aplicativo[] = []
  readonly caminhos = new Map<string, string>()

  permitidos(): readonly Aplicativo[] {
    return this.lista
  }

  aprender(nome: string, executavel: string): Aplicativo {
    const app = aplicativo(nome)
    if (!this.lista.some((existente) => existente.chave === app.chave)) {
      this.lista.push(app)
    }
    this.caminhos.set(app.chave, executavel)
    return app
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

function montar(achados: readonly ProgramaEncontrado[]) {
  const localizadorDePrograma: LocalizadorDePrograma = {
    procurar: () => Promise.resolve(achados),
  }
  const computador = new ComputadorDeTeste()
  const aplicativos = new AplicativosEmMemoria()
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
    localizadorDePrograma,
    aplicativos,
    relogio: new RelogioFalso(),
    novoId: () => `id-${String(++contador)}`,
  })

  const dizer = (texto: string) =>
    processar.executar('sessao-1', Enunciado.de(texto))

  return { dizer, computador, aplicativos }
}

test('aprende, guarda, e lê de volta o caminho', async () => {
  const { dizer, computador, aplicativos } = montar([SPOTIFY])

  const desfecho = await dizer('aprenda a abrir o Spotify')

  assert.equal(aplicativos.guardados[0]?.executavel, SPOTIFY.executavel)
  assert.ok(computador.permitidos().some((app) => app.nome === 'Spotify'))
  // O caminho vai na fala: é o que o usuário precisa conferir, e um "guardei"
  // sozinho não mostraria o executável errado.
  assert.match(falado(desfecho), /Spotify\.exe/)
})

test('o que foi aprendido passa a abrir', async () => {
  // O ciclo que importa: o nome ensinado entra na lista de permissão e o
  // resolvedor passa a encontrá-lo.
  const { dizer, computador } = montar([SPOTIFY])

  const antes = new ResolvedorDeIntencao(0.5).resolver(
    Enunciado.de('abra o Spotify'),
    [],
    [],
    computador.permitidos(),
  )
  assert.notEqual(antes.tipo, 'abrir_programa')

  await dizer('aprenda a abrir o Spotify')

  const depois = new ResolvedorDeIntencao(0.5).resolver(
    Enunciado.de('abra o Spotify'),
    [],
    [],
    computador.permitidos(),
  )
  assert.equal(depois.tipo, 'abrir_programa')
})

test('sem o segundo passe, programa desconhecido escapa para o LLM', async () => {
  /*
   * **A fresta que D20 não fechava, e o que a fecha.**
   *
   * "Abra o Spotify" antes de ensinar não casa com a lista de permissão nem
   * com `PALAVRAS_DE_PROGRAMA` — que é vocabulário fixo. Sem casar com
   * nenhuma das duas, o pedido vira conversa, e o modelo responde que abriu.
   * D20 só recusa o que **soa** como programa.
   *
   * Aqui não há interpretador injetado, então este é o comportamento antigo,
   * preservado no teste para a diferença ficar visível. Com o segundo passe de
   * D31 ligado, o mesmo pedido vira recusa — ver `segundo-passe.test.ts`, "a
   * fresta de D20 fechou".
   */
  const { dizer } = montar([SPOTIFY])

  const desfecho = await dizer('abra o Spotify')

  assert.equal(desfecho.tipo, 'conversar')
})

test('o que não foi aprendido continua recusado', async () => {
  // D20 de pé: a lista cresceu, e continua sendo lista.
  const { dizer } = montar([SPOTIFY])

  await dizer('aprenda a abrir o Spotify')
  const desfecho = await dizer('abra o gerenciador de tarefas')

  assert.match(falado(desfecho), /não tenho permissão/i)
})

test('não achando nada, diz isso e não inventa', async () => {
  const { dizer, aplicativos } = montar([])

  const desfecho = await dizer('aprenda a abrir o Fotoshop')

  assert.deepEqual(aplicativos.guardados, [])
  assert.match(falado(desfecho), /não achei/i)
})

test('empate vira pergunta, nunca palpite', async () => {
  // Escolher entre dois nomes igualmente plausíveis deixaria o errado
  // guardado para sempre.
  const { dizer, aplicativos } = montar([
    { nome: 'Google Chrome', executavel: 'C:\\chrome.exe' },
    { nome: 'Chrome Remote Desktop', executavel: 'C:\\crd.exe' },
  ])

  const desfecho = await dizer('aprenda a abrir o Chrome')

  assert.deepEqual(aplicativos.guardados, [])
  assert.match(falado(desfecho), /mais de um/i)
  assert.match(falado(desfecho), /Google Chrome/)
})

test('o programa aprendido sobrevive ao reinício, com o apelido junto', async () => {
  // O repositório é o que faz "aprendeu" valer amanhã. Sem ele, a lista
  // voltaria ao `.env` no próximo boot e o usuário ensinaria de novo todo dia.
  //
  // O apelido vai junto pelo caso do Docker: aprendido como "Docker Desktop",
  // pedido como "Docker". Sem persistir o apelido, o reinício desfaria isso.
  const { dizer, aplicativos } = montar([
    { nome: 'Docker Desktop', executavel: 'C:\\Docker\\Docker Desktop.exe' },
  ])

  await dizer('aprenda a abrir o Docker')

  const guardado = (await aplicativos.listar())[0]
  assert.ok(guardado)
  assert.equal(guardado.nome, 'Docker Desktop')
  assert.deepEqual(guardado.apelidos, ['Docker'])
})
