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
 * O segundo passe — D31, passo 3.
 *
 * O que este arquivo protege é a ordem: **regra primeiro, modelo no que
 * sobrou**, e o domínio decidindo o que acontece nos dois casos. Um segundo
 * passe que rodasse antes das regras jogaria fora tudo o que as fases 2 e 4
 * conquistaram.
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
  readonly abertos: string[] = []

  constructor(private readonly lista: readonly Aplicativo[]) {}

  permitidos(): readonly Aplicativo[] {
    return this.lista
  }

  aprender(nome: string): Aplicativo {
    return aplicativo(nome)
  }

  abrir(app: Aplicativo): Promise<void> {
    this.abertos.push(app.nome)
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

/** Registra o que foi perguntado, para provar quando o passe **não** roda. */
class InterpretadorDeTeste implements InterpretadorDeCapacidades {
  readonly perguntas: string[] = []
  /** O vocabulário da última pergunta — os programas que o agente conhece. */
  vocabulario: readonly string[] = []

  constructor(private readonly resposta: ChamadaDeCapacidade | undefined) {}

  interpretar(
    texto: string,
    conhecidos: readonly string[],
  ): Promise<ChamadaDeCapacidade | undefined> {
    this.perguntas.push(texto)
    this.vocabulario = conhecidos
    return Promise.resolve(this.resposta)
  }
}

function falado(desfecho: Desfecho): string {
  assert.equal(desfecho.tipo, 'responder')
  return desfecho.texto
}

function montar(
  resposta: ChamadaDeCapacidade | undefined,
  permitidos: readonly Aplicativo[] = [],
) {
  const computador = new ComputadorDeTeste(permitidos)
  const interpretador = new InterpretadorDeTeste(resposta)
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
    relogio: new RelogioFalso(),
    novoId: () => `id-${String(++contador)}`,
  })

  const dizer = (texto: string) =>
    processar.executar('sessao-1', Enunciado.de(texto))

  return { dizer, computador, interpretador }
}

test('a fresta de D20 fechou: programa desconhecido agora é recusado', async () => {
  /*
   * O teste que inverteu. Em `aprender-programa.test.ts` este mesmo pedido
   * terminava em `conversar`, e o modelo respondia que tinha aberto. Com o
   * segundo passe ele vira capacidade nomeada, o domínio confere a lista, e a
   * resposta passa a ser a recusa — que também ensina a saída.
   */
  const { dizer } = montar({ nome: 'abrir_programa', alvo: 'Photoshop' })

  const desfecho = await dizer('abra o Photoshop')

  assert.equal(desfecho.tipo, 'responder')
  assert.match(falado(desfecho), /aprenda a abrir/i)
})

test('alvo permitido abre de verdade', async () => {
  const { dizer, computador } = montar(
    { nome: 'abrir_programa', alvo: 'Spotify' },
    [aplicativo('spotify')],
  )

  await dizer('manda tocar alguma coisa no Spotify')

  assert.deepEqual(computador.abertos, ['spotify'])
})

test('as regras ganham do modelo, e o modelo nem é consultado', async () => {
  // A ordem que preserva as fases 2 e 4: o que a regra resolve não paga uma
  // ida ao modelo, e não corre o risco de ele discordar.
  const { dizer, interpretador } = montar({
    nome: 'abrir_programa',
    alvo: 'qualquer coisa',
  })

  const desfecho = await dizer('que horas são')

  assert.match(falado(desfecho), /senhor/)
  assert.deepEqual(interpretador.perguntas, [])
})

test('conversa sem verbo de ação não paga a chamada', async () => {
  // O portão de latência: sem ele, toda resposta esperaria uma classificação
  // antes da primeira palavra.
  const { dizer, interpretador } = montar(undefined)

  const desfecho = await dizer('bom dia, como você está?')

  assert.equal(desfecho.tipo, 'conversar')
  assert.deepEqual(interpretador.perguntas, [])
})

test('frase com verbo de ação é levada ao modelo', async () => {
  const { dizer, interpretador } = montar(undefined)

  await dizer('abra o Photoshop')

  assert.deepEqual(interpretador.perguntas, ['abra o Photoshop'])
})

