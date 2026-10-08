import { WebSocket } from 'node:http'

import type { ControleDaCamera } from '../../domain/ports/controle-da-camera.js'
import type { FonteDaCamera } from './cameras-salvas.js'

/**
 * Quem assiste a câmera pelo painel. A API repassa, não interpreta: o quadro
 * binário vai ao navegador do jeito que a ponte o montou.
 */
export interface Espectador {
  video(quadro: Uint8Array, chave: boolean): void
  audio(quadro: Uint8Array): void
  evento(texto: string): void
}

export type Direcao = 'CIMA' | 'BAIXO' | 'ESQUERDA' | 'DIREITA'

export const DIRECOES: ReadonlySet<string> = new Set([
  'CIMA',
  'BAIXO',
  'ESQUERDA',
  'DIREITA',
])

export interface DeteccaoNaCamera {
  readonly confianca: number
  readonly quantidade: number
}

/** A foto da passagem — sai quando a pessoa entrou inteira no quadro. */
export interface FotoNaCamera {
  /** O quadro inteiro, com as pessoas marcadas. */
  readonly original?: Uint8Array
  /** O rosto de perto, ou a pessoa inteira ampliada. */
  readonly recorte?: Uint8Array
  /** SFace — só com rosto de frente. */
  readonly assinatura?: readonly number[]
  /** Re-identificação do corpo inteiro. */
  readonly aparencia?: readonly number[]
  /** A trilha do rastreador em que o fotografado está — onde o nome pendura. */
  readonly trilha?: number
  /** A qualidade do rosto (0 a 1), se havia rosto. */
  readonly qualidade?: number
  /** O rosto alinhado e o corpo, pequenos — as fotos de uma amostra. */
  readonly miniatura?: Uint8Array
  readonly corpo?: Uint8Array
  /** Está agora na zona da campainha / da invasão (2026-10-03). */
  readonly naPorta?: boolean
  readonly naInvasao?: boolean
  /**
   * Todos os que estão na foto (2026-10-05): a caixa de cada um e, dos que
   * não são o fotografado, o rosto e a roupa — para o dono dar nome a cada um.
   */
  readonly pessoas?: readonly PessoaNaFoto[]
}

/** Uma das pessoas da foto: onde está e, se analisada, o rosto e a roupa. */
export interface PessoaNaFoto {
  readonly trilha: number
  /** De 0 a 1, a partir do canto de cima à esquerda. */
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  /** A confiança escrita na caixa da foto. */
  readonly confianca?: number
  readonly assinatura?: readonly number[]
  readonly aparencia?: readonly number[]
  readonly qualidade?: number
  readonly miniatura?: Uint8Array
  readonly corpo?: Uint8Array
}

/** Alguém chegou à grade da varanda vindo da rua — a campainha. */
export interface ChegadaNaPortaDaCamera {
  readonly trilha?: number
  /** O nome que o overlay já dava a essa trilha. */
  readonly nome?: string
  /** `entrou` pela grade, ou ficou `parada` nela. */
  readonly motivo: string
}

/** O rosto visto de novo no meio da passagem — reconhecer outra vez. */
export interface RostoNaCamera {
  readonly trilha: number
  /** Sem rosto de frente, só a roupa vem. */
  readonly assinatura?: readonly number[]
  readonly aparencia?: readonly number[]
  readonly qualidade?: number
  readonly miniatura?: Uint8Array
  readonly corpo?: Uint8Array
  /** Está agora na zona da campainha / da invasão (2026-10-03). */
  readonly naPorta?: boolean
  readonly naInvasao?: boolean
}

/** O tipo que o YOLO deu ao veículo. */
export type TipoDoVeiculoNaCamera = 'carro' | 'moto' | 'veiculo'

/**
 * Um veículo na câmera (2026-10-02). `passagem` é o número que a ponte dá a
 * cada veículo em cena — é por ele que a foto, a placa e a saída se encontram.
 */
export interface VeiculoNaCamera {
  readonly passagem: number
  readonly tipo: TipoDoVeiculoNaCamera
  readonly confianca: number
}

export interface FotoDoVeiculoNaCamera extends VeiculoNaCamera {
  readonly original?: Uint8Array
  readonly ampliada?: Uint8Array
  readonly ampliadaEPlaca: boolean
  readonly placa?: string
  readonly placaCerta: boolean
  readonly certezaDaPlaca?: number
  readonly leituras: number
  readonly cor?: string
  /** Todos os veículos da foto, pelo número da passagem de cada um. */
  readonly naFoto?: readonly {
    readonly passagem: number
    readonly x: number
    readonly y: number
    readonly w: number
    readonly h: number
    readonly confianca?: number
  }[]
}

/** Uma amostra do cadastro da Biometria, vinda da ponte. */
export interface AmostraDaPonte {
  readonly tipo: 'rosto' | 'roupa'
  readonly vetor: number[]
  readonly qualidade?: number
  readonly foto?: Uint8Array
}

