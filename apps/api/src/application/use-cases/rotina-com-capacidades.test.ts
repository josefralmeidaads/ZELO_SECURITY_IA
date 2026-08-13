import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Dispositivo } from '../../domain/entities/dispositivo.js'
import type { Rotina } from '../../domain/entities/rotina.js'
import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { ControladorDoComputador } from '../../domain/ports/controlador-do-computador.js'
import {
  SERVICOS_CONHECIDOS,
  type Navegador,
  type ServicoWeb,
} from '../../domain/ports/navegador.js'
import type { InterpretadorDeCapacidades } from '../../domain/ports/interpretador-de-capacidades.js'
import type { RepositorioDeRotinas } from '../../domain/ports/repositorio-de-rotinas.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import {
  aplicativo,
  type Aplicativo,
} from '../../domain/value-objects/aplicativo.js'
import type { ChamadaDeCapacidade } from '../../domain/value-objects/capacidade.js'
import type { Comando } from '../../domain/value-objects/comando.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'
import { ProcessarEnunciado, type Desfecho } from './processar-enunciado.js'

/**
 * D31, passo 5 — a rotina passa a combinar capacidades.
 *
 * "Quando eu disser cinema, apague a luz da sala e abra o Netflix" junta o que
 * D30 fez (ensinar falando) com o que D31 abriu (programa e web). O que este
 * arquivo protege é o ciclo inteiro e, principalmente, **o que a rotina não
 * pode fazer**: guardar meia frase em silêncio, ou desligar a máquina.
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
    return new Date('2026-08-13T12:00:00.000Z')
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

/**
 * Um computador que registra o que foi mandado fazer.
 *
 * `recusar` existe para o teste da rotina que executa pela metade: é assim que
 * um programa que sumiu da máquina se comporta, e a frase precisa dizer isso.
 */
class ComputadorDeTeste implements ControladorDoComputador {
  readonly abertos: string[] = []
  readonly fechados: string[] = []
  recusar: string | undefined

  readonly #lista: Aplicativo[] = [
    aplicativo('Netflix'),
    aplicativo('Insomnia'),
    aplicativo('Docker Desktop', 'docker'),
  ]

  permitidos(): readonly Aplicativo[] {
    return this.#lista
  }

  aprender(nome: string): Aplicativo {
    const app = aplicativo(nome)
    this.#lista.push(app)
    return app
  }

  abrir(app: Aplicativo): Promise<void> {
    if (this.recusar === app.chave)
      return Promise.reject(new Error('não abriu'))
    this.abertos.push(app.nome)
    return Promise.resolve()
  }

  fechar(app: Aplicativo): Promise<void> {
    this.fechados.push(app.nome)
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
    throw new Error('rotina nenhuma deveria chegar aqui')
  }

  cancelarDesligamento(): Promise<void> {
    return Promise.resolve()
  }

  get podeDesligar(): boolean {
    return true
  }
}

class NavegadorDeTeste implements Navegador {
  readonly buscas: { servico: string; termo: string }[] = []

  buscar(servico: ServicoWeb, termo: string): Promise<void> {
    this.buscas.push({ servico: servico.nome, termo })
    return Promise.resolve()
  }

  assistir(): Promise<void> {
    return Promise.reject(new Error('sem localizador neste teste'))
  }

  servicos(): readonly ServicoWeb[] {
    return SERVICOS_CONHECIDOS
  }
}

/**
 * O segundo passe de D31, reduzido ao que este arquivo precisa dele.
 *
 * Existe porque é ele quem transforma "abra o Photoshop" em `abrir_programa`
 * com um alvo que ninguém conhece — e é essa combinação que produz a recusa
 * que ensina a saída. Sem o passe, a frase cairia em conversa e o teste
 * estaria medindo o caminho errado.
 */
