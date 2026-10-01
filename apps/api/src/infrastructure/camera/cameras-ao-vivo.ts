import type { CatalogoDeCameras } from '../../domain/ports/catalogo-de-cameras.js'
import type { ControleDaCamera } from '../../domain/ports/controle-da-camera.js'
import type { DirecaoDaCamera } from '../../domain/value-objects/intencao.js'
import type { FonteDaCamera } from './cameras-salvas.js'
import { PonteDaCamera } from './ponte-da-camera.js'

/**
 * Todas as câmeras salvas, cada uma com a sua conexão com a ponte.
 *
 * Várias ao mesmo tempo (pedido do Jose em 2026-10-01: Entrada e Quintal
 * vigiando juntas). Cada `PonteDaCamera` é um socket com a ponte, e a ponte
 * abre uma transmissão por câmera — com o próprio YOLO, a própria zona e os
 * próprios avisos.
 *
 * **A principal** é a que a voz controla ("mova a câmera para a direita",
 * "siga a pessoa") e a que o painel abre primeiro. Trocar a principal não
 * fecha as outras.
 */
export class CamerasAoVivo implements ControleDaCamera, CatalogoDeCameras {
  readonly #url: string
  readonly #pontes = new Map<string, PonteDaCamera>()
  #principal: string | undefined
  #vigiando = false
  #aoCriar: ((id: string, ponte: PonteDaCamera) => void) | undefined
  #catalogo: CatalogoDeCameras | undefined

  constructor(url: string) {
    this.#url = url
  }

  /** Quem pendura os avisos em cada câmera nova — o `camera-e-avisos`. */
  aoCriar(montar: (id: string, ponte: PonteDaCamera) => void): void {
    this.#aoCriar = montar
    for (const [id, ponte] of this.#pontes) montar(id, ponte)
  }

  /** Acerta as conexões com a lista salva: cria, atualiza e encerra. */
  sincronizar(
    fontes: readonly (FonteDaCamera & { id: string })[],
    principal: string,
  ): void {
    for (const [id, ponte] of this.#pontes) {
      if (!fontes.some((fonte) => fonte.id === id)) {
        ponte.encerrar()
        this.#pontes.delete(id)
      }
    }
    for (const fonte of fontes) {
      let ponte = this.#pontes.get(fonte.id)
      if (ponte === undefined) {
        ponte = new PonteDaCamera(this.#url)
        this.#pontes.set(fonte.id, ponte)
        ponte.definirFonte(fonte)
        this.#aoCriar?.(fonte.id, ponte)
        if (this.#vigiando) ponte.vigiar(true)
      } else {
        ponte.definirFonte(fonte)
      }
    }
    this.#principal = principal
  }

  /** A câmera pelo id — ou a principal, sem id. */
  ponte(id?: string): PonteDaCamera | undefined {
    return this.#pontes.get(id ?? this.#principal ?? '')
  }

  /**
   * Quem sabe os nomes é a rota do "Config. Câmera", montada depois — a voz
   * precisa disto no construtor, antes de o servidor existir.
   */
  definirCatalogo(catalogo: CatalogoDeCameras): void {
    this.#catalogo = catalogo
  }

  escolherPorNome(nome: string): string | undefined {
    return this.#catalogo?.escolherPorNome(nome)
  }

  nomes(): string[] {
    return this.#catalogo?.nomes() ?? []
  }

  girar(direcao: DirecaoDaCamera): void {
    this.ponte()?.girar(direcao)
  }

  seguir(ligar: boolean): void {
    this.ponte()?.seguir(ligar)
  }

  /** A vigilância contínua vale para todas — é o sentido de ter várias. */
  vigiar(ligada: boolean): void {
    this.#vigiando = ligada
    for (const ponte of this.#pontes.values()) ponte.vigiar(ligada)
  }

  get vigiando(): boolean {
    return this.#vigiando
  }
}
