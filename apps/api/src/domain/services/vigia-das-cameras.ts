import { daCamera } from './lugar-da-camera.js'

/**
 * Quanto uma câmera fica fora do ar antes de o Zelo avisar o dono.
 *
 * A API já reconecta sozinha a cada 3s e a ponte desiste de uma sessão sem
 * vídeo em 20s: o que passa de um minuto é queda que não se resolveu sozinha.
 * Menos que isso avisaria toda piscada da nuvem da Yoosee.
 */
export const FORA_DO_AR_ANTES_DE_AVISAR_MS = 60_000

/** Uma câmera, como a conexão com a ponte a vê agora. */
export interface ConexaoDaCamera {
  readonly id: string
  readonly nome: string
  /**
   * Alguém conta com ela — o painel aberto ou a vigilância contínua. Câmera
   * sem ninguém assistindo fica parada de propósito, e isso não é queda.
   */
  readonly esperada: boolean
  /** Ao vivo, com vídeo chegando. */
  readonly noAr: boolean
}

/** O que mudou nesta olhada: quem acabou de cair e quem voltou. */
export interface MudancaDasCameras {
  readonly cairam: readonly string[]
  readonly voltaram: readonly string[]
}

/**
 * Câmera fora do ar: avisa **uma vez** por queda, e avisa de novo quando ela
 * volta. Pedido do Jose em 2026-10-02 — "se cair a conexão, me enviar push que
 * as câmeras pelo nome estão fora do ar".
 */
export class VigiaDasCameras {
  readonly #foraDesde = new Map<string, number>()
  readonly #avisadas = new Set<string>()

  observar(
    cameras: readonly ConexaoDaCamera[],
    agora: number,
  ): MudancaDasCameras {
    const cairam: string[] = []
    const voltaram: string[] = []
    const presentes = new Set(cameras.map((camera) => camera.id))

    // Câmera removida do "Config. Câmera" não volta nem cai mais.
    for (const id of [...this.#foraDesde.keys()]) {
      if (!presentes.has(id)) this.#foraDesde.delete(id)
    }
    for (const id of [...this.#avisadas]) {
      if (!presentes.has(id)) this.#avisadas.delete(id)
    }

    for (const camera of cameras) {
      if (camera.noAr) {
        this.#foraDesde.delete(camera.id)
        if (this.#avisadas.delete(camera.id)) voltaram.push(camera.nome)
        continue
      }
      if (!camera.esperada) {
        // Ninguém assistindo: a queda que havia deixou de importar.
        this.#foraDesde.delete(camera.id)
        this.#avisadas.delete(camera.id)
        continue
      }
      const desde = this.#foraDesde.get(camera.id)
      if (desde === undefined) {
        this.#foraDesde.set(camera.id, agora)
        continue
      }
      if (
        !this.#avisadas.has(camera.id) &&
        agora - desde >= FORA_DO_AR_ANTES_DE_AVISAR_MS
      ) {
        this.#avisadas.add(camera.id)
        cairam.push(camera.nome)
      }
    }
    return { cairam, voltaram }
  }

  /** As que estão fora do ar e já foram avisadas — o painel mostra. */
  get foraDoAr(): ReadonlySet<string> {
    return this.#avisadas
  }
}

/** O título e o texto do push — e a frase que o Zelo diz. */
export function avisoDeQueda(nomes: readonly string[]): {
  titulo: string
  texto: string
  fala: string
} {
  const uma = nomes.length === 1
  const quais = uma
    ? `A câmera ${nomes[0] ?? ''}`
    : `As câmeras ${juntar(nomes)}`
  return {
    titulo: uma ? `Câmera ${nomes[0] ?? ''} fora do ar` : 'Câmeras fora do ar',
    texto: `${quais} ${uma ? 'está' : 'estão'} fora do ar há mais de um minuto. Toque para reiniciar.`,
    fala: uma
      ? `Senhor, a câmera ${daCamera(nomes[0] ?? '')} está fora do ar. Diga "reinicie as câmeras" e eu tento de novo.`
      : `Senhor, as câmeras ${juntar(nomes.map((nome) => nome.toLowerCase()))} estão fora do ar. Diga "reinicie as câmeras" e eu tento de novo.`,
  }
}

/** O push de quando ela volta — sem voz: voltar não pede nada do dono. */
export function avisoDeVolta(nomes: readonly string[]): {
  titulo: string
  texto: string
} {
  const uma = nomes.length === 1
  return {
    titulo: uma ? `Câmera ${nomes[0] ?? ''} de volta` : 'Câmeras de volta',
    texto: uma
      ? `A câmera ${nomes[0] ?? ''} voltou ao ar.`
      : `As câmeras ${juntar(nomes)} voltaram ao ar.`,
  }
}

function juntar(itens: readonly string[]): string {
  if (itens.length <= 1) return itens.join('')
  return `${itens.slice(0, -1).join(', ')} e ${itens.at(-1) ?? ''}`
}