export interface OuvintesDaCamera {
  aoDetectar(deteccao: DeteccaoNaCamera): void
  aoFotografar(foto: FotoNaCamera): void
  aoReverRosto?(rosto: RostoNaCamera): void
  /** O rosto ampliado da última foto, refeito pelo GFPGAN — só para ver. */
  aoMelhorarRosto?(jpeg: Uint8Array): void
  /** O cadastro da Biometria: uma amostra nova da pessoa diante da câmera. */
  aoColetar?(amostra: AmostraDaPonte): void
  aoTerminarAColeta?(): void
  /** A foto do navegador analisada: a amostra, ou por que não serviu. */
  aoAnalisar?(id: string, resultado: AmostraDaPonte | string): void
  aoChegarNaPorta?(chegada: ChegadaNaPortaDaCamera): void
  /** Alguém pisou na zona de invasão — a sirene. */
  aoInvadir?(chegada: ChegadaNaPortaDaCamera): void
  aoSair(duracaoS: number): void
  /** Um veículo chegou: a placa ainda está sendo lida. */
  aoVerVeiculo?(veiculo: VeiculoNaCamera): void
  aoFotografarVeiculo?(foto: FotoDoVeiculoNaCamera): void
  /** A placa ficou certa depois da foto. */
  aoLerPlaca?(lida: {
    readonly passagem: number
    readonly placa: string
    readonly ampliada?: Uint8Array
  }): void
  aoSairVeiculo?(saida: {
    readonly passagem: number
    readonly duracaoS: number
  }): void
  /** O modo de seguir desligou sozinho (a pessoa sumiu). */
  aoPararDeSeguir?(motivo: string): void
}

const QUADRO_CHAVE = 0x01
const AUDIO = 0x02

/** Um espectador que não assiste: mantém a detecção rodando sem painel aberto. */
const VIGIA: Espectador = {
  video: () => undefined,
  audio: () => undefined,
  evento: () => undefined,
}

/** Outro espectador que não assiste: segura a sessão para um pedido por voz. */
const PEDIDO_POR_VOZ: Espectador = {
  video: () => undefined,
  audio: () => undefined,
  evento: () => undefined,
}

/** Os que seguram a câmera aberta sem olhar para ela. */
const NAO_ASSISTEM: ReadonlySet<Espectador> = new Set([VIGIA, PEDIDO_POR_VOZ])

/**
 * O giro por voz: cinco passos no ritmo do botão segurado (200ms), um
 * segundo de motor.
 */
const PASSOS_POR_GIRO = 5

/** Quanto a sessão fica de pé depois de um giro pedido com a câmera fechada. */
const SEGURAR_DEPOIS_DO_GIRO_MS = 30_000

/**
 * Teto do modo de seguir sem ninguém assistindo. A ponte desliga sozinha
 * quando a pessoa some; o teto é para o caso de ela não dizer.
 */
const SEGURAR_SEGUINDO_MS = 10 * 60_000

/** Pedidos que chegam com o socket ainda abrindo. Mais que isso é rajada. */
const MAXIMO_DE_PENDENTES = 20

/**
 * A foto do mosaico do console do `essencial` (spec E5): a mesma serve a quem
 * pedir dentro deste prazo — o PC e o celular olhando juntos pedem uma só à
 * ponte. E quanto se espera por ela antes de desistir.
 */
const MINIATURA_VALE_MS = 2_000
const PRAZO_DA_MINIATURA_MS = 2_000

/**
 * Um socket só com a ponte da câmera, aberto enquanto houver espectador.
 *
 * **Um, e não um por aba.** A ponte abre uma sessão com a câmera por conexão
 * que chega, e duas sessões para o mesmo aparelho colidem (medido no
 * SAFE_HOUSE). O celular e o PC assistindo juntos dividem esta conexão.
 *
 * O último a sair fecha o socket; é a ponte que decide, depois de um tempo
 * ociosa, soltar a câmera e a GPU.
 */
/** Os FPS que o painel oferece para o vídeo (0 = todos os da câmera). */
export const FPS_DO_VIDEO_ACEITOS: ReadonlySet<number> = new Set([
  0, 5, 10, 15, 20, 25, 30,
])

export class PonteDaCamera implements ControleDaCamera {
  readonly #url: string
  #ouvintes: OuvintesDaCamera | undefined
  readonly #espectadores = new Map<
    Espectador,
    { precisaDeChave: boolean; soVideo: boolean; pausado?: boolean }
  >()
  /**
   * Todos os que assistem pediram **só o vídeo** — os azulejos do mosaico
   * numa máquina de perfil baixo. O YOLO desta câmera fica parado enquanto
   * for assim; a vigilância, a voz e quem abre a câmera sozinha contam como
   * quem quer detecção, e basta um deles para ela voltar.
   *
   * É de agora, não do cadastro: o que o dono escolheu vigiar (`#fonte`)
   * continua salvo como estava.
   */
  #soVideo = false
  /**
   * Ninguém está **assistindo**: só a vigilância contínua ou um pedido por
   * voz seguram a câmera. A ponte é avisada e deixa de codificar o vídeo —
   * o H.264 de cada câmera vigiada era trabalho da placa e do processador
   * para esta classe jogar fora (2026-10-07, notebook i5/Iris: duas câmeras
   * vigiadas enchiam o processador). A detecção, as fotos e os avisos não
   * mudam: saem do quadro decodificado.
   */
  #semVideo = false
  #socket: WebSocket | undefined
  #reconectar: ReturnType<typeof setTimeout> | undefined
  #ultimoEstado: string | undefined
  #sairDaVigilancia: (() => void) | undefined
  #pendentes: string[] = []
  #seguindo = false
  #soltarPedido: (() => void) | undefined
  #prazoDoPedido: ReturnType<typeof setTimeout> | undefined
  #fonte: FonteDaCamera | undefined
  #reiniciarNaProxima = false
  /**
   * Quadros/s do vídeo para quem assiste, escolhido no painel (branch aux,
   * 2026-10-07). `undefined`: ninguém escolheu — vale o `CAMERA_VIDEO_FPS` da
   * ponte. A detecção não muda: só o encode e o desenho no navegador.
   */
  #fpsDoVideo: number | undefined
  /** A última foto do mosaico (E5) e os pedidos dela esperando a ponte. */
  #miniatura: { jpeg: Buffer; em: number } | undefined
  #miniaturaEmCurso: Promise<Buffer | undefined> | undefined
  readonly #pedidosDeMiniatura = new Map<
    number,
    (jpeg: Buffer | undefined) => void
  >()
  #proximoPedido = 1