class InterpretadorDeTeste implements InterpretadorDeCapacidades {
  interpretar(texto: string): Promise<ChamadaDeCapacidade | undefined> {
    const alvo = /\babra?\s+(?:o|a)\s+(.+)$/i.exec(texto.trim())?.[1]
    if (alvo === undefined) return Promise.resolve(undefined)
    return Promise.resolve({ nome: 'abrir_programa', alvo: alvo.trim() })
  }
}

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
  const computador = new ComputadorDeTeste()
  const navegador = new NavegadorDeTeste()
  let contador = 0

  const processar = new ProcessarEnunciado({
    resolvedor: new ResolvedorDeIntencao(0.5),
    controlador: casa,
    rotinas,
    computador,
    navegador,
    interpretador: new InterpretadorDeTeste(),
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

  return { dizer, casa, rotinas, computador, navegador }
}

test('uma frase ensina luz e programa na mesma rotina', async () => {
  const { dizer, rotinas } = montar()

  const desfecho = await dizer(
    'ensine que quando eu disser cinema, apague a luz da sala e abra o Netflix',
  )

  const rotina = rotinas.guardadas[0]
  assert.ok(rotina)
  assert.deepEqual(rotina.acoes, [
    { dispositivoId: 'luz-sala', acao: 'desligar' },
  ])
  assert.deepEqual(rotina.capacidades, [
    { tipo: 'programa', chave: 'netflix', nome: 'Netflix', acao: 'abrir' },
  ])

  // A releitura conta as duas metades. Repetir só uma esconderia justamente o
  // caso que este passo existe para cobrir.
  assert.match(falado(desfecho), /apago luz da sala e abro Netflix/)
})

test('a rotina combinada dispara as duas coisas no turno seguinte', async () => {
  const { dizer, casa, computador } = montar()

  await dizer(
    'ensine que quando eu disser cinema, apague a luz da sala e abra o Netflix',
  )
  const desfecho = await dizer('cinema')

  assert.equal(casa.aplicados[0]?.dispositivoId, 'luz-sala')
  assert.deepEqual(computador.abertos, ['Netflix'])
  assert.doesNotMatch(falado(desfecho), /não consegui/i)
})

test('o verbo da primeira metade vale para a segunda', async () => {
  // "abra o Insomnia e o Docker" tem um verbo só. Sem herdá-lo, a segunda
  // metade não é pedido nenhum e a rotina nasceria com metade do que se pediu.
  const { dizer, rotinas } = montar()

  await dizer(
    'ensine que quando eu disser trabalhar, abra o Insomnia e o Docker',
  )

  const rotina = rotinas.guardadas[0]
  assert.ok(rotina)
  assert.deepEqual(
    rotina.capacidades.map((c) => (c.tipo === 'programa' ? c.nome : c.tipo)),
    ['Insomnia', 'Docker Desktop'],
  )
})

test('a busca na web entra na rotina com o termo guardado', async () => {
  const { dizer, rotinas, navegador } = montar()

  await dizer(
    'ensine que quando eu disser louvor, procure no YouTube Grande é o Senhor',
  )
  await dizer('louvor')

  assert.deepEqual(rotinas.guardadas[0]?.capacidades, [
    { tipo: 'busca', servico: 'YouTube', termo: 'Grande é o Senhor' },
  ])
  assert.deepEqual(navegador.buscas, [
    { servico: 'YouTube', termo: 'Grande é o Senhor' },
  ])
})

test('programa desconhecido é recusado, e a recusa ensina a saída', async () => {
  // Guardar uma rotina que não faz nada seria pior que recusar: ela ficaria na
  // lista, disparando em silêncio.
  const { dizer, rotinas } = montar()

  const desfecho = await dizer(
    'ensine que quando eu disser jogar, abra o Photoshop',
  )

  assert.deepEqual(rotinas.guardadas, [])
  assert.match(falado(desfecho), /aprenda a abrir/i)
})

test('a metade que não resolve derruba a rotina inteira', async () => {
  // Meia rotina guardada em silêncio é o defeito que a divisão por "e" existe
  // para não ter: o usuário só descobriria no dia em que o Photoshop não
  // abrisse.
  const { dizer, rotinas } = montar()

  await dizer(
    'ensine que quando eu disser cinema, apague a luz da sala e abra o Photoshop',
  )

  assert.deepEqual(rotinas.guardadas, [])
})

test('ensina sem vírgula, porque o Whisper pontua quando quer', async () => {
  /*
   * O defeito medido no uso real, em 2026-08-13. Sem vírgula, quem corta o
   * gatilho do efeito é o primeiro verbo de ordem — e a lista tinha acender,
   * apagar e responder, mas **não abrir**. "Quando eu disser subir deve abrir o
   * docker" não achava corte, o ensino falhava, e o segundo passe lia a frase
   * inteira como um pedido para aprender um programa chamado "docker e o
   * insômeno".
   *
   * Com vírgula dava certo; sem vírgula, não. O mesmo pedido, duas respostas.
   */
  const { dizer, rotinas } = montar()

  await dizer('ensine que quando eu disser trabalhar abra o Insomnia')

  const rotina = rotinas.guardadas[0]
  assert.ok(rotina, 'a frase sem vírgula precisa virar rotina')
  assert.deepEqual(rotina.frases, ['trabalhar'])
  assert.deepEqual(rotina.capacidades, [
    { tipo: 'programa', chave: 'insomnia', nome: 'Insomnia', acao: 'abrir' },
  ])
})

test('o artigo solto não fica dentro do gatilho', async () => {
  /*
   * Também do uso real: a rotina ficou guardada como "a trabalhar", e dizer
   * "trabalhar" não disparava — `contemExpressao` procura a frase inteira. O
   * agente caía em conversa, e o LLM respondeu que os dois programas estavam
   * abertos sem nada ter sido aberto.
   */
  const { dizer, rotinas, computador } = montar()

  await dizer('ensine que quando eu disser a trabalhar, abra o Insomnia')
  assert.deepEqual(rotinas.guardadas[0]?.frases, ['trabalhar'])

  // E dispara pelas duas formas: o gatilho curto cabe dentro da frase longa.
  await dizer('trabalhar')
  await dizer('a trabalhar')
  assert.deepEqual(computador.abertos, ['Insomnia', 'Insomnia'])
})

test('"e" que continua o alvo não vira efeito solto', async () => {
  /*
   * O outro lado da divisão por "e". "Apague a luz da sala e da cozinha" tem
   * **uma** ordem, e "da cozinha" é continuação do alvo — não um efeito que
   * falhou. Tratar os dois casos igual recusaria uma frase que sempre
   * funcionou.
   */
  const { dizer, rotinas } = montar()

  await dizer(
    'ensine que quando eu disser dormir, apague a luz da sala e da cozinha',
  )

  const rotina = rotinas.guardadas[0]
  assert.ok(rotina, 'a rotina precisa nascer')
  assert.deepEqual(rotina.capacidades, [])
  assert.ok(rotina.acoes.length >= 1)
  assert.ok(rotina.acoes.every((acao) => acao.acao === 'desligar'))
})

test('pedido direto com duas metades abre as duas', async () => {
  /*
   * Do uso real: "abra o insomnio e o dog" abriu **só o Insomnia**, calado
   * sobre a outra metade. A divisão nasceu no ensino de rotina e faltava aqui —
   * quem pede duas coisas numa frase não espera que a segunda suma.
   */
  const { dizer, computador } = montar()

  const desfecho = await dizer('abra o Insomnia e o Docker')

  assert.deepEqual(computador.abertos, ['Insomnia', 'Docker Desktop'])
  // A frase prova as duas: um "pronto, senhor" genérico não provaria nada.
  assert.match(falado(desfecho), /Abrindo Insomnia e Docker Desktop/)
})

test('pedido direto mistura casa e computador na mesma frase', async () => {
  const { dizer, casa, computador } = montar()

  const desfecho = await dizer('acenda a luz da sala e abra o Insomnia')

  assert.equal(casa.aplicados[0]?.dispositivoId, 'luz-sala')
  assert.deepEqual(computador.abertos, ['Insomnia'])
  assert.match(falado(desfecho), /Acendendo luz da sala e abrindo Insomnia/i)
})

test('a metade que falha é dita, e a que funcionou não é negada', async () => {
  const { dizer, computador } = montar()
  computador.recusar = 'docker'

  const desfecho = await dizer('abra o Insomnia e o Docker')

  assert.deepEqual(computador.abertos, ['Insomnia'])
  assert.match(falado(desfecho), /Abrindo Insomnia/)
  assert.match(falado(desfecho), /não consegui abrindo Docker Desktop|Docker/i)
})

test('uma metade que não resolve deixa o pedido como era antes', async () => {
  // "abra o Insomnia e o dog": "dog" não é programa nenhum. O pedido volta a
  // ser o que sempre foi — abre o que dá — em vez de virar uma recusa nova.
  const { dizer, computador } = montar()

  const desfecho = await dizer('abra o Insomnia e o dog')

  assert.deepEqual(computador.abertos, ['Insomnia'])
  assert.match(falado(desfecho), /Abrindo Insomnia, senhor./)
})

test('conversa com "e" no meio não vira pedido de duas metades', async () => {
  // O portão que segura o custo: sem ele, toda frase com "e" pagaria uma
  // divisão e possíveis idas ao modelo antes de qualquer resposta.
  const { dizer, casa, computador } = montar()

  const desfecho = await dizer('eu gosto de café e de chá')

  assert.deepEqual(casa.aplicados, [])
  assert.deepEqual(computador.abertos, [])
  assert.equal(desfecho.tipo, 'conversar')
})

test('desligar o computador não vira rotina', async () => {
  /*
   * As três travas de D28 vivem no caminho falado. Uma rotina que desligasse a
   * máquina seria um quarto caminho até o `shutdown`, disparado por uma frase
   * curta — que é justamente o que sai de um falso positivo do wake word.
   */
  const { dizer, rotinas } = montar()

  const desfecho = await dizer(
    'ensine que quando eu disser tchau, desligue o computador',
  )

  assert.deepEqual(rotinas.guardadas, [])
  assert.match(falado(desfecho), /me peça na hora/i)
})

test('o que falhou é dito, e o que funcionou não é negado', async () => {
  const { dizer, casa, computador } = montar()

  await dizer(
    'ensine que quando eu disser cinema, apague a luz da sala e abra o Netflix',
  )
  computador.recusar = 'netflix'
  const desfecho = await dizer('cinema')

  // A luz foi mesmo apagada: dizer "não consegui" e pronto seria descrever
  // outra casa.
  assert.equal(casa.aplicados.length, 1)
  assert.match(falado(desfecho), /não consegui abrir Netflix/i)
})

test('rotina só de programa não anuncia luz nenhuma', async () => {
  // "Luz ligada, senhor" era a frase padrão quando rotina só mexia em lâmpada.
  const { dizer } = montar()

  await dizer('ensine que quando eu disser trabalhar, abra o Insomnia')
  const desfecho = await dizer('trabalhar')

  assert.doesNotMatch(falado(desfecho), /luz/i)
  assert.match(falado(desfecho), /pronto/i)
})

test('o programa que saiu da lista vira falha, e não abre por rotina antiga', async () => {
  /*
   * A barreira de D20 é consultada **no disparo**, e não no ensino: a rotina
   * guarda a chave, não o `Aplicativo`. Sem isso, uma rotina ensinada ontem
   * seria um segundo caminho até um programa que o usuário tirou da lista hoje.
   */
  const { dizer, computador } = montar()

  // Ensinada com o Insomnia na lista.
  await dizer('ensine que quando eu disser trabalhar, abra o Insomnia')

  // O programa some da máquina — desinstalado, ou removido da lista.
  const semInsomnia = computador
    .permitidos()
    .filter((app) => app.chave !== 'insomnia')
  computador.permitidos = () => semInsomnia

  const desfecho = await dizer('trabalhar')

  assert.deepEqual(computador.abertos, [])
  assert.match(falado(desfecho), /não consegui abrir Insomnia/i)
})
