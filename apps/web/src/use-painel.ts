import type {
  AudioDoPipeline,
  Diagnostico,
  EscolhaDeAudio,
  FatoPessoal,
  Interacao,
  NovaRotina,
  PedidoDeAutorizacao,
  Rotina,
  VozAtiva,
} from '@zelo/contracts'
import type { EstadoDoReator } from '@zelo/ui'
import { useCallback, useEffect, useRef, useState } from 'react'

import { AltoFalante } from './alto-falante.js'
import { ligar, type Ligacao } from './api.js'
import { aberturaDecidida, abertoPeloPush } from './foto-pendente.js'
import {
  capturar,
  MicrofoneNegado,
  microfoneDisponivel,
  type Captura,
} from './microfone.js'

/**
 * Como este aparelho se chama — "cozinha", "quarto".
 *
 * Fica no navegador, e não no servidor: é uma propriedade do **lugar onde o
 * aparelho está**, e só quem está lá sabe. Guardado localmente para sobreviver
 * ao recarregamento; ausente vira o nome que o navegador der de si.
 *
 * Serve para o humano ler no console e no painel. A identidade que o
 * roteamento usa é a do socket, gerada pelo servidor — nome escolhido pelo
 * usuário pode repetir, e endereçar dois aparelhos com a mesma chave é o mesmo
 * que não endereçar.
 */
function nomeDoAparelho(): string {
  try {
    // `?comodo=cozinha` batiza e guarda. Abrir uma vez com o parâmetro basta:
    // da próxima vez o nome já está aqui. É a alternativa a uma tela de
    // configuração para um campo que se preenche uma vez na vida do aparelho.
    const pedido = new URLSearchParams(window.location.search)
      .get('comodo')
      ?.trim()
    if (pedido !== undefined && pedido !== '') {
      window.localStorage.setItem('iron:satelite', pedido.slice(0, 40))
      return pedido.slice(0, 40)
    }

    const guardado = window.localStorage.getItem('iron:satelite')
    if (guardado !== null && guardado.trim() !== '') return guardado.trim()
  } catch {
    // Navegação privada bloqueia o armazenamento. Sem nome o agente funciona
    // igual; só o console do pipeline fica menos legível.
  }
  return ''
}

/**
 * O painel está aberto de outro aparelho, e não da máquina que roda o agente?
 *
 * Decide sozinho se a escuta contínua sobe: em `localhost` o microfone desta
 * sala já é escutado pelo pipeline, e abrir um segundo caminho para o mesmo
 * áudio faria os dois detectores dispararem no mesmo "ei zelo".
 */
function ehOutroAparelho(): boolean {
  const local = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
  return !local.has(window.location.hostname)
}

/** Quanto tempo o indicador de escuta fica aceso sem novidade do pipeline. */
const ESCUTA_EXPIRA_MS = 15_000

/**
 * Quanto esperar antes de religar uma escuta que morreu sozinha.
 *
 * Curto o bastante para o usuário não notar, longo o bastante para não virar
 * laço apertado quando a causa for permanente — microfone tomado por outro
 * app, por exemplo.
 */
const RELIGAR_MS = 1_500

/** Quantas amostras a forma de onda mostra. A ~7/s, cobre uns seis segundos. */
const JANELA_DE_ONDA = 42

