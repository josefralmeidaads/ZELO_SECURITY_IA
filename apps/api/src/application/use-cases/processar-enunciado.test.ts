import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Dispositivo } from '../../domain/entities/dispositivo.js'
import { FatoPessoal } from '../../domain/entities/fato-pessoal.js'
import { Rotina } from '../../domain/entities/rotina.js'
import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { CatalogoDeCameras } from '../../domain/ports/catalogo-de-cameras.js'
import type { ControleDaCamera } from '../../domain/ports/controle-da-camera.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import type { Comando } from '../../domain/value-objects/comando.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'
import type {
  OrigemDoFato,
  Sensibilidade,
} from '../../domain/value-objects/sensibilidade.js'
import {
  ProcessarEnunciado,
  type GravadorDeFato,
} from './processar-enunciado.js'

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

/** Dublê do gravador: guarda em memória e recusa duplicata, como o de verdade. */
class MemoriaDeTeste implements GravadorDeFato {
  readonly guardados: FatoPessoal[] = []

  executar(dados: {
    texto: string
    origem: OrigemDoFato
    sensibilidade: Sensibilidade
  }): Promise<{ fato: FatoPessoal; novo: boolean }> {
    const fato = FatoPessoal.de({
      id: `fato-${String(this.guardados.length + 1)}`,
      texto: dados.texto,
      origem: dados.origem,
      sensibilidade: dados.sensibilidade,
      registradoEm: new Date('2026-08-10T12:00:00.000Z'),
    })

    const repetido = this.guardados.some(
      (guardado) => guardado.texto.toLowerCase() === fato.texto.toLowerCase(),
    )
    if (!repetido) this.guardados.push(fato)

    return Promise.resolve({ fato, novo: !repetido })
  }
}

