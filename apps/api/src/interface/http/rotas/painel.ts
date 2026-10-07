import type { FastifyInstance } from 'fastify'
import type { z } from 'zod'

import {
  ComandoDoPainelSchema,
  EscolhaDeAudioSchema,
  EventoDoPipelineSchema,
  type AudioDoPipeline,
  type Diagnostico,
  type EscolhaDeAudio,
  type EtapaMedida,
  type EventoDoPainel,
  type FatoPessoal as FatoPessoalDTO,
  type Interacao as InteracaoDTO,
  type Rotina as RotinaDTO,
  type VozAtiva,
} from '@zelo/contracts'

import type { RepositorioDeInteracoes } from '../../../domain/ports/repositorio-de-interacoes.js'
import {
  alvoDaEtapa,
  ORCAMENTO_TOTAL_MS,
} from '../../../domain/value-objects/orcamento-de-latencia.js'
import type { Ambiente } from '../../../infrastructure/config/ambiente.js'
import type { ConsultaDeInteracoes } from '../../../infrastructure/painel/consulta-de-interacoes.js'
import type { EsquecerFatoPessoal } from '../../../application/use-cases/gerenciar-memoria.js'
import { Rotina } from '../../../domain/entities/rotina.js'

/**
 * `Rotina` do domínio → o que o painel recebe.
 *
 * No módulo e exportada porque a rota de conversa também transmite a lista,
 * desde que dá para ensinar rotina por voz. Duas conversões manuais da mesma
 * entidade divergiriam no dia em que a `Rotina` ganhasse um campo.
 */
export function rotinaParaDTO(rotina: Rotina): RotinaDTO {
  return {
    id: rotina.id,
    nome: rotina.nome,
    frases: [...rotina.frases],
    acoes: rotina.acoes.map((acao) => ({ ...acao })),
    capacidades: rotina.capacidades.map((capacidade) => ({ ...capacidade })),
    ...(rotina.resposta === undefined ? {} : { resposta: rotina.resposta }),
  }
}
import type { RepositorioDeMemoria } from '../../../domain/ports/repositorio-de-memoria.js'
import type { RepositorioDeRotinas } from '../../../domain/ports/repositorio-de-rotinas.js'
import type { AutorizacaoPeloPainel } from '../../../infrastructure/autorizacao/pelo-painel.js'
import type { HubDeEventos } from '../../../infrastructure/painel/hub-de-eventos.js'
import type { AvisoDeEscuta } from '../../../infrastructure/painel/aviso-de-escuta.js'
import { VigiaDaInternet } from '../../../infrastructure/rede/vigia-da-internet.js'

/**
 * O pedaço do armazenamento de preferências que esta rota usa.
 *
 * Interface e não a classe do SQLite: o painel não tem por que conhecer o
 * banco, e o teste passa um mapa sem precisar de cast.
 */
export interface Preferencias {
  ler(chave: string): string | null
  gravar(chave: string, valor: string): void
}

export interface DependenciasDoPainel {
  readonly interacoes: RepositorioDeInteracoes
  readonly historico: ConsultaDeInteracoes
  readonly hub: HubDeEventos
  readonly ambiente: Ambiente
  readonly modeloLocal: string
  readonly apresentadorDeAutorizacao: string
  readonly preferencias: Preferencias
  // Daqui para baixo, o que o socket precisa para atender os comandos do
  // painel sem que ele abra uma rota HTTP (ver `ComandoDoPainelSchema`).
  readonly memoria: RepositorioDeMemoria
  readonly esquecerFato: EsquecerFatoPessoal
  readonly rotinas: RepositorioDeRotinas
  readonly novoId: () => string
  readonly autorizacaoPeloPainel: AutorizacaoPeloPainel | undefined
  readonly avisoDeEscuta: AvisoDeEscuta
  /** Há central de alarme: o painel mostra o cartão e abre o `/alarme`. */
  readonly alarme?: boolean
}

const CHAVE_ENTRADA = 'audio.entrada'
const CHAVE_SAIDA = 'audio.saida'

/** Quantas interações a timeline carrega de uma vez. */
const PAGINA = 50

