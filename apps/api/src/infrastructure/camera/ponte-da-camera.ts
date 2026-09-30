import { WebSocket } from 'node:http'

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

export interface ChegadaNaCamera {
  readonly confianca: number
  readonly quantidade: number
  /** O quadro inteiro, com as pessoas marcadas. */
  readonly original?: Uint8Array
  /** O rosto de perto (ou a cabeça, de costas). */
  readonly rosto?: Uint8Array
  /** A assinatura do SFace — só com rosto de frente. */
  readonly assinatura?: readonly number[]
}

export interface OuvintesDaCamera {
  aoChegar(chegada: ChegadaNaCamera): void
  aoSair(duracaoS: number): void
}

const QUADRO_CHAVE = 0x01
const AUDIO = 0x02

/** Um espectador que não assiste: mantém a detecção rodando sem painel aberto. */
const VIGIA: Espectador = {
  video: () => undefined,
  audio: () => undefined,
  evento: () => undefined,
}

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
export class PonteDaCamera {
  readonly #url: string
  readonly #ouvintes: OuvintesDaCamera
  readonly #espectadores = new Map<Espectador, { precisaDeChave: boolean }>()
  #socket: WebSocket | undefined
  #reconectar: ReturnType<typeof setTimeout> | undefined
  #ultimoEstado: string | undefined
  #sairDaVigilancia: (() => void) | undefined

  constructor(url: string, ouvintes: OuvintesDaCamera) {
    this.#url = url
    this.#ouvintes = ouvintes
  }

  /** Devolve a função de sair. */
  assistir(espectador: Espectador): () => void {
    // Quem chega no meio da transmissão só decodifica a partir de um IDR.
    this.#espectadores.set(espectador, { precisaDeChave: true })
    if (this.#ultimoEstado !== undefined) espectador.evento(this.#ultimoEstado)

    if (this.#socket === undefined) {
      this.#conectar()
    } else {
      this.pedirQuadroChave()
    }

    return () => {
      this.#espectadores.delete(espectador)
      if (this.#espectadores.size === 0) this.#desligar()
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

  #mandar(pedido: Record<string, unknown>): void {
    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(JSON.stringify(pedido))
    }
  }

  #conectar(): void {
    const socket = new WebSocket(this.#url)
    socket.binaryType = 'arraybuffer'
    this.#socket = socket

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
    socket?.close()
  }

  #aoEvento(texto: string): void {
    let evento: {
      tipo?: unknown
      confianca?: unknown
      quantidade?: unknown
      foto?: unknown
      rosto?: unknown
      assinatura?: unknown
      duracaoS?: unknown
    }
    try {
      evento = JSON.parse(texto) as typeof evento
    } catch {
      return
    }

    if (evento.tipo === 'estado') {
      this.#ultimoEstado = texto
      this.#repassar(texto)
      return
    }

    if (evento.tipo === 'pessoa' && typeof evento.confianca === 'number') {
      this.#ouvintes.aoChegar({
        confianca: evento.confianca,
        quantidade:
          typeof evento.quantidade === 'number' ? evento.quantidade : 1,
        ...(typeof evento.foto === 'string'
          ? { original: Buffer.from(evento.foto, 'base64') }
          : {}),
        ...(typeof evento.rosto === 'string'
          ? { rosto: Buffer.from(evento.rosto, 'base64') }
          : {}),
        ...(Array.isArray(evento.assinatura) &&
        evento.assinatura.every((valor) => typeof valor === 'number')
          ? { assinatura: evento.assinatura }
          : {}),
      })
      // As fotos ficam aqui: são ~250KB que o painel não usa — ele já está vendo.
      this.#repassar(
        JSON.stringify({ tipo: 'pessoa', confianca: evento.confianca }),
      )
      return
    }

    if (evento.tipo === 'pessoa_saiu' && typeof evento.duracaoS === 'number') {
      this.#ouvintes.aoSair(evento.duracaoS)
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
      for (const espectador of this.#espectadores.keys()) {
        espectador.audio(quadro)
      }
      return
    }

    const chave = (flags & QUADRO_CHAVE) !== 0
    for (const [espectador, estado] of this.#espectadores) {
      // Delta antes do primeiro IDR só produziria erro de decode do outro
      // lado. Espera o quadro-chave que já foi pedido.
      if (estado.precisaDeChave && !chave) continue
      estado.precisaDeChave = false
      espectador.video(quadro, chave)
    }
  }
}