  /**
   * Nasce sem ouvintes: o `ProcessarEnunciado` precisa dela (o PTZ por voz)
   * antes de o servidor existir, e quem ouve as passagens é montado depois,
   * junto com as rotas (`ouvir`).
   */
  constructor(url: string) {
    this.#url = url
  }

  ouvir(ouvintes: OuvintesDaCamera): void {
    this.#ouvintes = ouvintes
  }

  /**
   * "Reiniciar": a ponte fecha a sessão desta câmera e abre outra, mesmo que
   * ela pareça viva — o botão do painel e o "as câmeras estão com erro".
   */
  reiniciar(): void {
    this.#reiniciarNaProxima = true
    const socket = this.#socket
    if (socket === undefined) return
    this.#socket = undefined
    this.#ultimoEstado = undefined
    socket.close()
    for (const estado of this.#espectadores.values()) {
      estado.precisaDeChave = true
    }
    this.#conectar()
  }

  /** O que o dono escolheu vigiar nesta câmera — o cadastro. */
  #alvosSalvos(): { pessoas: boolean; veiculos: boolean } {
    return {
      pessoas: this.#fonte?.vigiarPessoas !== false,
      veiculos: this.#fonte?.vigiarVeiculos !== false,
    }
  }

  /** O que a ponte detecta agora: o cadastro, ou nada enquanto for só vídeo. */
  #alvosDeAgora(): { pessoas: boolean; veiculos: boolean } {
    return this.#soVideo
      ? { pessoas: false, veiculos: false }
      : this.#alvosSalvos()
  }

  /** Alguém entrou, saiu ou mudou de ideia: confere se o YOLO deve rodar. */
  #acertarDeteccao(): void {
    const espectadores = [...this.#espectadores.values()]
    const soVideo =
      espectadores.length > 0 &&
      espectadores.every((espectador) => espectador.soVideo)
    if (soVideo === this.#soVideo) return
    this.#soVideo = soVideo
    this.#mandar({ tipo: 'alvos', ...this.#alvosDeAgora() })
  }

  /** Só o vídeo é o que **todos** pediram agora. */
  get soVideo(): boolean {
    return this.#soVideo
  }

  /** Alguém entrou ou saiu: confere se ainda há quem assista ao vídeo. */
  #acertarVideo(): void {
    const semVideo =
      this.#espectadores.size > 0 &&
      [...this.#espectadores.entries()].every(
        ([espectador, estado]) =>
          NAO_ASSISTEM.has(espectador) || estado.pausado === true,
      )
    if (semVideo === this.#semVideo) return
    this.#semVideo = semVideo
    this.#mandar({ tipo: 'video', ligar: !semVideo })
  }

  /** A ponte não está codificando vídeo: só a vigilância segura a câmera. */
  get semVideo(): boolean {
    return this.#semVideo
  }

  /**
   * O azulejo do mosaico liga ou desliga a detecção para si — o botão "YOLO"
   * de cada câmera.
   */
  querDeteccao(espectador: Espectador, quer: boolean): void {
    const estado = this.#espectadores.get(espectador)
    if (estado === undefined) return
    estado.soVideo = !quer
    this.#acertarDeteccao()
  }

  /**
   * O painel escondido ou parado há minutos pausa o próprio vídeo (spec E6,
   * perfil essencial): ele continua recebendo o estado e os eventos, mas não
   * conta como quem assiste — sem ninguém assistindo, a ponte para de
   * codificar. Ao voltar, recomeça de um quadro-chave.
   */
  pausarVideo(espectador: Espectador, pausado: boolean): void {
    const estado = this.#espectadores.get(espectador)
    if (estado === undefined || (estado.pausado === true) === pausado) return
    estado.pausado = pausado
    if (!pausado) estado.precisaDeChave = true
    this.#acertarVideo()
    if (!pausado) this.#mandar({ tipo: 'quadro-chave' })
  }

  /** Abre a câmera mesmo sem ninguém assistindo, por `ms` — o reparo por voz. */
  acordar(ms: number): void {
    this.#segurar(ms)
  }

  /** A última notícia da ponte: ao vivo, conectando, erro — e o porquê. */
  get situacao(): { fase: string; mensagem?: string } | undefined {
    if (this.#ultimoEstado === undefined) return undefined
    try {
      const estado = JSON.parse(this.#ultimoEstado) as {
        fase?: unknown
        mensagem?: unknown
      }
      return typeof estado.fase === 'string'
        ? {
            fase: estado.fase,
            ...(typeof estado.mensagem === 'string'
              ? { mensagem: estado.mensagem }
              : {}),
          }
        : undefined
    } catch {
      return undefined
    }
  }

  /**
   * Alguém conta com esta câmera agora — o painel, a vigilância ou um pedido
   * por voz. Sem ninguém, ela fica parada de propósito.
   */
  get esperada(): boolean {
    return this.#espectadores.size > 0
  }

  /** Socket aberto e a ponte dizendo "ao vivo" — com vídeo chegando. */
  get noAr(): boolean {
    return (
      this.#socket?.readyState === WebSocket.OPEN &&
      this.situacao?.fase === 'ao_vivo'
    )
  }

  /**
   * A foto do mosaico do console (spec E5): o último quadro que a detecção
   * viu, em JPEG pequeno. **Nunca abre a câmera**: sem conexão com a ponte
   * (ninguém assiste e ela não está na vigilância), ou sem detecção rodando,
   * não há foto — `undefined`.
   */
  miniatura(agora = Date.now()): Promise<Buffer | undefined> {
    const guardada = this.#miniatura
    if (guardada !== undefined && agora - guardada.em < MINIATURA_VALE_MS) {
      return Promise.resolve(guardada.jpeg)
    }
    if (this.#socket?.readyState !== WebSocket.OPEN) {
      return Promise.resolve(undefined)
    }
    if (this.#miniaturaEmCurso !== undefined) return this.#miniaturaEmCurso
    const pedido = this.#proximoPedido
    this.#proximoPedido += 1
    const emCurso = new Promise<Buffer | undefined>((resolver) => {
      const prazo = setTimeout(() => {
        this.#pedidosDeMiniatura.delete(pedido)
        resolver(undefined)
      }, PRAZO_DA_MINIATURA_MS)
      this.#pedidosDeMiniatura.set(pedido, (jpeg) => {
        clearTimeout(prazo)
        this.#pedidosDeMiniatura.delete(pedido)
        if (jpeg !== undefined) this.#miniatura = { jpeg, em: Date.now() }
        resolver(jpeg)
      })
    }).finally(() => {
      this.#miniaturaEmCurso = undefined
    })
    this.#miniaturaEmCurso = emCurso
    this.#mandar({ tipo: 'miniatura', pedido })
    return emCurso
  }

  /** A câmera saiu da lista: solta a sessão, a vigilância e os pedidos. */
  encerrar(): void {
    this.vigiar(false)
    clearTimeout(this.#prazoDoPedido)
    this.#soltarPedido = undefined
    this.#espectadores.clear()
    this.#desligar()
  }

  /**
   * A zona desenhada no painel — da porta, de invasão ou de ignorar —,
   * aplicada na hora: a ponte troca a vigia sem reabrir a câmera.
   */
  definirZona(
    zona: string,
    qual: 'porta' | 'invasao' | 'ignorar' = 'porta',
  ): void {
    const campo =
      qual === 'invasao'
        ? 'zonaDeInvasao'
        : qual === 'ignorar'
          ? 'zonaDeIgnorar'
          : 'zonaDaPorta'
    // Vazia continua no campo: sem ele, a próxima conexão com a ponte caía na
    // zona do `.env`, e a zona apagada voltava (2026-10-02).
    if (this.#fonte !== undefined)
      this.#fonte = { ...this.#fonte, [campo]: zona }
    this.#mandar({ tipo: 'zona', zona, qual })
  }

  /**
   * O que vigiar — pessoas, veículos ou os dois — aplicado na hora: a ponte
   * troca as classes do YOLO sem reabrir a câmera.
   */
  definirAlvos(pessoas: boolean, veiculos: boolean): void {
    if (this.#fonte !== undefined) {
      const {
        vigiarPessoas: _pessoas,
        vigiarVeiculos: _veiculos,
        ...resto
      } = this.#fonte
      this.#fonte = {
        ...resto,
        ...(pessoas ? {} : { vigiarPessoas: false }),
        ...(veiculos ? {} : { vigiarVeiculos: false }),
      }
    }
    // Com todos em "só vídeo", a escolha fica salva e a ponte segue parada.
    this.#mandar({ tipo: 'alvos', ...this.#alvosDeAgora() })
  }

  /**
   * Qual câmera abrir — escolhida no "Config. Câmera".
   *
   * Vai na primeira mensagem de cada conexão. Trocada com o socket aberto, a
   * API reconecta: é a ponte que troca a transmissão, e ela só olha a fonte
   * quando alguém chega.
   */
  definirFonte(fonte: FonteDaCamera): void {
    const mudou = JSON.stringify(fonte) !== JSON.stringify(this.#fonte)
    this.#fonte = fonte
    const socket = this.#socket
    if (!mudou || socket === undefined) return
    this.#socket = undefined
    this.#ultimoEstado = undefined
    socket.close()
    for (const estado of this.#espectadores.values()) {
      estado.precisaDeChave = true
    }
    this.#conectar()
  }

  /**
   * Devolve a função de sair. `soVideo`: este espectador não precisa do YOLO
   * (o azulejo do mosaico além do teto do perfil).
   */
  assistir(espectador: Espectador, soVideo = false): () => void {
    // Quem chega no meio da transmissão só decodifica a partir de um IDR.
    this.#espectadores.set(espectador, { precisaDeChave: true, soVideo })
    this.#acertarDeteccao()
    // Antes do pedido de quadro-chave, logo abaixo: a ponte volta a
    // codificar e o primeiro quadro já sai inteiro.
    this.#acertarVideo()
    if (this.#ultimoEstado !== undefined) espectador.evento(this.#ultimoEstado)

    if (this.#socket === undefined) {
      this.#conectar()
    } else {
      this.pedirQuadroChave()
    }

    return () => {
      this.#espectadores.delete(espectador)
      if (this.#espectadores.size === 0) {
        this.#desligar()
      } else {
        this.#acertarDeteccao()
        this.#acertarVideo()
      }
    }
  }

  /**
   * Vigilância contínua: a câmera e o YOLO rodando com o painel fechado.
   *
   * Sem ela, só há aviso de pessoa enquanto alguém assiste — o que tira o
   * sentido de avisar o celular. Com ela, a GPU fica ocupada o tempo todo
   * (~1GB e ~30ms por quadro), e por isso é o dono quem liga.
   */
  vigiar(ligada: boolean): void {
    if (ligada && this.#sairDaVigilancia === undefined) {
      this.#sairDaVigilancia = this.assistir(VIGIA)
    } else if (!ligada && this.#sairDaVigilancia !== undefined) {
      this.#sairDaVigilancia()
      this.#sairDaVigilancia = undefined
    }
  }

  get vigiando(): boolean {
    return this.#sairDaVigilancia !== undefined
  }

  /**
   * O FPS do vídeo desta câmera para quem assiste (0 = todos os da câmera).
   * Vale para todos os que assistem a ela: o encode é um só por câmera.
   */
  definirFpsDoVideo(fps: number): void {
    if (!FPS_DO_VIDEO_ACEITOS.has(fps) || fps === this.#fpsDoVideo) return
    this.#fpsDoVideo = fps
    this.#mandar({ tipo: 'fps_do_video', fps })
  }

  get fpsDoVideo(): number | undefined {
    return this.#fpsDoVideo
  }

  /** O decodificador do navegador perdeu o fio e precisa recomeçar. */
  pedirQuadroChave(espectador?: Espectador): void {
    if (espectador !== undefined) {
      const estado = this.#espectadores.get(espectador)
      if (estado !== undefined) estado.precisaDeChave = true
    }
    this.#mandar({ tipo: 'quadro-chave' })
  }

  /** Um passo de PTZ. O ritmo é da ponte, que descarta o que vier cedo demais. */
  mover(direcao: Direcao): void {
    this.#mandar({ tipo: 'ptz', direcao })
  }

  /**
   * O giro pedido por voz. Com a câmera fechada, acorda a sessão e a segura
   * por um tempo — a ponte espera o canal subir antes do primeiro passo.
   */
  girar(direcao: Direcao): void {
    this.#segurar(SEGURAR_DEPOIS_DO_GIRO_MS)
    this.#mandar({ tipo: 'ptz', direcao, passos: PASSOS_POR_GIRO })
  }

  seguir(ligar: boolean): void {
    this.#seguindo = ligar
    // Seguir precisa do YOLO rodando, e ele só roda com a sessão de pé. Ao
    // parar, a sessão ainda fica um pouco: o dono acabou de olhar.
    this.#segurar(ligar ? SEGURAR_SEGUINDO_MS : SEGURAR_DEPOIS_DO_GIRO_MS)
    this.#mandar({ tipo: 'seguir', ligar })
  }

  get seguindo(): boolean {
    return this.#seguindo
  }

  /**
   * Quem está na trilha — o overlay passa a escrever o nome e a semelhança
   * embaixo do "Pessoa NN%". A ponte apaga ao fim da passagem.
   */
  rotular(
    trilha: number,
    nome: string,
    semelhanca: number,
    por: 'rosto' | 'aparencia',
  ): void {
    this.#mandar({ tipo: 'identidade', trilha, nome, semelhanca, por })
  }

  /**
   * O veículo desta passagem foi identificado pela placa: o overlay fica
   * verde e escreve placa, nome, modelo e cor.
   */
  rotularVeiculo(
    passagem: number,
    rotulo: {
      readonly nome?: string
      readonly placa?: string
      readonly modelo?: string
      readonly ano?: string
      readonly cor?: string
      readonly situacao?: 'regular' | 'irregular'
    },
  ): void {
    this.#mandar({ tipo: 'identidade_veiculo', passagem, ...rotulo })
  }

  /** O cadastro da Biometria: a ponte junta a pessoa à frente por `segundos`. */
  coletar(segundos: number): void {
    this.#segurar((segundos + 10) * 1000)
    this.#mandar({ tipo: 'coletar', segundos })
  }

  /** Uma foto do navegador: a ponte acha o rosto e devolve a amostra. */
  analisar(id: string, jpeg: Uint8Array): void {
    this.#segurar(20_000)
    this.#mandar({
      tipo: 'analisar',
      id,
      jpeg: Buffer.from(jpeg).toString('base64'),
    })
  }

  /** Mantém a sessão de pé por `ms`, mesmo sem ninguém assistindo. */
  #segurar(ms: number): void {
    this.#soltarPedido ??= this.assistir(PEDIDO_POR_VOZ)
    clearTimeout(this.#prazoDoPedido)
    this.#prazoDoPedido = setTimeout(() => {
      this.#prazoDoPedido = undefined
      this.#soltarPedido?.()
      this.#soltarPedido = undefined
    }, ms)
  }

  #mandar(pedido: Record<string, unknown>): void {
    const texto = JSON.stringify(pedido)
    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(texto)
    } else if (
      this.#socket !== undefined &&
      this.#pendentes.length < MAXIMO_DE_PENDENTES
    ) {
      // Abrindo: o pedido por voz é justamente o que acorda a câmera, e
      // descartá-lo aqui faria o "mova para a direita" não mover nada.
      this.#pendentes.push(texto)
    }
  }

  #conectar(): void {
    const socket = new WebSocket(this.#url)
    socket.binaryType = 'arraybuffer'
    this.#socket = socket

    socket.addEventListener('open', () => {
      // Antes de tudo: a ponte decide qual câmera abrir por esta mensagem.
      if (this.#fonte !== undefined) {
        socket.send(
          JSON.stringify({
            tipo: 'fonte',
            ...this.#fonte,
            // Só vídeo: a ponte nem carrega o YOLO desta câmera.
            ...(this.#soVideo
              ? { vigiarPessoas: false, vigiarVeiculos: false }
              : {}),
            ...(this.#reiniciarNaProxima ? { reiniciar: true } : {}),
          }),
        )
        this.#reiniciarNaProxima = false
      }
      // Conexão nova nasce com vídeo: se só a vigilância está aqui, avisa.
      if (this.#semVideo) {
        socket.send(JSON.stringify({ tipo: 'video', ligar: false }))
      }
      // E o FPS escolhido no painel, pelo mesmo motivo.
      if (this.#fpsDoVideo !== undefined) {
        socket.send(
          JSON.stringify({ tipo: 'fps_do_video', fps: this.#fpsDoVideo }),
        )
      }
      // A ponte pode ter reiniciado: o modo de seguir é reafirmado.
      if (this.#seguindo) {
        socket.send(JSON.stringify({ tipo: 'seguir', ligar: true }))
      }
      for (const texto of this.#pendentes) socket.send(texto)
      this.#pendentes = []
    })

    socket.addEventListener('message', (mensagem: MessageEvent) => {
      const dado: unknown = mensagem.data
      if (typeof dado === 'string') {
        this.#aoEvento(dado)
      } else if (dado instanceof ArrayBuffer) {
        this.#aoQuadro(new Uint8Array(dado))
      }
    })

    socket.addEventListener('close', () => {
      if (this.#socket !== socket) return
      this.#socket = undefined
      if (this.#espectadores.size === 0) return

      // A ponte caiu, ou a câmera falhou e ela encerrou a sessão. Quem está
      // olhando precisa saber que não é a imagem que congelou.
      this.#repassar(
        JSON.stringify({
          tipo: 'estado',
          fase: 'erro',
          mensagem:
            this.#ultimoEstado === undefined
              ? 'a ponte da câmera não respondeu — ela está no ar?'
              : 'a conexão com a câmera caiu, tentando de novo…',
        }),
      )
      for (const estado of this.#espectadores.values()) {
        estado.precisaDeChave = true
      }
      this.#reconectar = setTimeout(() => {
        this.#reconectar = undefined
        if (this.#espectadores.size > 0 && this.#socket === undefined) {
          this.#conectar()
        }
      }, 3_000)
    })
  }

  #desligar(): void {
    if (this.#reconectar !== undefined) {
      clearTimeout(this.#reconectar)
      this.#reconectar = undefined
    }
    const socket = this.#socket
    this.#socket = undefined
    this.#ultimoEstado = undefined
    this.#pendentes = []
    // Sessão fechada é YOLO parado: não há mais o que seguir.
    this.#seguindo = false
    // A próxima conexão nasce com vídeo, e quem entrar primeiro decide.
    this.#semVideo = false
    // Câmera fechada não guarda foto (E4/E5); quem esperava, desiste agora.
    this.#miniatura = undefined
    for (const responder of [...this.#pedidosDeMiniatura.values()]) {
      responder(undefined)
    }
    socket?.close()
  }

  #aoEvento(texto: string): void {
    let evento: {
      tipo?: unknown
      confianca?: unknown
      quantidade?: unknown
      foto?: unknown
      pessoas?: unknown
      rosto?: unknown
      assinatura?: unknown
      aparencia?: unknown
      duracaoS?: unknown
      trilha?: unknown
      qualidade?: unknown
      miniatura?: unknown
      corpo?: unknown
      jpeg?: unknown
      id?: unknown
      roupa?: unknown
      ligado?: unknown
      motivo?: unknown
      nome?: unknown
      passagem?: unknown
      classe?: unknown
      ampliada?: unknown
      ampliadaEPlaca?: unknown
      placa?: unknown
      placaCerta?: unknown
      certezaDaPlaca?: unknown
      leituras?: unknown
      cor?: unknown
      veiculos?: unknown
      naPorta?: unknown
      naInvasao?: unknown
      pedido?: unknown
    }
    try {
      evento = JSON.parse(texto) as typeof evento
    } catch {
      return
    }

    // A foto do mosaico (E5) é resposta a um pedido daqui: não vai ao painel.
    if (evento.tipo === 'miniatura') {
      const responder =
        typeof evento.pedido === 'number'
          ? this.#pedidosDeMiniatura.get(evento.pedido)
          : undefined
      responder?.(
        typeof evento.jpeg === 'string' && evento.jpeg !== ''
          ? Buffer.from(evento.jpeg, 'base64')
          : undefined,
      )
      return
    }

    if (evento.tipo === 'estado') {
      this.#ultimoEstado = texto
      this.#repassar(texto)
      return
    }

    if (evento.tipo === 'pessoa' && typeof evento.confianca === 'number') {
      this.#ouvintes?.aoDetectar({
        confianca: evento.confianca,
        quantidade:
          typeof evento.quantidade === 'number' ? evento.quantidade : 1,
      })
      this.#repassar(texto)
      return
    }

    if (evento.tipo === 'pessoa_foto') {
      this.#ouvintes?.aoFotografar({
        ...(typeof evento.foto === 'string'
          ? { original: Buffer.from(evento.foto, 'base64') }
          : {}),
        ...(typeof evento.rosto === 'string'
          ? { recorte: Buffer.from(evento.rosto, 'base64') }
          : {}),
        ...(numeros(evento.assinatura)
          ? { assinatura: evento.assinatura }
          : {}),
        ...(numeros(evento.aparencia) ? { aparencia: evento.aparencia } : {}),
        ...(typeof evento.trilha === 'number' ? { trilha: evento.trilha } : {}),
        ...biometria(evento),
        ...naZona(evento),
        ...(Array.isArray(evento.pessoas)
          ? { pessoas: pessoasDaFoto(evento.pessoas) }
          : {}),
      })
      // Não repassado: são ~250KB de foto que o painel não usa — ele já está
      // vendo a câmera.
      return
    }

    if (
      evento.tipo === 'pessoa_rosto' &&
      typeof evento.trilha === 'number' &&
      (numeros(evento.assinatura) || numeros(evento.aparencia))
    ) {
      this.#ouvintes?.aoReverRosto?.({
        trilha: evento.trilha,
        ...(numeros(evento.assinatura)
          ? { assinatura: evento.assinatura }
          : {}),
        ...(numeros(evento.aparencia) ? { aparencia: evento.aparencia } : {}),
        ...biometria(evento),
        ...naZona(evento),
      })
      return
    }

    if (evento.tipo === 'coleta_amostra') {
      for (const tipo of ['rosto', 'roupa'] as const) {
        const amostra = amostraDaPonte(tipo, evento[tipo])
        if (amostra !== undefined) this.#ouvintes?.aoColetar?.(amostra)
      }
      return
    }

    if (evento.tipo === 'coleta_fim') {
      this.#ouvintes?.aoTerminarAColeta?.()
      return
    }

    if (evento.tipo === 'analise' && typeof evento.id === 'string') {
      const amostra = amostraDaPonte('rosto', evento.rosto)
      this.#ouvintes?.aoAnalisar?.(
        evento.id,
        amostra ??
          (typeof evento.motivo === 'string'
            ? evento.motivo
            : 'a foto não serviu'),
      )
      return
    }

    if (evento.tipo === 'pessoa_rosto_ia' && typeof evento.jpeg === 'string') {
      this.#ouvintes?.aoMelhorarRosto?.(Buffer.from(evento.jpeg, 'base64'))
      return
    }

    if (evento.tipo === 'pessoa_na_porta') {
      this.#ouvintes?.aoChegarNaPorta?.({
        motivo: typeof evento.motivo === 'string' ? evento.motivo : 'entrou',
        ...(typeof evento.trilha === 'number' ? { trilha: evento.trilha } : {}),
        ...(typeof evento.nome === 'string' ? { nome: evento.nome } : {}),
      })
      this.#repassar(texto)
      return
    }

    if (evento.tipo === 'pessoa_invadiu') {
      this.#ouvintes?.aoInvadir?.({
        motivo: typeof evento.motivo === 'string' ? evento.motivo : 'entrou',
        ...(typeof evento.trilha === 'number' ? { trilha: evento.trilha } : {}),
        ...(typeof evento.nome === 'string' ? { nome: evento.nome } : {}),
      })
      this.#repassar(texto)
      return
    }

    if (evento.tipo === 'pessoa_saiu' && typeof evento.duracaoS === 'number') {
      this.#ouvintes?.aoSair(evento.duracaoS)
      this.#repassar(texto)
      return
    }

    if (evento.tipo === 'veiculo' && typeof evento.passagem === 'number') {
      this.#ouvintes?.aoVerVeiculo?.({
        passagem: evento.passagem,
        tipo: tipoDoVeiculo(evento.classe),
        confianca: typeof evento.confianca === 'number' ? evento.confianca : 0,
      })
      this.#repassar(texto)
      return
    }

    if (evento.tipo === 'veiculo_foto' && typeof evento.passagem === 'number') {
      this.#ouvintes?.aoFotografarVeiculo?.({
        passagem: evento.passagem,
        tipo: tipoDoVeiculo(evento.classe),
        confianca: typeof evento.confianca === 'number' ? evento.confianca : 0,
        ...(typeof evento.foto === 'string'
          ? { original: Buffer.from(evento.foto, 'base64') }
          : {}),
        ...(typeof evento.ampliada === 'string'
          ? { ampliada: Buffer.from(evento.ampliada, 'base64') }
          : {}),
        ampliadaEPlaca: evento.ampliadaEPlaca === true,
        ...(typeof evento.placa === 'string' ? { placa: evento.placa } : {}),
        placaCerta: evento.placaCerta === true,
        ...(typeof evento.certezaDaPlaca === 'number'
          ? { certezaDaPlaca: evento.certezaDaPlaca }
          : {}),
        leituras: typeof evento.leituras === 'number' ? evento.leituras : 0,
        ...(typeof evento.cor === 'string' ? { cor: evento.cor } : {}),
        ...(Array.isArray(evento.veiculos)
          ? { naFoto: veiculosDaFoto(evento.veiculos) }
          : {}),
      })
      // Não repassado: as fotos pesam, e o painel já está vendo a câmera.
      return
    }

    if (
      evento.tipo === 'veiculo_placa' &&
      typeof evento.passagem === 'number' &&
      typeof evento.placa === 'string'
    ) {
      this.#ouvintes?.aoLerPlaca?.({
        passagem: evento.passagem,
        placa: evento.placa,
        ...(typeof evento.ampliada === 'string'
          ? { ampliada: Buffer.from(evento.ampliada, 'base64') }
          : {}),
      })
      return
    }

    if (
      evento.tipo === 'veiculo_saiu' &&
      typeof evento.passagem === 'number' &&
      typeof evento.duracaoS === 'number'
    ) {
      this.#ouvintes?.aoSairVeiculo?.({
        passagem: evento.passagem,
        duracaoS: evento.duracaoS,
      })
      this.#repassar(texto)
      return
    }

    if (evento.tipo === 'seguindo' && evento.ligado === false) {
      this.#seguindo = false
      this.#segurar(SEGURAR_DEPOIS_DO_GIRO_MS)
      this.#ouvintes?.aoPararDeSeguir?.(
        typeof evento.motivo === 'string' ? evento.motivo : 'parou',
      )
      this.#repassar(texto)
    }
  }

  #repassar(texto: string): void {
    for (const espectador of this.#espectadores.keys()) {
      espectador.evento(texto)
    }
  }

  #aoQuadro(quadro: Uint8Array): void {
    const flags = quadro[0] ?? 0
    if ((flags & AUDIO) !== 0) {
      for (const [espectador, estado] of this.#espectadores) {
        if (estado.pausado !== true) espectador.audio(quadro)
      }
      return
    }

    const chave = (flags & QUADRO_CHAVE) !== 0
    for (const [espectador, estado] of this.#espectadores) {
      // Pausado (painel escondido): nem vídeo, até voltar com quadro-chave.
      if (estado.pausado === true) continue
      // Delta antes do primeiro IDR só produziria erro de decode do outro
      // lado. Espera o quadro-chave que já foi pedido.
      if (estado.precisaDeChave && !chave) continue
      estado.precisaDeChave = false
      espectador.video(quadro, chave)
    }
  }
}

