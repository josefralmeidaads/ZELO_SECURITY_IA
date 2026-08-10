import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Dispositivo } from '../../domain/entities/dispositivo.js'
import { Rotina } from '../../domain/entities/rotina.js'
import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import type { Comando } from '../../domain/value-objects/comando.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'
import { ProcessarEnunciado } from './processar-enunciado.js'

class RelogioFalso implements Relogio {
  agora(): Date {
    return new Date('2026-08-10T12:00:00.000Z')
  }
}

/**
 * Dublê próprio, e não o `ControladorFalso` de infraestrutura: caso de uso
 * depende de port, nunca de implementação — o dependency-cruiser reprova o
 * contrário, e com razão. Aqui a casa é escolhida pelo teste, não herdada.
 */
class CasaDeTeste implements ControladorDeDispositivos {
  private readonly estados = new Map<string, EstadoDoDispositivo>()

  constructor(private readonly dispositivos: readonly Dispositivo[]) {
    for (const d of dispositivos) this.estados.set(d.id, d.estado)
  }

  listar(): Promise<Dispositivo[]> {
    return Promise.resolve(
      this.dispositivos.map((d) =>
        d.comEstado(this.estados.get(d.id) ?? d.estado),
      ),
    )
  }

  aplicar(comando: Comando): Promise<EstadoDoDispositivo> {
    const atual = this.estados.get(comando.dispositivoId)
    if (atual === undefined || !atual.alcancavel) {
      return Promise.resolve(
        EstadoDoDispositivo.inalcancavel(atual?.ligado ?? false),
      )
    }
    const novo =
      comando.acao === 'ligar'
        ? EstadoDoDispositivo.ligado()
        : EstadoDoDispositivo.desligado()
    this.estados.set(comando.dispositivoId, novo)
    return Promise.resolve(novo)
  }
}

const CASA: readonly Dispositivo[] = [
  Dispositivo.de({
    id: 'luz-sala-teto',
    nome: 'luz do teto',
    comodo: 'sala',
    tipo: 'luz',
  }),
  Dispositivo.de({
    id: 'luz-sala-abajur',
    nome: 'abajur do canto',
    comodo: 'sala',
    tipo: 'luz',
  }),
  Dispositivo.de({
    id: 'luz-cozinha',
    nome: 'luz da cozinha',
    comodo: 'cozinha',
    tipo: 'luz',
  }),
  Dispositivo.de({
    id: 'tomada-varanda',
    nome: 'tomada da varanda',
    comodo: 'varanda',
    tipo: 'tomada',
    estado: EstadoDoDispositivo.inalcancavel(),
  }),
]

/** "boa noite" e "cheguei" não têm verbo — sem rotina virariam conversa. */
const ROTINAS = [
  Rotina.de({
    id: 'cheguei',
    nome: 'chegada',
    frases: ['cheguei', 'cheguei em casa'],
    acoes: [{ dispositivoId: 'luz-cozinha', acao: 'ligar' }],
  }),
  Rotina.de({
    id: 'boa-noite',
    nome: 'boa noite',
    frases: ['boa noite', 'vou dormir'],
    acoes: [{ dispositivoId: 'luz-cozinha', acao: 'desligar' }],
  }),
]

function processador(): ProcessarEnunciado {
  let contador = 0
  return new ProcessarEnunciado({
    resolvedor: new ResolvedorDeIntencao(0.5),
    controlador: new CasaDeTeste(CASA),
    rotinas: {
      listar: () => Promise.resolve(ROTINAS),
      guardar: () => Promise.resolve(),
      esquecer: () => Promise.resolve(false),
    },
    relogio: new RelogioFalso(),
    novoId: () => `interacao-${String(++contador)}`,
  })
}

async function processar(texto: string, confianca?: number) {
  return processador().executar('sessao-1', Enunciado.de(texto, confianca))
}

test('comando de dispositivo é executado e NÃO vai para o LLM', async () => {
  // O defeito que a fase 2 expôs: sem isto, o modelo respondia "a luz está
  // acesa" sem que existisse lâmpada.
  const desfecho = await processar('acenda a luz da cozinha')

  assert.equal(desfecho.tipo, 'responder')
  assert.match(desfecho.texto, /Luz ligada, senhor/)
  assert.equal(desfecho.interacao.intencao?.tipo, 'comando')
  assert.equal(desfecho.interacao.resultado, 'sucesso')
})

test('a resposta diz o estado que a casa devolveu, não o que se pediu', async () => {
  const acender = await processar('acenda a luz da cozinha')
  assert.match(acender.tipo === 'responder' ? acender.texto : '', /ligada/)

  const apagar = await processar('apague a luz da cozinha')
  assert.match(apagar.tipo === 'responder' ? apagar.texto : '', /desligada/)
})

