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
} from '@iron/contracts'
import type { EstadoDoReator } from '@iron/ui'
import { useCallback, useEffect, useRef, useState } from 'react'

import { ligar, type Ligacao } from './api.js'
import { capturar, microfoneDisponivel, type Captura } from './microfone.js'

/** Quanto tempo o indicador de escuta fica aceso sem novidade do pipeline. */
const ESCUTA_EXPIRA_MS = 15_000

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

  // Lido uma vez: contexto seguro não muda no meio da sessão, e chamar a cada
  // render faria a árvore depender de uma consulta ao ambiente.
  const [podeFalar] = useState(microfoneDisponivel)
  const captura = useRef<Captura | undefined>(undefined)

  const expiracao = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const ligacao = useRef<Ligacao | undefined>(undefined)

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

          case 'pipeline':
            break
        }

        const pipeline = evento.evento
        // Qualquer relato do pipeline prova que ele está de pé.
        setPipelineVivo(true)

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

    void capturar({
      aoPedaco: (pcm) => {
        ligacao.current?.enviar({ tipo: 'ouvir.trecho', pcm })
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

  const calar = useCallback(() => {
    ligacao.current?.enviar({ tipo: 'calar' })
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
  }
}