export interface EstadoDoPainel {
  readonly conectado: boolean
  readonly interacoes: readonly Interacao[]
  readonly diagnostico: Diagnostico | undefined
  readonly voz: VozAtiva | undefined
  readonly escuta: EstadoDoReator
  readonly confianca: number | undefined
  /**
   * Nível do som agora, de 0 a 1 — a sua voz enquanto ele escuta, a dele
   * enquanto responde. Enquanto ele escuta, confiança ainda não existe; é este
   * o dado que o Core reflete nesse instante.
   */
  readonly nivel: number
  /** Os últimos níveis, para a forma de onda. Janela curta e de tamanho fixo. */
  readonly ondas: readonly number[]
  /** Quanto da máquina o agente está usando. Campo ausente = não medido. */
  readonly maquina: {
    cpu?: number
    ram?: number
    gpu?: number
    vram?: number
  }
  /** O que ele acabou de ouvir. Aparece antes de existir resposta. */
  readonly ouviu: string | undefined
  /** As frases da resposta, na ordem em que ele as diz. */
  readonly legenda: readonly string[]
  /**
   * Pedido de abertura vindo por voz, com o instante em que chegou.
   *
   * O instante deixa o painel decidir entre o pedido falado e o clique
   * **comparando qual veio depois**, sem precisar de efeito para sincronizar
   * dois estados.
   */
  readonly painelPedido: { nome: string; em: number } | undefined
  /** "Esconda a interface", dito em voz alta. Mesmo esquema de instante. */
  readonly interfacePedida: { mostrar: boolean; em: number } | undefined
  /**
   * Se o pipeline de voz deu sinal de vida.
   *
   * Não é o mesmo que `conectado`: aquele é o socket do painel com a API, e
   * fica verde mesmo com o processo de voz desligado.
   */
  readonly pipelineVivo: boolean
  /**
   * A máquina do Zelo tem internet? `undefined` até a API dizer. É a internet
   * **dela**, medida por ela — não a deste navegador.
   */
  readonly internet: boolean | undefined
  readonly erro: string | undefined
  readonly autorizacao: PedidoDeAutorizacao | undefined
  readonly audio: AudioDoPipeline | undefined
  readonly escolhaDeAudio: EscolhaDeAudio | undefined
  readonly fatos: readonly FatoPessoal[]
  readonly rotinas: readonly Rotina[]

  readonly responder: (concedida: boolean) => void
  readonly escolherDispositivo: (escolha: EscolhaDeAudio) => void
  readonly buscarNaMemoria: (termo: string) => void
  readonly esquecerFato: (id: string) => void
  readonly criarRotina: (nova: NovaRotina) => void
  readonly esquecerRotina: (id: string) => void
  /** O botão vermelho: cala o agente no meio da resposta. */
  readonly calar: () => void

  /**
   * Se dá para falar com ele por este navegador.
   *
   * `false` no celular aberto por IP na LAN: sem contexto seguro não há
   * microfone. O botão não aparece em vez de aparecer e falhar no toque.
   */
  readonly podeFalar: boolean
  /** O microfone do navegador está aberto agora. */
  readonly falando: boolean
  /** Abre o microfone, ou fecha se já estiver aberto. */
  readonly alternarMicrofone: () => void
  /**
   * O celular está escutando "ei zelo" continuamente.
   *
   * Diferente de `falando`, que é o botão de uma frase só: aqui o microfone
   * fica aberto e o áudio atravessa a palavra de ativação do pipeline — a
   * mesma que roda para o microfone da máquina.
   */
  readonly escutandoSempre: boolean
  /** Liga ou desliga o "ei zelo" por este navegador. */
  readonly alternarEscutaContinua: () => void
  /**
   * O navegador quer um toque antes de abrir o microfone.
   *
   * Acontece uma vez por origem, e é regra do navegador — não há como abrir
   * microfone sem gesto na primeira vez. Depois disso a escuta sobe sozinha.
   */
  readonly precisaDeToque: boolean
  /**
   * Chegou fala do Zelo, mas o navegador ainda não liberou o som (o iPhone
   * só libera depois de um toque). O painel pede o toque.
   */
  readonly somBloqueado: boolean
}

/**
 * Todo o estado do painel, num lugar só.
 *
 * `use` em inglês, `Painel` em português: hook é construto do React, e o
 * `CLAUDE.md` da raiz separa domínio (português) de infraestrutura e libs
 * (inglês). O `react-hooks/rules-of-hooks` também exige o prefixo.
 *
 * **Tudo por um socket.** A API empurra a primeira tela inteira quando ele
 * abre, e os comandos voltam pelo mesmo canal — não há mais `fetch` aqui. Ver
 * `api.ts` para o porquê.
 */
