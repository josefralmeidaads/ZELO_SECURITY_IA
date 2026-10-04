/** Uma fala para os Echos: a frase e, antes dela, o som (campainha ou sirene). */
export interface FalaDaAlexa {
  readonly frase: string
  readonly som?: string
}

/** O que a Amazon disse do comando: aceitou, ou recusou por excesso de pedidos. */
export type RespostaDaAmazon = 'ok' | 'limite'

/** A fala que a fila preferiu não dizer — e por quê. */
export class FalaDescartada extends Error {
  constructor(
    readonly motivo: 'atrasada' | 'repetida' | 'fila cheia',
    frase: string,
  ) {
    super(`Alexa: fala ${motivo}, não enviada — "${frase}"`)
  }
}

export interface DepsDaFilaDaAlexa {
  /** Manda aos Echos. Lança se a Amazon não responder ou recusar de vez. */
  enviar(fala: FalaDaAlexa): Promise<RespostaDaAmazon>
  agora(): number
  esperar(ms: number): Promise<void>
}

/** Campainha e sirene valem mais tempo: avisar tarde ainda é avisar. */
const VALIDADE_COM_SOM_MS = 15_000
/** "Fulano saiu" dito 20 s depois já é informação errada. */
const VALIDADE_SO_DA_FRASE_MS = 10_000
/** A mesma frase de novo neste intervalo é repetição, não notícia. */
const REPETIDA_MS = 10_000
/** Recusada por excesso: quanto esperar antes de tentar de novo. */
const ESPERA_DO_LIMITE_MS = 3_000
const TETO_DA_FILA = 4

/**
 * Quanto a Alexa leva para dizer a fala — o som, o fôlego e ~75 ms por letra.
 * No ATRASO.mp4, campainha e 49 letras levaram 6,4 s.
 */
export function duracaoDaFala(fala: FalaDaAlexa): number {
  return (fala.som === undefined ? 0 : 2_500) + 700 + fala.frase.length * 75
}

interface Item {
  readonly fala: FalaDaAlexa
  readonly criadaEm: number
  readonly pronto: () => void
  readonly falhou: (erro: Error) => void
}

/**
 * As falas da Alexa, uma de cada vez, em ordem, e só enquanto fazem sentido.
 *
 * Pedido do Jose em 2026-10-03, com o ATRASO.mp4: a Alexa disse "José
 * Francisco está na entrada" 45 s depois, com ninguém em cena, e repetia
 * frases velhas. Três causas, todas daqui para trás:
 *
 * 1. **Comandos em rajada.** Campainha, "identificado", o nome e a saída iam
 *    à Amazon cada um na sua hora, sem esperar o anterior. Ela limita pedidos
 *    por conta ("Rate exceeded", "Too many requests").
 * 2. **O reenvio escondido da `alexa-remote2`**: recusado por limite, o
 *    comando é mandado de novo 10 a 13 s depois — ou 30 a 63 s — sem avisar.
 * 3. **O reenvio daqui**: sem resposta em 10 s, a campainha ia outra vez, e a
 *    Alexa dizia a frase duas vezes.
 *
 * A fila manda uma fala por vez e só depois de a anterior ter sido dita
 * (`duracaoDaFala`) — a mesma ordem em que o Zelo fala. Recusada por limite,
 * tenta de novo enquanto a fala não venceu; vencida, **não é dita**: fala
 * atrasada é pior que silêncio. E nunca reenvia às cegas.
 */
export class FilaDaAlexa {
  readonly #fila: Item[] = []
  readonly #ditas = new Map<string, number>()
  #rodando = false
  #livreEm = 0

  constructor(private readonly deps: DepsDaFilaDaAlexa) {}

  /** Resolve quando a Amazon aceitou a fala; rejeita se ela não foi dita. */
  por(fala: FalaDaAlexa): Promise<void> {
    const agora = this.deps.agora()
    const dita = this.#ditas.get(fala.frase)
    const repetida =
      (dita !== undefined && agora - dita < REPETIDA_MS) ||
      this.#fila.some((item) => item.fala.frase === fala.frase)
    if (repetida) {
      return Promise.reject(new FalaDescartada('repetida', fala.frase))
    }

    return new Promise<void>((pronto, falhou) => {
      this.#fila.push({ fala, criadaEm: agora, pronto, falhou })
      if (this.#fila.length > TETO_DA_FILA) this.#descartarAMaisVelha()
      void this.#rodar()
    })
  }

  /** Fila cheia: sai a frase mais velha que ainda espera — nunca a da vez. */
  #descartarAMaisVelha(): void {
    const esperando = this.#fila.slice(this.#rodando ? 1 : 0, -1)
    const alvo =
      esperando.find((item) => item.fala.som === undefined) ?? esperando[0]
    if (alvo === undefined) return
    this.#tirar(alvo)
    alvo.falhou(new FalaDescartada('fila cheia', alvo.fala.frase))
  }

  #tirar(item: Item): void {
    const indice = this.#fila.indexOf(item)
    if (indice >= 0) this.#fila.splice(indice, 1)
  }

  async #rodar(): Promise<void> {
    if (this.#rodando) return
    this.#rodando = true
    try {
      for (let item = this.#fila[0]; item !== undefined; item = this.#fila[0]) {
        const ocupada = this.#livreEm - this.deps.agora()
        if (ocupada > 0) await this.deps.esperar(ocupada)

        const validade =
          item.fala.som === undefined
            ? VALIDADE_SO_DA_FRASE_MS
            : VALIDADE_COM_SOM_MS
        if (this.deps.agora() - item.criadaEm > validade) {
          this.#tirar(item)
          item.falhou(new FalaDescartada('atrasada', item.fala.frase))
          continue
        }

        let resposta: RespostaDaAmazon
        try {
          resposta = await this.deps.enviar(item.fala)
        } catch (erro) {
          // Sem resposta ou recusa de vez: não se manda de novo. O comando
          // pode ter chegado, e mandar outra vez é a Alexa falando em dobro.
          this.#tirar(item)
          item.falhou(erro instanceof Error ? erro : new Error(String(erro)))
          continue
        }
        if (resposta === 'limite') {
          await this.deps.esperar(ESPERA_DO_LIMITE_MS)
          continue
        }

        const agora = this.deps.agora()
        this.#tirar(item)
        this.#ditas.set(item.fala.frase, agora)
        this.#livreEm = agora + duracaoDaFala(item.fala)
        item.pronto()
      }
    } finally {
      this.#rodando = false
    }
  }
}