function processador(
  memoria = new MemoriaDeTeste(),
  camera?: ControleDaCamera,
  cameras?: CatalogoDeCameras,
): ProcessarEnunciado {
  let contador = 0
  return new ProcessarEnunciado({
    ...(camera === undefined ? {} : { camera }),
    ...(cameras === undefined ? {} : { cameras }),
    resolvedor: new ResolvedorDeIntencao(0.5),
    controlador: new CasaDeTeste(CASA),
    rotinas: {
      listar: () => Promise.resolve(ROTINAS),
      guardar: () => Promise.resolve(),
      esquecer: () => Promise.resolve(false),
    },
    registrarFato: memoria,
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

// --- aprender fatos por voz ---

test('"lembre que..." guarda o fato e lê de volta o que guardou', async () => {
  const memoria = new MemoriaDeTeste()
  const desfecho = await processador(memoria).executar(
    'sessao-1',
    Enunciado.de('Lembre que eu odeio café com açúcar'),
  )

  assert.equal(desfecho.tipo, 'responder')
  assert.equal(desfecho.interacao.intencao?.tipo, 'registrar_fato')
  assert.equal(memoria.guardados.length, 1)

  // O texto guardado é o **original**, com acento e caixa: o painel mostra o
  // que a pessoa disse, não uma versão normalizada.
  assert.equal(memoria.guardados[0]?.texto, 'eu odeio café com açúcar')
  // A releitura é o que substitui a confirmação: erro de STT aparece na hora.
  assert.match(desfecho.texto, /Guardado, senhor: eu odeio café com açúcar/)
  assert.equal(desfecho.interacao.resultado, 'sucesso')
})

test('fato dito por voz nasce com origem `dito`, nunca `inferido`', async () => {
  const memoria = new MemoriaDeTeste()
  await processador(memoria).executar(
    'sessao-1',
    Enunciado.de('anote que eu acordo às seis'),
  )

  assert.equal(memoria.guardados[0]?.origem, 'dito')
})

test('a sensibilidade padrão é `media`, nunca `baixa`', async () => {
  // `baixa` existe para o usuário atribuir olhando o fato. Nada que entrou sem
  // ninguém classificar deve cair no degrau mais permissivo.
  const memoria = new MemoriaDeTeste()
  await processador(memoria).executar(
    'sessao-1',
    Enunciado.de('lembre que eu gosto de correr de manhã'),
  )

  assert.equal(memoria.guardados[0]?.sensibilidade, 'media')
})

test('assunto sensível sobe para `alta` sozinho', async () => {
  const memoria = new MemoriaDeTeste()
  const usado = processador(memoria)

  await usado.executar('s', Enunciado.de('lembre que tomo remedio às oito'))
  await usado.executar(
    's',
    Enunciado.de('anote que minha esposa é vegetariana'),
  )

  assert.equal(memoria.guardados[0]?.sensibilidade, 'alta')
  assert.equal(memoria.guardados[1]?.sensibilidade, 'alta')
})

test('repetir o mesmo fato não finge que guardou de novo', async () => {
  const memoria = new MemoriaDeTeste()
  const usado = processador(memoria)

  await usado.executar('s', Enunciado.de('lembre que eu odeio café'))
  const segundo = await usado.executar(
    's',
    Enunciado.de('lembre que eu odeio café'),
  )

  assert.equal(memoria.guardados.length, 1)
  assert.equal(segundo.tipo, 'responder')
  assert.match(segundo.texto, /já sabia/)
})

test('o gatilho de fato ganha da rotina que casa por trecho', async () => {
  // "boa noite" é gatilho de rotina e aparece inteiro no enunciado. Sem a
  // ordem certa, mandar guardar isso apagaria a luz da cozinha.
  const memoria = new MemoriaDeTeste()
  const desfecho = await processador(memoria).executar(
    'sessao-1',
    Enunciado.de('lembre que eu detesto acordar de boa noite mal dormida'),
  )

  assert.equal(desfecho.interacao.intencao?.tipo, 'registrar_fato')
  assert.equal(desfecho.interacao.comandos.length, 0)
})

test('o gatilho de fato ganha do verbo de controle', async () => {
  // "lembre que a luz da sala fica acesa" é um fato sobre a casa, não um
  // pedido para acender coisa alguma.
  const memoria = new MemoriaDeTeste()
  const desfecho = await processador(memoria).executar(
    'sessao-1',
    Enunciado.de('lembre que eu deixo a luz da sala acesa à noite'),
  )

  assert.equal(desfecho.interacao.intencao?.tipo, 'registrar_fato')
  assert.equal(desfecho.interacao.comandos.length, 0)
})

test('pergunta que começa como gatilho não guarda nada', async () => {
  // "lembra que eu te falei?" é pergunta, não pedido. O Whisper transcreve a
  // interrogação, e ela separa os dois sem custo.
  const memoria = new MemoriaDeTeste()
  const desfecho = await processar('lembra que eu te falei do café?')

  assert.equal(desfecho.tipo, 'conversar')
  assert.equal(memoria.guardados.length, 0)
})

test('gatilho sem conteúdo vai para o LLM em vez de guardar ruído', async () => {
  const desfecho = await processar('lembre que sim')
  assert.equal(desfecho.tipo, 'conversar')
})

test('conversa comum não vira fato — só com gatilho explícito', async () => {
  // Extrair fato de conversa construiria um banco de dado pessoal em
  // silêncio, que é o oposto do que o CLAUDE.md da raiz promete.
  const memoria = new MemoriaDeTeste()
  const desfecho = await processador(memoria).executar(
    'sessao-1',
    Enunciado.de('eu odeio café com açúcar'),
  )

  assert.equal(desfecho.tipo, 'conversar')
  assert.equal(memoria.guardados.length, 0)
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
    registrarFato: new MemoriaDeTeste(),
    relogio: new RelogioFalso(),
    novoId: () => 'i-1',
  })

  const desfecho = await morta.executar('s', Enunciado.de('boa noite'))
  assert.equal(desfecho.tipo, 'responder')
  assert.match(desfecho.texto, /Não consegui/)
  assert.equal(desfecho.interacao.resultado, 'falha')
})

// --- abrir painel por voz ---

test('"abra o histórico" resolve no domínio e não vai para o LLM', async () => {
  const desfecho = await processar('abra o histórico')

  assert.equal(desfecho.tipo, 'responder')
  assert.equal(desfecho.interacao.intencao?.tipo, 'abrir_painel')
  assert.match(desfecho.texto, /Abrindo o histórico, senhor/)
  assert.equal(desfecho.interacao.resultado, 'sucesso')
})

test('"mostre o áudio" abre a camada de áudio', async () => {
  const desfecho = await processar('mostre o áudio')

  assert.equal(desfecho.interacao.intencao?.tipo, 'abrir_painel')
  assert.match(desfecho.tipo === 'responder' ? desfecho.texto : '', /áudio/)
})

test('"abre a câmera da entrada" abre a camada da câmera', async () => {
  const desfecho = await processar('abre a câmera da entrada')

  assert.equal(desfecho.interacao.intencao?.tipo, 'abrir_painel')
  assert.deepEqual(desfecho.interacao.intencao, {
    tipo: 'abrir_painel',
    painel: 'camera',
    camera: 'entrada',
  })
  // Sem catálogo de câmeras ligado, abre a principal como sempre abriu.
  assert.match(
    desfecho.tipo === 'responder' ? desfecho.texto : '',
    /Abrindo a câmera da entrada, senhor/,
  )
})

test('"feche a câmera" fecha — o nome curto não pode virar pedido de abrir', async () => {
  const desfecho = await processar('feche a câmera')

  assert.deepEqual(desfecho.interacao.intencao, {
    tipo: 'abrir_painel',
    painel: 'camera',
    fechar: true,
  })
  assert.match(
    desfecho.tipo === 'responder' ? desfecho.texto : '',
    /Fechando a câmera da entrada, senhor/,
  )
})

test('"abra o painel" sem nome cai no histórico', async () => {
  // Quem diz só "abra o painel" quer ver o que aconteceu, não a configuração.
  const desfecho = await processar('abra o painel')
  assert.match(desfecho.tipo === 'responder' ? desfecho.texto : '', /histórico/)
})

test('verbo de abrir sem painel nenhum continua conversa', async () => {
  // "abra a porta" não é painel, e responder "abrindo" seria mentira.
  const desfecho = await processar('pode abrir a porta para mim?')
  assert.equal(desfecho.tipo, 'conversar')
})

test('nome de painel sem verbo continua conversa', async () => {
  // "o histórico está grande" é conversa; abrir a camada no meio dela seria o
  // agente agindo por conta própria.
  const desfecho = await processar('o histórico está grande hoje')
  assert.equal(desfecho.tipo, 'conversar')
})

// --- esconder e mostrar a interface ---

test('"esconda a interface" resolve no domínio', async () => {
  const desfecho = await processar('esconda a interface')

  assert.equal(desfecho.tipo, 'responder')
  assert.equal(desfecho.interacao.intencao?.tipo, 'interface')
  assert.match(desfecho.texto, /Escondendo a interface/)
})

test('"mostre os instrumentos" traz a moldura de volta', async () => {
  const desfecho = await processar('mostre os instrumentos')

  assert.equal(desfecho.interacao.intencao?.tipo, 'interface')
  assert.match(desfecho.tipo === 'responder' ? desfecho.texto : '', /de volta/)
})

test('a interface ganha do painel: "mostre os instrumentos" não abre camada', async () => {
  // "mostre" é verbo de abrir painel também. Sem a ordem certa, isto cairia na
  // busca de camada e não acharia nenhuma — virando conversa.
  const desfecho = await processar('mostre os instrumentos')
  assert.notEqual(desfecho.interacao.intencao?.tipo, 'abrir_painel')
})

test('falar da interface sem verbo continua conversa', async () => {
  const desfecho = await processar('a interface está bonita')
  assert.equal(desfecho.tipo, 'conversar')
})

test('o nome sozinho abre: "histórico" é pedido, não conversa', async () => {
  // Falar "jarvis, histórico" é o jeito natural de pedir. Exigir o verbo era
  // fricção que ninguém pediu.
  const desfecho = await processar('histórico')

  assert.equal(desfecho.interacao.intencao?.tipo, 'abrir_painel')
  assert.match(desfecho.tipo === 'responder' ? desfecho.texto : '', /histórico/)
})

test('"memória" sozinha abre a memória', async () => {
  const desfecho = await processar('memória')
  assert.equal(desfecho.interacao.intencao?.tipo, 'abrir_painel')
})

test('mas o nome numa frase longa continua conversa', async () => {
  // O teto de palavras é o que separa pedido de comentário. Sem ele, "o
  // histórico está grande hoje" abriria a camada no meio da conversa.
  const desfecho = await processar('o histórico está grande hoje em dia')
  assert.equal(desfecho.tipo, 'conversar')
})

// --- PTZ e seguir por voz ---

test('"mova a câmera para a direita" gira de verdade e confirma sem o LLM', async () => {
  const pedidos: string[] = []
  const camera: ControleDaCamera = {
    girar: (direcao) => pedidos.push(`girar ${direcao}`),
    seguir: (ligar) => pedidos.push(`seguir ${String(ligar)}`),
  }
  const agente = processador(new MemoriaDeTeste(), camera)

  const giro = await agente.executar(
    'sessao-1',
    Enunciado.de('mova a câmera para direita'),
  )
  assert.equal(
    giro.tipo === 'responder' ? giro.texto : '',
    'Movendo a câmera para a direita, senhor.',
  )

  const seguir = await agente.executar(
    'sessao-1',
    Enunciado.de('siga a pessoa detectada'),
  )
  assert.equal(
    seguir.tipo === 'responder' ? seguir.texto : '',
    'Seguindo a pessoa na câmera, senhor.',
  )
  assert.deepEqual(pedidos, ['girar DIREITA', 'seguir true'])
})

test('"abra a câmera do quintal" torna a do quintal principal; nome estranho não', async () => {
  const escolhidas: string[] = []
  const salvas = ['Entrada', 'Quintal']
  const agente = processador(new MemoriaDeTeste(), undefined, {
    escolherPorNome: (nome) => {
      const achada = salvas.find((salva) => salva.toLowerCase() === nome)
      if (achada !== undefined) escolhidas.push(achada)
      return achada
    },
    nomes: () => salvas,
  })

  const quintal = await agente.executar(
    'sessao-1',
    Enunciado.de('abra a câmera do quintal'),
  )
  assert.equal(
    quintal.tipo === 'responder' ? quintal.texto : '',
    'Abrindo a câmera do quintal, senhor.',
  )
  assert.deepEqual(escolhidas, ['Quintal'])

  const garagem = await agente.executar(
    'sessao-1',
    Enunciado.de('troque para a câmera da garagem'),
  )
  assert.equal(
    garagem.tipo === 'responder' ? garagem.texto : '',
    'Não conheço a câmera garagem, senhor. Conheço: Entrada e Quintal.',
  )
  assert.equal(garagem.interacao.resultado, 'falha')
})

test('sem câmera ligada ao agente, diz que não alcança — não finge', async () => {
  const desfecho = await processar('mova a câmera para cima')

  assert.equal(desfecho.interacao.resultado, 'falha')
  assert.match(
    desfecho.tipo === 'responder' ? desfecho.texto : '',
    /Não alcanço a câmera/,
  )
})