test('conversa não executa nada e segue para o LLM', async () => {
  const desfecho = await processar('bom dia, quem é você?')

  assert.equal(desfecho.tipo, 'conversar')
  assert.equal(desfecho.interacao.intencao?.tipo, 'conversa')
  // Quem conclui é quem terminar de transmitir a resposta.
  assert.equal(desfecho.interacao.concluida, false)
  assert.equal(desfecho.interacao.comandos.length, 0)
})

test('ambiguidade pergunta, e não conta como falha', async () => {
  const desfecho = await processar('acenda a luz da sala')

  assert.equal(desfecho.tipo, 'responder')
  assert.match(desfecho.texto, /Qual delas, senhor\?/)
  assert.match(desfecho.texto, /luz do teto ou abajur do canto/)
  assert.equal(desfecho.interacao.resultado, 'ambigua')
  assert.equal(desfecho.interacao.comandos.length, 0)
})

test('transcrição fraca pede repetição sem tocar na casa', async () => {
  const desfecho = await processar('acenda a luz da cozinha', 0.2)

  assert.equal(desfecho.tipo, 'responder')
  assert.match(desfecho.texto, /repetir/)
  assert.equal(desfecho.interacao.comandos.length, 0)
})

test('dispositivo sem resposta não vira "pronto, senhor"', async () => {
  const desfecho = await processar('ligue a tomada da varanda')

  assert.equal(desfecho.tipo, 'responder')
  assert.match(desfecho.texto, /não está respondendo/)
  assert.equal(desfecho.interacao.resultado, 'falha')
})

test('a interação registra as etapas que a timeline mostra', async () => {
  const desfecho = await processar('acenda a luz da cozinha')

  assert.notEqual(desfecho.interacao.duracaoDaEtapa('resolucao'), undefined)
  assert.notEqual(desfecho.interacao.duracaoDaEtapa('execucao'), undefined)
  // Não houve LLM nesta volta.
  assert.equal(desfecho.interacao.duracaoDaEtapa('roteamento'), undefined)
})

test('o comando executado guarda como desfazer (D17)', async () => {
  const desfecho = await processar('acenda a luz da cozinha')

  assert.deepEqual(
    desfecho.interacao.comoDesfazer.map((c) => [c.acao, c.dispositivoId]),
    [['desligar', 'luz-cozinha']],
  )
})

test('o estado persiste entre comandos no mesmo controlador', async () => {
  const usado = processador()
  await usado.executar('sessao-1', Enunciado.de('acenda a luz da cozinha'))
  const segundo = await usado.executar(
    'sessao-1',
    Enunciado.de('apague a luz da cozinha'),
  )

  assert.equal(segundo.tipo, 'responder')
  assert.match(segundo.texto, /desligada/)
})

// --- rotinas por frase (fase 7) ---

test('"cheguei" acende, sem verbo de controle no enunciado', async () => {
  const desfecho = await processar('cheguei')

  assert.equal(desfecho.tipo, 'responder')
  assert.equal(desfecho.interacao.intencao?.tipo, 'rotina')
  assert.equal(desfecho.texto, 'Luz ligada, senhor.')
  assert.equal(desfecho.interacao.resultado, 'sucesso')
})

test('"boa noite" apaga', async () => {
  const usado = processador()
  await usado.executar('s', Enunciado.de('cheguei'))
  const desfecho = await usado.executar('s', Enunciado.de('boa noite'))

  assert.equal(desfecho.tipo, 'responder')
  assert.equal(desfecho.texto, 'Luz desligada, senhor.')
})

test('a rotina registra o comando executado, para o desfazer de D17', async () => {
  const desfecho = await processar('cheguei em casa')

  assert.deepEqual(
    desfecho.interacao.comoDesfazer.map((c) => [c.acao, c.dispositivoId]),
    [['desligar', 'luz-cozinha']],
  )
})

test('frase parecida sem ser o gatilho continua conversa', async () => {
  // "que noite bonita" não é "boa noite". Casar por palavra solta acenderia
  // a casa toda numa conversa qualquer.
  const desfecho = await processar('que noite bonita hoje')
  assert.equal(desfecho.tipo, 'conversar')
})

test('rotina cujo dispositivo não responde não diz que deu certo', async () => {
  const morta = new ProcessarEnunciado({
    resolvedor: new ResolvedorDeIntencao(0.2),
    controlador: new CasaDeTeste([]),
    rotinas: {
      listar: () => Promise.resolve(ROTINAS),
      guardar: () => Promise.resolve(),
      esquecer: () => Promise.resolve(false),
    },
    relogio: new RelogioFalso(),
    novoId: () => 'i-1',
  })

  const desfecho = await morta.executar('s', Enunciado.de('boa noite'))
  assert.equal(desfecho.tipo, 'responder')
  assert.match(desfecho.texto, /Não consegui/)
  assert.equal(desfecho.interacao.resultado, 'falha')
})