function tipoDoVeiculo(classe: unknown): TipoDoVeiculoNaCamera {
  return classe === 'carro' || classe === 'moto' ? classe : 'veiculo'
}

function numeros(valor: unknown): valor is number[] {
  return Array.isArray(valor) && valor.every((item) => typeof item === 'number')
}

/** Qualidade e miniaturas de um evento da ponte, só as que vieram. */
function biometria(evento: {
  qualidade?: unknown
  miniatura?: unknown
  corpo?: unknown
}): { qualidade?: number; miniatura?: Uint8Array; corpo?: Uint8Array } {
  return {
    ...(typeof evento.qualidade === 'number'
      ? { qualidade: evento.qualidade }
      : {}),
    ...(typeof evento.miniatura === 'string'
      ? { miniatura: Buffer.from(evento.miniatura, 'base64') }
      : {}),
    ...(typeof evento.corpo === 'string'
      ? { corpo: Buffer.from(evento.corpo, 'base64') }
      : {}),
  }
}

/** Os veículos da foto, só os que vieram inteiros: passagem e caixa. */
function veiculosDaFoto(
  brutos: readonly unknown[],
): NonNullable<FotoDoVeiculoNaCamera['naFoto']>[number][] {
  return brutos.flatMap((bruto) => {
    if (typeof bruto !== 'object' || bruto === null) return []
    const { passagem, x, y, w, h, confianca } = bruto as Record<string, unknown>
    if (
      typeof passagem !== 'number' ||
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      typeof w !== 'number' ||
      typeof h !== 'number'
    ) {
      return []
    }
    return [
      {
        passagem,
        x,
        y,
        w,
        h,
        ...(typeof confianca === 'number' ? { confianca } : {}),
      },
    ]
  })
}