export function usePainel(): EstadoDoPainel {
  const [conectado, setConectado] = useState(false)
  const [interacoes, setInteracoes] = useState<readonly Interacao[]>([])
  const [diagnostico, setDiagnostico] = useState<Diagnostico | undefined>()
  /** `false` no perfil sem escuta; `undefined` enquanto não se sabe. */
  const escutaDoPerfil = diagnostico?.escuta
  const [voz, setVoz] = useState<VozAtiva | undefined>()
  const [escuta, setEscuta] = useState<EstadoDoReator>('parado')
  const [nivel, setNivel] = useState(0)
  const [ondas, setOndas] = useState<readonly number[]>(() =>
    Array.from({ length: JANELA_DE_ONDA }, () => 0),
  )
  const [maquina, setMaquina] = useState<{
    cpu?: number
    ram?: number
    gpu?: number
    vram?: number
  }>({})
  const [ouviu, setOuviu] = useState<string | undefined>()
  const [legenda, setLegenda] = useState<readonly string[]>([])
  const [painelPedido, setPainelPedido] = useState<
    { nome: string; em: number } | undefined
  >()
  const [interfacePedida, setInterfacePedida] = useState<
    { mostrar: boolean; em: number } | undefined
  >()
  const [pipelineVivo, setPipelineVivo] = useState(false)
  const [internet, setInternet] = useState<boolean | undefined>()
  const [confianca, setConfianca] = useState<number | undefined>()
  const [erro, setErro] = useState<string | undefined>()
  const [autorizacao, setAutorizacao] = useState<
    PedidoDeAutorizacao | undefined
  >()
  const [audio, setAudio] = useState<AudioDoPipeline | undefined>()
  const [escolhaDeAudio, setEscolhaDeAudio] = useState<
    EscolhaDeAudio | undefined
  >()
  const [fatos, setFatos] = useState<readonly FatoPessoal[]>([])
  const [rotinas, setRotinas] = useState<readonly Rotina[]>([])
  const [falando, setFalando] = useState(false)
  const [escutandoSempre, setEscutandoSempre] = useState(false)

  // Lido uma vez: contexto seguro não muda no meio da sessão, e chamar a cada
  // render faria a árvore depender de uma consulta ao ambiente.
  const [podeFalar] = useState(microfoneDisponivel)
  const captura = useRef<Captura | undefined>(undefined)

  /**
   * A voz do agente saindo neste aparelho.
   *
   * Um só por sessão, e vivo entre as respostas: o iPhone só deixa criar
   * `AudioContext` dentro de um toque, e a resposta chega muito depois do
   * toque que a pediu.
   */
  const altoFalante = useRef<AltoFalante>(new AltoFalante())

  /** Se o microfone deve voltar a mandar áudio quando a fala terminar. */
  const retomarApos = useRef(false)

  /**
   * O agendamento que devolve a voz ao microfone depois de o agente falar.
   *
   * Guardado para ser cancelado: duas respostas seguidas deixavam o primeiro
   * agendamento vivo, e ele reabria o microfone no meio da segunda — bem no
   * momento em que o aparelho está tocando a voz do agente.
   */
  const retomada = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  /** Alguém pediu para parar, ou a trilha morreu sozinha? */
  const pararDeProposito = useRef(false)

  /**
   * Quem este painel é, para o servidor (fase 9).
   *
   * Num ref e não em estado: nada na tela depende disso, e mudá-lo redesenharia
   * a árvore inteira por um dado que só serve para comparar endereços.
   */
  const identidade = useRef<string | undefined>(undefined)

  /**
   * A própria `iniciarEscuta`, alcançável de dentro de si mesma.
   *
   * O `aoFim` precisa religar chamando a função que o criou. Uma referência
   * direta seria dependência circular no `useCallback`; o ref quebra o ciclo
   * sem recriar a função a cada render.
   */
  const iniciarEscutaRef = useRef<(() => void) | undefined>(undefined)

  /**
   * O navegador exigiu um toque antes de abrir o microfone.
   *
   * Não é escolha de interface: nenhum navegador entrega microfone sem um
   * gesto do usuário na primeira vez, e o iPhone continua exigindo o gesto
   * para o áudio de saída. Depois da primeira autorização a permissão fica
   * guardada para a origem, e as próximas aberturas são automáticas.
   */
  const [precisaDeToque, setPrecisaDeToque] = useState(false)
  const [somBloqueado, setSomBloqueado] = useState(false)

  const expiracao = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const ligacao = useRef<Ligacao | undefined>(undefined)

  /**
   * Qualquer toque na tela libera o som — não só o botão do microfone.
   *
   * O iPhone só deixa o áudio sair depois de um gesto. Com o painel aberto
   * pelo push (ou só olhando a câmera), ninguém tocava no microfone, e os
   * avisos do Zelo chegavam ao celular e saíam mudos (2026-10-02). Também
   * volta da Tela de Início: o iOS suspende o áudio do app em segundo plano.
   */
  useEffect(() => {
    const liberar = (): void => {
      altoFalante.current.preparar()
      setSomBloqueado(false)
    }
    const aoVoltar = (): void => {
      if (document.visibilityState === 'visible') liberar()
    }
    const opcoes = { capture: true, passive: true } as const
    document.addEventListener('pointerdown', liberar, opcoes)
    document.addEventListener('touchend', liberar, opcoes)
    document.addEventListener('keydown', liberar, opcoes)
    document.addEventListener('visibilitychange', aoVoltar)
    return () => {
      document.removeEventListener('pointerdown', liberar, opcoes)
      document.removeEventListener('touchend', liberar, opcoes)
      document.removeEventListener('keydown', liberar, opcoes)
      document.removeEventListener('visibilitychange', aoVoltar)
    }
  }, [])

  useEffect(() => {
    const atual = ligar(
      (evento) => {
        switch (evento.tipo) {
          case 'inicial':
            setInteracoes(evento.interacoes)
            setDiagnostico(evento.diagnostico)
            setVoz(evento.diagnostico.voz)
            setAudio(evento.audio)
            setEscolhaDeAudio(evento.escolha)
            setRotinas(evento.rotinas)
            setFatos(evento.memoria)
            setErro(undefined)
            return

          case 'diagnostico':
            setDiagnostico(evento.diagnostico)
            return

          case 'memoria':
            setFatos(evento.fatos)
            return

          case 'rotinas':
            setRotinas(evento.rotinas)
            return

          case 'falha':
            setErro(`${evento.acao}: ${evento.mensagem}`)
            return

          case 'voz':
            setVoz(evento.voz)
            return

          case 'interacao':
            setInteracoes((atuais) => [
              evento.interacao,
              ...atuais.filter((i) => i.id !== evento.interacao.id),
            ])
            // A interação terminou; o agente parou de escutar mesmo que o
            // pipeline não tenha mandado `silencio`.
            setEscuta('parado')
            setConfianca(undefined)
            // O diagnóstico depende do histórico inteiro, então vale pedir de
            // novo — mas só quando algo mudou de verdade.
            ligacao.current?.enviar({ tipo: 'diagnostico.pedir' })
            return

          case 'abrir':
            setPainelPedido({ nome: evento.painel, em: Date.now() })
            return

          // Nome vazio não casa com camada nenhuma: a que estiver aberta sai.
          case 'fechar':
            setPainelPedido({ nome: '', em: Date.now() })
            return

          case 'interface':
            setInterfacePedida({ mostrar: evento.mostrar, em: Date.now() })
            return

          case 'audio':
            // A lista chega do pipeline, não de uma consulta daqui: quem fala
            // com o PortAudio é ele, e duas leituras do sistema divergiriam
            // justamente quando um aparelho entra.
            setAudio(evento.audio)
            setEscolhaDeAudio(evento.escolha)
            return

          case 'autorizacao':
            // Não empilha: um pedido por vez. Dois diálogos abertos ao mesmo
            // tempo fariam a pessoa aprovar o de cima sem ler o de baixo.
            setAutorizacao(evento.pedido)
            return

          case 'identidade':
            identidade.current = evento.id
            return

          case 'internet':
            setInternet(evento.ligada)
            return

          case 'pipeline':
            break
        }

        const pipeline = evento.evento
        // Qualquer relato do pipeline prova que ele está de pé.
        setPipelineVivo(true)

        // Fala endereçada a outro cômodo não toca aqui.
        //
        // O servidor já roteia, e este descarte é a segunda tranca: se um dia
        // o roteamento errar, o sintoma seria a resposta saindo em dois
        // aparelhos ao mesmo tempo — difícil de atribuir e fácil de confundir
        // com eco.
        if (
          pipeline.tipo.startsWith('fala.') &&
          'destino' in pipeline &&
          pipeline.destino !== undefined &&
          pipeline.destino !== identidade.current
        ) {
          return
        }

        // A campainha da câmera já tocou nas caixas desta máquina. No painel
        // aberto nela mesma, tocar de novo seria a frase duas vezes na sala.
        if (
          pipeline.tipo.startsWith('fala.') &&
          'aviso' in pipeline &&
          pipeline.aviso === true &&
          !ehOutroAparelho()
        ) {
          return
        }

        if (pipeline.tipo === 'ouvindo') {
          setEscuta('ouvindo')
          setConfianca(pipeline.confianca)
          // Volta nova: o que sobrou da anterior sai da tela agora, senão a
          // legenda antiga fica embaixo do Core enquanto ele já ouve outra
          // coisa — e passa a descrever algo que não está acontecendo.
          setOuviu(undefined)
          setLegenda([])
          setNivel(0)
        } else if (pipeline.tipo === 'nivel') {
          setNivel(pipeline.valor)
          setOndas((atuais) => [...atuais.slice(1), pipeline.valor])
        } else if (pipeline.tipo === 'maquina') {
          // Substitui em vez de mesclar: o pipeline manda a leitura inteira, e
          // mesclar deixaria a GPU de uma máquina antiga presa na tela.
          setMaquina({
            ...(pipeline.cpu === undefined ? {} : { cpu: pipeline.cpu }),
            ...(pipeline.ram === undefined ? {} : { ram: pipeline.ram }),
            ...(pipeline.gpu === undefined ? {} : { gpu: pipeline.gpu }),
            ...(pipeline.vram === undefined ? {} : { vram: pipeline.vram }),
          })
        } else if (pipeline.tipo === 'fala.inicio') {
          altoFalante.current.abrir(pipeline.taxa)
          // Cala o microfone antes da primeira amostra sair. No modo "ei
          // zelo" o microfone continua aberto durante a resposta, e o que
          // ele capta é a voz do próprio agente a centímetros de distância —
          // sem isto, a resposta atravessa a palavra de ativação e vira a
          // pergunta seguinte.
          retomarApos.current = captura.current !== undefined
          // Mata a retomada da resposta anterior: se ela sobrevivesse, abriria
          // o microfone no meio desta.
          if (retomada.current !== undefined) clearTimeout(retomada.current)
          captura.current?.silenciar(true)
        } else if (pipeline.tipo === 'fala.pedaco') {
          altoFalante.current.tocar(pipeline.pcm)
          // Tocou para o vazio: o iPhone ainda não liberou o som. O painel
          // mostra o "toque para ouvir" — o próximo aviso já sai.
          if (!altoFalante.current.liberado) setSomBloqueado(true)
        } else if (pipeline.tipo === 'ocioso') {
          // O pipeline terminou. Mas o áudio dele pode ainda estar tocando
          // AQUI: `fala.fim` diz que pararam de mandar, não que parou de sair
          // som — entre os dois está a fila do navegador inteira. Voltar ao
          // repouso agora deixaria o Core parado com a voz ainda falando.
          const restante = altoFalante.current.restanteS() * 1_000
          if (restante <= 0) {
            setEscuta('parado')
          } else {
            setTimeout(() => {
              setEscuta('parado')
            }, restante)
          }
        } else if (pipeline.tipo === 'fala.fim') {
          // Espera o que já está agendado terminar de tocar, e só então
          // reabre. O evento diz que o pipeline parou de mandar, não que o
          // alto-falante parou de falar — entre os dois há a fila inteira.
          if (retomarApos.current) {
            const espera = altoFalante.current.restanteS() * 1_000 + 250
            retomarApos.current = false
            retomada.current = setTimeout(() => {
              captura.current?.silenciar(false)
            }, espera)
          }
        } else if (pipeline.tipo === 'transcrevendo') {
          setEscuta('transcrevendo')
          // Parou de captar: o anel desincha em vez de congelar no último
          // valor, que ficaria dizendo que ainda há voz entrando.
          setNivel(0)
        } else if (pipeline.tipo === 'transcrito') {
          setOuviu(pipeline.texto)
          setConfianca(pipeline.confianca)
        } else if (pipeline.tipo === 'pensando') {
          setEscuta('pensando')
        } else if (pipeline.tipo === 'falando') {
          setEscuta('falando')
          setLegenda((atuais) => [...atuais, pipeline.texto])
        } else if (pipeline.tipo === 'silencio') {
          setEscuta('parado')
          setConfianca(undefined)
        }

        // Rede de segurança: se o pipeline morrer no meio de uma captura, o
        // indicador não pode ficar aceso para sempre dizendo que ele escuta.
        if (expiracao.current !== undefined) clearTimeout(expiracao.current)
        expiracao.current = setTimeout(() => {
          setEscuta('parado')
          setConfianca(undefined)
        }, ESCUTA_EXPIRA_MS)
      },
      (ligado) => {
        setConectado(ligado)
        setErro(ligado ? undefined : 'Sem conexão com o orquestrador.')
      },
    )

    ligacao.current = atual
    return () => {
      atual.encerrar()
      ligacao.current = undefined
      if (expiracao.current !== undefined) clearTimeout(expiracao.current)
    }
  }, [])

  /**
   * Fecha o diálogo antes de a resposta chegar.
   *
   * O portão já registrou o pedido do lado da API; deixar o modal aberto
   * esperando a confirmação daria a impressão de que o clique não pegou, e o
   * segundo clique chegaria como pedido expirado.
   */
  const responder = useCallback((concedida: boolean) => {
    setAutorizacao((pedido) => {
      if (pedido !== undefined) {
        ligacao.current?.enviar({
          tipo: 'autorizacao.responder',
          interacaoId: pedido.interacaoId,
          concedida,
        })
      }
      return undefined
    })
  }, [])

  /**
   * Aplica a escolha na hora, sem esperar o eco do servidor.
   *
   * O caminho completo passa por socket, banco e ainda pela vigia do pipeline
   * — até dois segundos. Um `select` que só se mexe no fim disso parece
   * quebrado, e a pessoa clica de novo.
   */
  const escolherDispositivo = useCallback((escolha: EscolhaDeAudio) => {
    setEscolhaDeAudio((atual) => ({
      entrada: escolha.entrada ?? atual?.entrada ?? null,
      saida: escolha.saida ?? atual?.saida ?? null,
    }))
    ligacao.current?.enviar({ tipo: 'audio.escolher', escolha })
  }, [])

  const buscarNaMemoria = useCallback((termo: string) => {
    ligacao.current?.enviar({ tipo: 'memoria.buscar', termo })
  }, [])

  const esquecerFato = useCallback((id: string) => {
    ligacao.current?.enviar({ tipo: 'memoria.esquecer', id })
  }, [])

  const criarRotina = useCallback((nova: NovaRotina) => {
    ligacao.current?.enviar({ tipo: 'rotina.criar', nova })
  }, [])

  const esquecerRotina = useCallback((id: string) => {
    ligacao.current?.enviar({ tipo: 'rotina.esquecer', id })
  }, [])

  /**
   * Aperta para falar, aperta de novo para mandar.
   *
   * Segurar seria mais natural, e foi o que descartei: no celular, segurar
   * dispara seleção de texto e o menu de contexto do sistema, e um `pointerup`
   * perdido fora do botão deixaria o microfone aberto sem ninguém para fechá-lo.
   * Dois toques não têm esse estado pendurado.
   *
   * O áudio sobe em pedaços enquanto a pessoa fala, e não de uma vez no fim: o
   * pipeline acende o indicador de escuta antes de a frase terminar, e a
   * última viagem carrega 85ms em vez da frase inteira.
   */
  const alternarMicrofone = useCallback(() => {
    if (captura.current !== undefined) {
      captura.current.parar()
      return
    }

    setErro(undefined)
    setFalando(true)
    // Dentro do toque, e não quando a resposta chegar: o iPhone só libera o
    // áudio de saída durante um gesto do usuário.
    altoFalante.current.preparar()
    ligacao.current?.enviar({
      tipo: 'ouvir.abrir',
      continuo: false,
      nome: nomeDoAparelho(),
    })

    void capturar({
      aoPedaco: (pcm) => {
        ligacao.current?.enviar({ tipo: 'ouvir.trecho', pcm, continuo: false })
      },
      aoFim: () => {
        captura.current = undefined
        setFalando(false)
        setNivel(0)
        ligacao.current?.enviar({ tipo: 'ouvir.fim' })
      },
      // O Core reage à voz do celular como reage à do microfone da máquina —
      // é o mesmo dado respondendo à mesma pergunta: quanta energia sonora
      // está passando agora.
      aoNivel: setNivel,
    })
      .then((aberta) => {
        captura.current = aberta
      })
      .catch((erro: unknown) => {
        setFalando(false)
        setErro(
          erro instanceof Error
            ? erro.message
            : 'Não consegui abrir o microfone.',
        )
      })
  }, [])

  /**
   * Abre a escuta contínua — o "ei zelo" por este aparelho.
   *
   * O microfone fica aberto e o áudio sobe continuamente; quem decide se
   * alguém chamou é o **detector do pipeline**, o mesmo que escuta o microfone
   * da máquina e já está calibrado nesta voz. Um segundo detector aqui dentro
   * significaria `onnxruntime-web` e três modelos sobre uma bateria de
   * celular, para chegar a um resultado pior que o que já existe.
   *
   * **Nenhum `setState` síncrono aqui.** Esta função é chamada de dentro de um
   * efeito para a escuta subir sozinha, e o `react-hooks/set-state-in-effect`
   * proíbe — com razão. O estado muda quando o microfone abre de verdade, que
   * é também quando ele passa a ser verdade.
   */
  const iniciarEscuta = useCallback(() => {
    if (captura.current !== undefined) return

    // Dentro da mesma pilha do gesto, quando houve gesto: o iPhone só libera o
    // áudio de saída assim.
    altoFalante.current.preparar()
    ligacao.current?.enviar({
      tipo: 'ouvir.abrir',
      continuo: true,
      nome: nomeDoAparelho(),
    })

    void capturar({
      aoPedaco: (pcm) => {
        // O modo vai em **cada** pedaço, e não só no `ouvir.abrir`. Ver o
        // comentário no contrato: combinado uma vez, ele dessincronizava numa
        // reconexão e o "ei zelo" morria até alguém recarregar a página.
        ligacao.current?.enviar({ tipo: 'ouvir.trecho', pcm, continuo: true })
      },
      aoFim: () => {
        captura.current = undefined
        setEscutandoSempre(false)
        setNivel(0)
        ligacao.current?.enviar({ tipo: 'ouvir.fim' })

        // Morreu sem ninguém mandar? Religa.
        //
        // O iOS derruba a trilha de áudio por conta própria — troca de rede,
        // uma chamada entrando, a aba perdendo o foco por um instante. Quando
        // isso acontecia, a escuta simplesmente não voltava: o efeito de
        // partida não roda de novo porque as dependências dele não mudaram, e
        // só um recarregamento ressuscitava o "ei zelo".
        if (!pararDeProposito.current) {
          setTimeout(() => {
            iniciarEscutaRef.current?.()
          }, RELIGAR_MS)
        }
        pararDeProposito.current = false
      },
      aoNivel: setNivel,
    })
      .then((aberta) => {
        captura.current = aberta
        setEscutandoSempre(true)
        setPrecisaDeToque(false)
        setErro(undefined)
      })
      .catch((erro: unknown) => {
        setEscutandoSempre(false)
        // Falhou por falta de gesto ou de permissão: some o automático,
        // aparece o convite de um toque. Qualquer outra causa vira erro na
        // barra, porque um toque não resolveria.
        setPrecisaDeToque(erro instanceof MicrofoneNegado)
        if (!(erro instanceof MicrofoneNegado)) {
          setErro(
            erro instanceof Error
              ? erro.message
              : 'Não consegui abrir o microfone.',
          )
        }
      })
  }, [])

  const alternarEscutaContinua = useCallback(() => {
    if (captura.current !== undefined) {
      // Marca antes de parar: o `aoFim` religaria sozinho, e desligar que se
      // desfaz em três segundos não é desligar.
      pararDeProposito.current = true
      captura.current.parar()
      return
    }
    iniciarEscuta()
  }, [iniciarEscuta])

  useEffect(() => {
    iniciarEscutaRef.current = iniciarEscuta
  }, [iniciarEscuta])

  /**
   * A escuta sobe sozinha, como sobe no PC.
   *
   * O agente não tem botão de ligar na máquina — o pipeline escuta desde o
   * boot. Pedir um toque a cada vez que a página abre no celular seria uma
   * cerimônia que a máquina não cobra.
   *
   * **Só fora da máquina.** Aberto em `localhost`, este painel está na mesma
   * sala do microfone que o pipeline já escuta: subir a captura aqui mandaria
   * o mesmo áudio duas vezes, os dois detectores disparariam no mesmo "hey
   * zelo" e ele responderia em dobro. É o mesmo motivo da tranca de
   * instância única em `voice/principal.py`.
   *
   * Depende de `conectado` porque sem socket não há para onde mandar o áudio,
   * e porque a reconexão é o gatilho natural para tentar de novo.
   */
  const [aberturaConhecida, setAberturaConhecida] = useState(false)
  useEffect(() => {
    let viva = true
    void aberturaDecidida.then(() => {
      if (viva) setAberturaConhecida(true)
    })
    return () => {
      viva = false
    }
  }, [])

  useEffect(() => {
    // Aberto por um push da câmera: quem tocou quer ver a foto, não conversar.
    // Subir o microfone aqui fazia o iPhone pedir a permissão de novo a cada
    // notificação tocada — o "refresh pedindo permissões" de 2026-09-30. Por
    // isso a escuta **espera** saber como a página abriu: no iPhone, o push
    // pode se anunciar só depois da carga (ver `foto-pendente.ts`). A escuta
    // volta no botão, ou na próxima abertura normal.
    if (!aberturaConhecida || abertoPeloPush()) return
    if (!podeFalar || !conectado || !ehOutroAparelho()) return
    // Perfil sem escuta: ninguém do outro lado para transcrever.
    if (escutaDoPerfil === false) return

    // Já capturando quer dizer que o socket caiu e voltou por baixo de uma
    // escuta viva. O pipeline pode ter perdido o `ouvir.abrir`; reafirmar
    // custa uma mensagem e evita o telefone transmitir para o vazio.
    if (captura.current !== undefined) {
      ligacao.current?.enviar({
        tipo: 'ouvir.abrir',
        continuo: true,
        nome: nomeDoAparelho(),
      })
      return
    }
    iniciarEscuta()
  }, [aberturaConhecida, podeFalar, conectado, iniciarEscuta, escutaDoPerfil])

  const calar = useCallback(() => {
    ligacao.current?.enviar({ tipo: 'calar' })
    // Cala os dois alto-falantes: o da máquina pelo pipeline, o deste aparelho
    // aqui mesmo. Mandar só o comando deixaria o celular terminando a frase
    // que o usuário acabou de interromper.
    altoFalante.current.calar()
    retomarApos.current = false
    captura.current?.silenciar(false)
    // Sai de "falando" na hora, sem esperar o pipeline confirmar. O áudio
    // ainda em voo termina o bloco atual — abortá-lo no meio daria um estalo —
    // e uma tela que continua dizendo "RESPONDENDO" depois do clique parece
    // que o botão não pegou.
    setEscuta('parado')
  }, [])

  return {
    conectado,
    interacoes,
    diagnostico,
    voz,
    escuta,
    confianca,
    nivel,
    ondas,
    maquina,
    ouviu,
    legenda,
    painelPedido,
    interfacePedida,
    pipelineVivo,
    internet,
    erro,
    autorizacao,
    audio,
    escolhaDeAudio,
    fatos,
    rotinas,
    responder,
    escolherDispositivo,
    buscarNaMemoria,
    esquecerFato,
    criarRotina,
    esquecerRotina,
    calar,
    podeFalar,
    falando,
    alternarMicrofone,
    escutandoSempre,
    alternarEscutaContinua,
    precisaDeToque,
    somBloqueado,
  }
}