test('modelo sem resposta deixa a conversa seguir', async () => {
  // O desfecho mais comum, e o mais importante: não encaixar não é falha.
  const { dizer } = montar(undefined)

  const desfecho = await dizer('abra o coração e me conte')

  assert.equal(desfecho.tipo, 'conversar')
})

test('desligar que escapou das regras vira a pergunta, e não o desligamento', async () => {
  /*
   * O caso real de 2026-08-12, ponta a ponta: dito "desligue o computador", o
   * Whisper devolveu "desligo o computador", as regras não casaram, e o modelo
   * respondeu que não sabia desligar e inventou um status de máquina.
   *
   * Agora o pedido chega como capacidade e o domínio faz a pergunta de D28.
   * O computador não é tocado — este dublê nem sabe desligar.
   */
  const { dizer } = montar({ nome: 'desligar_computador' })

  const desfecho = await dizer('então eu desligo o computador agora')

  assert.equal(desfecho.tipo, 'responder')
  // `podeDesligar` é falso neste dublê: a recusa de D28 continua sendo a
  // primeira trava, e nem a pergunta sai sem ela.
  assert.match(falado(desfecho), /não tenho permissão/i)
})

test('o segundo passe nunca produz uma confirmação de desligamento', async () => {
  // A trava que importa: mesmo que o modelo insista, o que sai é a pergunta.
  // Confirmar é casamento exato nas regras, e regras rodam antes do modelo.
  const { dizer, interpretador } = montar({ nome: 'desligar_computador' })

  await dizer('confirmar')

  // "Confirmar" casou na regra, então o modelo nem foi consultado.
  assert.deepEqual(interpretador.perguntas, [])
})

test('os programas conhecidos vão junto com a pergunta', async () => {
  /*
   * O vocabulário é o que faz o passe entender fala estragada.
   *
   * Sem a lista, "fechar ou insominar" — o Whisper ouvindo Insomnia — não foi
   * classificado como pedido nenhum: caiu em conversa, e o modelo respondeu
   * que o programa estava aberto e que ele não sabia fechá-lo. Com a lista, o
   * mesmo áudio volta como `fechar_programa` com o nome escrito certo.
   *
   * Sem repetir: a lista de permissão traz uma entrada por apelido, e mandar
   * "Insomnia, insônia" seria gastar prompt dizendo a mesma coisa duas vezes.
   */
  const { dizer, interpretador } = montar(undefined, [
    aplicativo('Insomnia'),
    aplicativo('Insomnia', 'insônia'),
    aplicativo('bloco de notas'),
  ])

  await dizer('fechar ou insominar')

  assert.deepEqual(interpretador.vocabulario, ['Insomnia', 'bloco de notas'])
})

test('o modelo não troca o programa pedido por outro da lista', async () => {
  /*
   * O preço da lista, e o portão que o paga — ponta a ponta.
   *
   * Com os programas à vista, o modelo encaixa à força o que não entende: uma
   * fala destroçada voltou como "Bloco de Notas" na medição, e abriria um
   * programa que ninguém pediu. O domínio confere o nome contra a fala e
   * prefere perguntar.
   */
  const { dizer, computador } = montar(
    { nome: 'abrir_programa', alvo: 'bloco de notas' },
    [aplicativo('bloco de notas')],
  )

  const desfecho = await dizer('abrir ou ir soar-me')

  assert.match(falado(desfecho), /não entendi qual programa/i)
  assert.deepEqual(computador.abertos, [])
})

test('ditando, o segundo passe fica desligado', async () => {
  // Ditar um documento não pode virar campo minado de comandos: "abra" no
  // meio de uma frase ditada é texto, não pedido.
  const { dizer, interpretador } = montar(
    { nome: 'abrir_programa', alvo: 'Spotify' },
    [aplicativo('bloco de notas')],
  )

  await dizer('escreva no bloco de notas')
  interpretador.perguntas.length = 0

  await dizer('abra bem os olhos, disse ele')

  assert.deepEqual(interpretador.perguntas, [])
})
