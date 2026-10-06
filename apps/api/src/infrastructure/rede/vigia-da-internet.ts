import { Socket } from 'node:net'

/** Com internet, uma olhada a cada meio minuto. */
const OLHADA_MS = 30_000
/** Depois de uma falha (ou já sem internet): de novo logo, para confirmar e para voltar rápido. */
const OLHADA_NA_DUVIDA_MS = 8_000
/** Duas falhas seguidas: uma só é o Wi-Fi piscando. */
const FALHAS_PARA_CAIR = 2
const PRAZO_MS = 3_000

/**
 * Dois endereços públicos de DNS, na porta do HTTPS. Um aperto de mão TCP em
 * qualquer um deles basta — nada é enviado além dele, e nenhum dado do dono
 * sai da máquina. Dois, de empresas diferentes, para a queda de um não virar
 * "sem internet".
 */
const ALVOS: readonly (readonly [string, number])[] = [
  ['1.1.1.1', 443],
  ['8.8.8.8', 443],
]

function alcanca(ip: string, porta: number): Promise<boolean> {
  return new Promise((responder) => {
    const socket = new Socket()
    const fim = (ok: boolean): void => {
      socket.destroy()
      responder(ok)
    }
    socket.setTimeout(PRAZO_MS)
    socket.once('connect', () => {
      fim(true)
    })
    socket.once('timeout', () => {
      fim(false)
    })
    socket.once('error', () => {
      fim(false)
    })
    socket.connect(porta, ip)
  })
}

/** Algum dos alvos respondeu? */
async function temInternet(): Promise<boolean> {
  const respostas = await Promise.all(
    ALVOS.map(([ip, porta]) => alcanca(ip, porta)),
  )
  return respostas.some(Boolean)
}

/**
 * Diz ao painel quando a máquina do Zelo fica **sem internet**, e quando ela
 * volta (pedido do Jose em 2026-10-06: a internet caiu e nada avisou).
 *
 * Quem mede é a API, e não o navegador: o painel aberto no celular tem a
 * internet do celular, e a que importa é a desta máquina — é por ela que saem
 * o push, o WhatsApp, a Alexa e as câmeras Yoosee. As câmeras por RTSP, na
 * rede local, seguem sem ela.
 */
export class VigiaDaInternet {
  readonly #testar: () => Promise<boolean>
  readonly #aoMudar: (ligada: boolean) => void
  #ligada: boolean | undefined
  #falhas = 0
  #proxima: ReturnType<typeof setTimeout> | undefined
  #parada = true

  constructor(
    aoMudar: (ligada: boolean) => void,
    testar: () => Promise<boolean> = temInternet,
  ) {
    this.#aoMudar = aoMudar
    this.#testar = testar
  }

  /** `undefined` até a primeira olhada terminar. */
  get ligada(): boolean | undefined {
    return this.#ligada
  }

  comecar(): void {
    if (!this.#parada) return
    this.#parada = false
    void this.olhar()
  }

  parar(): void {
    this.#parada = true
    clearTimeout(this.#proxima)
    this.#proxima = undefined
  }

  /** Uma olhada. Devolve em quanto tempo vale olhar de novo. */
  async olhar(): Promise<number> {
    const respondeu = await this.#testar().catch(() => false)
    this.#falhas = respondeu ? 0 : this.#falhas + 1
    const ligada = respondeu
      ? true
      : this.#falhas >= FALHAS_PARA_CAIR
        ? false
        : // Uma falha só não derruba — nem levanta, se já estava caída.
          (this.#ligada ?? true)
    if (ligada !== this.#ligada) {
      this.#ligada = ligada
      this.#aoMudar(ligada)
    }
    const espera = respondeu ? OLHADA_MS : OLHADA_NA_DUVIDA_MS
    if (!this.#parada) {
      this.#proxima = setTimeout(() => {
        void this.olhar()
      }, espera)
      // Não segura o processo vivo: os testes de rota encerram sem esperar.
      this.#proxima.unref()
    }
    return espera
  }
}