/**
 * O socket, descrito pelo que usamos dele.
 *
 * Tipo estrutural em vez de importar `WebSocket` de `@fastify/websocket`: o
 * plugin reexporta o tipo do `ws`, cujos `@types` não estão instalados, e o
 * resultado é um tipo irresolvível que faz as regras de tipo do ESLint
 * reprovarem — corretamente, porque naquele ponto tudo vira `any`. Declarar a
 * fatia que interessa dá tipo de verdade sem trazer dependência de tipos.
 */
interface SocketDoPainel {
  send(dados: string): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
}

/** O mesmo socket, do lado que **recebe** — o pipeline de voz reportando. */
interface SocketDoPipeline {
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

/** O canal de volta: ordens da API para o pipeline de voz. */
interface SocketDeComandos {
  send(dados: string): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

/** O que outras rotas usam daqui: o canal de ordens ao pipeline de voz. */
export interface RotasDoPainel {
  /** Devolve a quantos pipelines a ordem chegou. Zero é resposta legítima. */
  mandarAoPipeline(ordem: Record<string, unknown>): number
}

export function registrarRotasDoPainel(
  servidor: FastifyInstance,
  {
    interacoes,
    historico,
    hub,
    ambiente,
    modeloLocal,
    apresentadorDeAutorizacao,
    preferencias,
    memoria,
    esquecerFato,
    rotinas,
    novoId,
    autorizacaoPeloPainel,
    avisoDeEscuta,
    alarme = false,
  }: DependenciasDoPainel,
): RotasDoPainel {
  /**
   * O inventário de áudio é **estado vivo**, não histórico: vale enquanto o
   * pipeline estiver de pé e ele reporta de novo a cada mudança. Guardar em
   * disco daria ao painel uma lista de aparelhos que talvez já nem existam.
   *
   * A escolha, ao contrário, é do usuário e vai para o banco.
   */
  let audio: AudioDoPipeline = { entradas: [], saidas: [] }

  /**
   * Os pipelines de voz escutando ordens.
   *
   * Um conjunto e não um único socket: durante a troca de processo do
   * `pnpm dev`, o novo conecta antes de o antigo fechar, e guardar só o último
   * deixaria o comando indo para quem está morrendo.
   */
  const pipelines = new Set<SocketDeComandos>()

  /**
   * Os satélites — cada painel aberto, em cada cômodo (fase 9).
   *
   * Um mapa e não um conjunto porque a fala precisa ser **endereçada**. Com um
   * aparelho só, transmitir a todos dava certo por acidente; com dois, a
   * resposta de uma pergunta feita na cozinha sairia também no quarto, e
   * defasada, porque cada navegador tem sua própria fila de áudio.
   *
   * A identidade é gerada aqui, e não escolhida pelo cliente: nome de cliente
   * pode repetir, e endereçar dois aparelhos com a mesma chave é o mesmo que
   * não endereçar.
   */
  const satelites = new Map<string, SocketDoPainel>()

  /** Devolve a quantos pipelines a ordem chegou. Zero é resposta legítima. */
  function mandarAoPipeline(ordem: Record<string, unknown>): number {
    let entregues = 0
    for (const socket of pipelines) {
      try {
        socket.send(JSON.stringify(ordem))
        entregues += 1
      } catch {
        // Socket morrendo. O `close` tira do conjunto.
      }
    }
    return entregues
  }

  // O ditado ligou ou desligou: o pipeline precisa saber se captura direto ou
  // se volta a esperar "ei zelo".
  avisoDeEscuta.aoMudar((ligado) => {
    mandarAoPipeline({ tipo: 'escuta.ditando', ligado })
  })

  function escolha(): EscolhaDeAudio {
    return {
      entrada: preferencias.ler(CHAVE_ENTRADA),
      saida: preferencias.ler(CHAVE_SAIDA),
    }
  }
  /**
   * D8: exibe a voz, a variável e o valor lido. `ativa` só aparece depois que
   * o pipeline de voz reporta o que realmente carregou — declarar e carregar
   * são coisas diferentes, e a diferença entre elas é o que não pode passar
   * despercebido numa gravação.
   */
  let voz: VozAtiva = {
    declarada: ambiente.VOICE_PROFILE,
    variavel: 'VOICE_PROFILE',
    valorLido: ambiente.VOICE_PROFILE,
  }
  hub.transmitir({ tipo: 'voz', voz })

  // A internet desta máquina, à vista em todo painel aberto (2026-10-06).
  // Em teste, não: o servidor de teste não tem por que bater lá fora.
  const internet = new VigiaDaInternet((ligada) => {
    servidor.log[ligada ? 'info' : 'warn'](
      ligada ? 'internet: de volta' : 'internet: sem conexão',
    )
    hub.transmitir({ tipo: 'internet', ligada })
  })
  if (ambiente.NODE_ENV !== 'test') internet.comecar()
  servidor.addHook('onClose', (_instancia, pronto) => {
    internet.parar()
    pronto()
  })

  servidor.get('/interacoes', (): readonly InteracaoDTO[] => {
    return historico.listar(PAGINA)
  })

  function diagnosticoAgora(): Diagnostico {
    const recentes = historico.listar(PAGINA)
    return {
      fase: 6,
      modeloLocal,
      nuvemHabilitada: ambiente.LLM_NUVEM_HABILITADO,
      apresentadorDeAutorizacao,
      voz,
      interacoes: interacoes.contar(),
      medianasMs: medianas(recentes),
      orcamentoTotalMs: ORCAMENTO_TOTAL_MS,
      // D10: se passar de 40%, o critério de recuperação apertou errado e
      // precisa ser revisto — não o portão.
      taxaComFatoPessoal: taxaComFato(recentes),
      escuta: ambiente.VOICE_ESCUTA === 'ligada',
      hudLeve: ambiente.ZELO_PERFIL === 'essencial',
      alarme,
    }
  }

  servidor.get('/diagnostico', (): Diagnostico => diagnosticoAgora())

  /**
   * O que fazer com um relato do pipeline, venha por POST ou por WebSocket.
   *
   * Num lugar só de propósito: dois caminhos de entrada com dois tratamentos
   * divergiriam no dia em que alguém acrescentasse um evento em apenas um.
   */
  function aplicarEventoDoPipeline(
    evento: z.infer<typeof EventoDoPipelineSchema>,
  ): void {
    if (evento.tipo === 'pronto') {
      voz = {
        ...voz,
        ativa: evento.voz,
        vistaEm: new Date().toISOString(),
      }
      hub.transmitir({ tipo: 'voz', voz })
    }

    // O pipeline é a única fonte do inventário: ele fala com o PortAudio, e o
    // painel precisa ver a lista que o agente enxerga — não uma segunda
    // consulta ao sistema, que divergiria justo quando um aparelho entra.
    if (evento.tipo === 'audio') {
      audio = evento.audio
      hub.transmitir({ tipo: 'audio', audio, escolha: escolha() })
      return
    }

    // Fala endereçada vai só para quem perguntou. Sem destino, vai para
    // todos — é o que mantém o painel do PC recebendo tudo como antes.
    if (evento.tipo.startsWith('fala.') && 'destino' in evento) {
      const destino = evento.destino
      if (destino !== undefined) {
        const satelite = satelites.get(destino)
        // Satélite que fechou a aba no meio da resposta: o áudio morre aqui.
        // Cair para transmissão geral faria a frase sair no cômodo errado.
        if (satelite !== undefined) {
          responder(satelite, { tipo: 'pipeline', evento })
        }
        return
      }
    }

    hub.transmitir({ tipo: 'pipeline', evento })
  }

  /** O pipeline de voz reporta o que está acontecendo; o painel vê ao vivo. */
  servidor.post('/pipeline', (requisicao) => {
    aplicarEventoDoPipeline(EventoDoPipelineSchema.parse(requisicao.body))
    return { ok: true }
  })

  servidor.get(
    '/audio',
    (): { audio: AudioDoPipeline; escolha: EscolhaDeAudio } => {
      return { audio, escolha: escolha() }
    },
  )

  /**
   * O que o pipeline de voz consulta para saber se o painel mudou de ideia.
   *
   * Ele pergunta no mesmo intervalo em que já vigia os dispositivos do
   * Windows — dois segundos numa rota local custam nada, e evita abrir um
   * WebSocket no processo Python só para receber duas strings. O caminho
   * painel → pipeline não existia; este é o menor que resolve.
   */
  // `warn`: a cada 2s, duas linhas de log por consulta afogavam o resto.
  servidor.get('/audio/escolha', { logLevel: 'warn' }, (): EscolhaDeAudio =>
    escolha(),
  )

  servidor.post('/audio', (requisicao) => {
    const nova = EscolhaDeAudioSchema.parse(requisicao.body)

    // `null` não apaga a escolha: quem quer voltar ao padrão do sistema manda
    // string vazia, que é uma escolha. Ignorar o nulo mantém o que já havia.
    if (nova.entrada !== null) preferencias.gravar(CHAVE_ENTRADA, nova.entrada)
    if (nova.saida !== null) preferencias.gravar(CHAVE_SAIDA, nova.saida)

    const atual = escolha()
    hub.transmitir({ tipo: 'audio', audio, escolha: atual })
    return { ok: true, escolha: atual }
  })

  /** Empurra um evento para um socket só, sem passar pelo hub. */
  function responder(socket: SocketDoPainel, evento: EventoDoPainel): void {
    try {
      socket.send(JSON.stringify(evento))
    } catch {
      // Socket que fechou no meio. Quem fecha, cancela a assinatura.
    }
  }

  function paraDTO(fato: {
    id: string
    texto: string
    origem: string
    sensibilidade: string
    registradoEm: Date
  }): FatoPessoalDTO {
    return {
      id: fato.id,
      texto: fato.texto,
      origem: fato.origem as FatoPessoalDTO['origem'],
      sensibilidade: fato.sensibilidade as FatoPessoalDTO['sensibilidade'],
      registradoEm: fato.registradoEm.toISOString(),
    }
  }

  async function listarRotinas(): Promise<RotinaDTO[]> {
    return (await rotinas.listar()).map(rotinaParaDTO)
  }

  async function buscarFatos(termo: string): Promise<FatoPessoalDTO[]> {
    const guardada = await memoria.carregar()
    return guardada.procurar(termo).map(paraDTO)
  }

  /**
   * O que o painel manda de volta pelo mesmo socket.
   *
   * Pedido do Jose: **WebSocket em vez de fetch**. Não é preferência de
   * estilo — os dois defeitos que quebraram o acesso pelo celular eram
   * exclusivos do fetch (um 401 sem cabeçalho de origem, e um preflight que
   * não autorizava `Authorization`), e o socket seguia funcionando ao lado,
   * escondendo a causa. WebSocket não faz preflight e não passa por CORS:
   * menos superfície de configuração é menos lugar para errar.
   */
  async function atender(
    socket: SocketDoPainel,
    comando: z.infer<typeof ComandoDoPainelSchema>,
    idDoSocket: string,
  ): Promise<void> {
    switch (comando.tipo) {
      case 'diagnostico.pedir':
        responder(socket, {
          tipo: 'diagnostico',
          diagnostico: diagnosticoAgora(),
        })
        return

      case 'calar':
        // O botão vermelho. Quem cala é o pipeline — ele é quem tem o
        // alto-falante — então a API só repassa.
        mandarAoPipeline({ tipo: 'calar' })
        return

      case 'memoria.buscar':
        responder(socket, {
          tipo: 'memoria',
          fatos: await buscarFatos(comando.termo),
        })
        return

      case 'memoria.esquecer': {
        await esquecerFato.executar(comando.id)
        // Devolve a lista inteira em vez de um "ok": o painel não precisa
        // adivinhar o que sobrou, e some a chance de as duas visões
        // divergirem depois de uma cascata (D4).
        responder(socket, { tipo: 'memoria', fatos: await buscarFatos('') })
        return
      }

      case 'rotina.criar':
        await rotinas.guardar(Rotina.de({ id: novoId(), ...comando.nova }))
        hub.transmitir({ tipo: 'rotinas', rotinas: await listarRotinas() })
        return

      case 'rotina.esquecer':
        await rotinas.esquecer(comando.id)
        hub.transmitir({ tipo: 'rotinas', rotinas: await listarRotinas() })
        return

      case 'audio.escolher': {
        const nova = comando.escolha
        if (nova.entrada !== null)
          preferencias.gravar(CHAVE_ENTRADA, nova.entrada)
        if (nova.saida !== null) preferencias.gravar(CHAVE_SAIDA, nova.saida)
        hub.transmitir({ tipo: 'audio', audio, escolha: escolha() })
        return
      }

      case 'ouvir.abrir':
      case 'ouvir.trecho':
      case 'ouvir.fim': {
        // A API não transcreve: ela repassa. O faster-whisper vive no
        // processo Python e já está carregado na GPU — um segundo modelo aqui
        // custaria VRAM e divergiria do primeiro na primeira atualização.
        // Reencaixado campo a campo, e não repassado inteiro: o objeto que
        // sai daqui é o que o pipeline vai ler, e um `...comando` carregaria
        // junto qualquer coisa que o schema venha a ganhar depois.
        // `origem` é o que o pipeline devolve como `destino` na resposta.
        // Sem ela, dois satélites escutando ao mesmo tempo seriam um fluxo de
        // áudio só, com dois wake words disputando o mesmo detector.
        let ordem: Record<string, unknown>
        if (comando.tipo === 'ouvir.trecho') {
          ordem = {
            tipo: 'ouvir.trecho',
            pcm: comando.pcm,
            continuo: comando.continuo,
            origem: idDoSocket,
          }
        } else if (comando.tipo === 'ouvir.abrir') {
          ordem = {
            tipo: 'ouvir.abrir',
            continuo: comando.continuo,
            origem: idDoSocket,
            nome: comando.nome ?? '',
          }
        } else {
          ordem = { tipo: 'ouvir.fim', origem: idDoSocket }
        }

        if (mandarAoPipeline(ordem) === 0) {
          // Falar ao microfone e não receber nada é o pior desfecho possível:
          // sem este aviso o usuário conclui que o microfone não funciona,
          // quando o que falta é o pipeline de voz no ar.
          responder(socket, {
            tipo: 'falha',
            acao: comando.tipo,
            mensagem:
              'O pipeline de voz não está no ar — sem ele não há como ' +
              'transcrever. Suba com `pnpm dev`.',
          })
        }
        return
      }

      case 'autorizacao.responder':
        // Sem apresentador do painel, o veredito não tem para onde ir — e
        // ignorar é o certo: o pedido expira, e expirar **nega** (D1).
        autorizacaoPeloPainel?.responder(comando.interacaoId, {
          concedida: comando.concedida,
          motivo: comando.concedida
            ? 'autorizado no painel'
            : 'negado no painel',
        })
        return
    }
  }

  servidor.get('/eventos', { websocket: true }, (socket: SocketDoPainel) => {
    const cancelar = hub.assinar(socket)
    const id = novoId()
    satelites.set(id, socket)

    const sair = (): void => {
      cancelar()
      satelites.delete(id)
      // O pipeline segura um detector de wake word por satélite. Sem este
      // aviso, um modelo ficaria na memória para um cômodo que não existe
      // mais — o tipo de vazamento que só aparece depois de um dia ligado.
      mandarAoPipeline({ tipo: 'ouvir.fechar', origem: id })
    }
    socket.on('close', sair)
    socket.on('error', sair)

    // Quem ele é, antes de qualquer outra coisa. O roteamento é do servidor,
    // mas o navegador precisa reconhecer o próprio nome para descartar fala
    // endereçada a outro cômodo.
    responder(socket, { tipo: 'identidade', id })
    // Quem abre o painel com a internet já caída precisa ver o aviso agora, e
    // não na próxima mudança.
    if (internet.ligada !== undefined) {
      responder(socket, { tipo: 'internet', ligada: internet.ligada })
    }

    // A primeira tela inteira numa mensagem, assim que o socket abre. Quatro
    // buscas viravam quatro viagens e quatro oportunidades de erro de CORS.
    void (async () => {
      responder(socket, {
        tipo: 'inicial',
        interacoes: [...historico.listar(PAGINA)],
        diagnostico: diagnosticoAgora(),
        audio,
        escolha: escolha(),
        rotinas: await listarRotinas(),
        memoria: await buscarFatos(''),
      })
    })()

    socket.on('message', (dados: unknown) => {
      void (async () => {
        let comando: z.infer<typeof ComandoDoPainelSchema>
        try {
          comando = ComandoDoPainelSchema.parse(JSON.parse(String(dados)))
        } catch {
          // Quadro malformado não derruba o socket: reconectar custaria mais
          // que ignorar um quadro.
          return
        }

        try {
          await atender(socket, comando, id)
        } catch (erro) {
          // Ação que falha em silêncio é a pior espécie: o usuário clica em
          // "esquecer", nada acontece, e nada explica por quê.
          responder(socket, {
            tipo: 'falha',
            acao: comando.tipo,
            mensagem:
              erro instanceof Error ? erro.message : 'Falha inesperada.',
          })
        }
      })()
    })
  })

  /**
   * O mesmo `/pipeline`, por WebSocket.
   *
   * O nível de áudio sai do pipeline de voz sete a oito vezes por segundo, e
   * por POST cada um custava um aperto de mão TCP para mover alguns pixels. Um
   * socket aberto troca isso por um quadro de dois bytes de cabeçalho.
   *
   * A rota HTTP continua existindo, e não é redundância: é o caminho de
   * partida (antes de o socket abrir), o de queda (se ele cair) e o que
   * qualquer `curl` usa para depurar sem cliente de WebSocket.
   */
  /**
   * O caminho de volta: a API mandando ordem para o pipeline de voz.
   *
   * Socket separado do de relatos, e não o mesmo nos dois sentidos: o cliente
   * Python tem uma thread entregando avisos e precisaria de outra lendo, e
   * `websocket-client` não promete que enviar e receber ao mesmo tempo na
   * mesma conexão seja seguro. Duas conexões custam nada e removem a dúvida.
   */
  servidor.get(
    '/pipeline/comandos',
    { websocket: true },
    (socket: SocketDeComandos) => {
      pipelines.add(socket)
      const sair = (): void => {
        pipelines.delete(socket)
      }
      socket.on('close', sair)
      socket.on('error', sair)
    },
  )

  servidor.get(
    '/pipeline/eventos',
    { websocket: true },
    (socket: SocketDoPipeline) => {
      socket.on('message', (dados: unknown) => {
        try {
          const evento = EventoDoPipelineSchema.parse(JSON.parse(String(dados)))
          aplicarEventoDoPipeline(evento)
        } catch {
          // Quadro malformado não derruba o socket: o pipeline continuaria
          // mandando, e a reconexão custaria mais que ignorar um quadro.
        }
      })
    },
  )

  return { mandarAoPipeline }
}

/**
 * Mediana, e não média: uma única volta a frio — 46s de carga do modelo, como
 * medido na fase 2 — desloca a média e esconde o comportamento normal. A
 * mediana ignora o outlier, que é justamente o que se quer aqui.
 */
/**
 * D10: "A tela de diagnóstico mede a **taxa de enunciados que carregam ≥1
 * fato pessoal**. Se passar de **40%**, o critério de recuperação apertou
 * errado e precisa ser revisto — não o portão."
 *
 * Sem esse número, ninguém percebe quando a mitigação parou de funcionar;
 * percebe só a fadiga de autorizar.
 */
function taxaComFato(historico: readonly InteracaoDTO[]): number {
  if (historico.length === 0) return 0
  const comFato = historico.filter(
    (interacao) => interacao.fatosUsados > 0,
  ).length
  return comFato / historico.length
}

function medianas(historico: readonly InteracaoDTO[]): EtapaMedida[] {
  const porEtapa = new Map<string, number[]>()
  for (const interacao of historico) {
    for (const etapa of interacao.etapas) {
      const lista = porEtapa.get(etapa.nome) ?? []
      lista.push(etapa.duracaoMs)
      porEtapa.set(etapa.nome, lista)
    }
  }

  return [...porEtapa.entries()].map(([nome, valores]) => {
    const ordenados = [...valores].sort((a, b) => a - b)
    const meio = Math.floor(ordenados.length / 2)
    const alvoMs = alvoDaEtapa(nome)
    return {
      nome,
      duracaoMs: Math.round(ordenados[meio] ?? 0),
      ...(alvoMs === undefined ? {} : { alvoMs }),
    }
  })
}