/** As pessoas da foto, só as que vieram inteiras: trilha e caixa. */
function pessoasDaFoto(brutas: readonly unknown[]): PessoaNaFoto[] {
  return brutas.flatMap((bruta): PessoaNaFoto[] => {
    if (typeof bruta !== 'object' || bruta === null) return []
    const pessoa = bruta as Record<string, unknown>
    const { trilha, x, y, w, h } = pessoa
    if (
      typeof trilha !== 'number' ||
      typeof x !== 'number' ||
      typeof y !== 'number' ||
      typeof w !== 'number' ||
      typeof h !== 'number'
    ) {
      return []
    }
    const { assinatura, aparencia, confianca } = pessoa
    return [
      {
        trilha,
        x,
        y,
        w,
        h,
        ...(typeof confianca === 'number' ? { confianca } : {}),
        ...(numeros(assinatura) ? { assinatura } : {}),
        ...(numeros(aparencia) ? { aparencia } : {}),
        ...biometria(pessoa),
      },
    ]
  })
}

function amostraDaPonte(
  tipo: AmostraDaPonte['tipo'],
  bruta: unknown,
): AmostraDaPonte | undefined {
  if (typeof bruta !== 'object' || bruta === null) return undefined
  const { vetor, qualidade, foto } = bruta as {
    vetor?: unknown
    qualidade?: unknown
    foto?: unknown
  }
  if (!numeros(vetor)) return undefined
  return {
    tipo,
    vetor,
    ...(typeof qualidade === 'number' ? { qualidade } : {}),
    ...(typeof foto === 'string' ? { foto: Buffer.from(foto, 'base64') } : {}),
  }
}

/** Se a pessoa está agora na zona da campainha / da invasão — só o que veio. */
function naZona(evento: { naPorta?: unknown; naInvasao?: unknown }): {
  naPorta?: boolean
  naInvasao?: boolean
} {
  return {
    ...(typeof evento.naPorta === 'boolean' ? { naPorta: evento.naPorta } : {}),
    ...(typeof evento.naInvasao === 'boolean'
      ? { naInvasao: evento.naInvasao }
      : {}),
  }
}
