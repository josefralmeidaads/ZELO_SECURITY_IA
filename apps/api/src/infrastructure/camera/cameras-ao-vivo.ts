import type { CatalogoDeCameras } from '../../domain/ports/catalogo-de-cameras.js'
import type { ReparoDeCameras } from '../../domain/ports/reparo-de-cameras.js'
import {
  resumoDoReparo,
  type SituacaoDaCamera,
} from '../../domain/services/lugar-da-camera.js'
import {
  VigiaDasCameras,
  type MudancaDasCameras,
} from '../../domain/services/vigia-das-cameras.js'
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
/** Quanto o reparo espera as câmeras voltarem antes de dizer como ficaram. */
const ESPERA_DO_REPARO_MS = 15_000

/** De quanto em quanto tempo o vigia confere a conexão de cada câmera. */
const OLHADA_DA_CONEXAO_MS = 10_000

export class CamerasAoVivo
  implements ControleDaCamera, CatalogoDeCameras, ReparoDeCameras
{
  readonly #url: string
  readonly #pontes = new Map<string, PonteDaCamera>()
  #principal: string | undefined
  #vigiando = false
  /** As câmeras da vigilância contínua. `null` = todas, inclusive as novas. */
  #vigiadas: ReadonlySet<string> | null = null
  #aoCriar: ((id: string, ponte: PonteDaCamera) => void) | undefined
  #catalogo: CatalogoDeCameras | undefined
  readonly #nomes = new Map<string, string>()
  #anunciar: ((texto: string) => void) | undefined
  #reparando = false
  readonly #vigia = new VigiaDasCameras()
  #olhada: ReturnType<typeof setInterval> | undefined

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
      this.#nomes.set(fonte.id, fonte.nome)
      let ponte = this.#pontes.get(fonte.id)
      if (ponte === undefined) {
        ponte = new PonteDaCamera(this.#url)
        this.#pontes.set(fonte.id, ponte)
        ponte.definirFonte(fonte)
        this.#aoCriar?.(fonte.id, ponte)
        if (this.#deveVigiar(fonte.id)) ponte.vigiar(true)
      } else {
        ponte.definirFonte(fonte)
      }
    }
    this.#principal = principal
  }

  /**
   * O servidor está fechando: solta todas — senão o socket com a ponte fica
   * tentando reconectar a cada 3s e segura o processo vivo (os testes de rota
   * travavam com a vigilância ligada no banco).
   */
  encerrar(): void {
    clearInterval(this.#olhada)
    this.#olhada = undefined
    for (const ponte of this.#pontes.values()) ponte.encerrar()
    this.#pontes.clear()
  }

  /**
   * Confere a conexão de cada câmera a cada 10s e chama `aoMudar` quando uma
   * passa de um minuto fora do ar — ou volta. Quem avisa (push, voz) é quem
   * chamou; aqui só se observa.
   */
  vigiarConexao(aoMudar: (mudanca: MudancaDasCameras) => void): void {
    clearInterval(this.#olhada)
    this.#olhada = setInterval(() => {
      const mudanca = this.#vigia.observar(
        [...this.#pontes].map(([id, ponte]) => ({
          id,
          nome: this.#nomes.get(id) ?? id,
          esperada: ponte.esperada,
          noAr: ponte.noAr,
        })),
        Date.now(),
      )
      if (mudanca.cairam.length > 0 || mudanca.voltaram.length > 0) {
        aoMudar(mudanca)
      }
    }, OLHADA_DA_CONEXAO_MS)
    // Não segura o processo vivo: os testes de rota encerram sem esperar.
    this.#olhada.unref()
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

  /** Como o reparo diz o resultado — a voz do Zelo. */
  definirAnunciador(anunciar: (texto: string) => void): void {
    this.#anunciar = anunciar
  }

  /** O botão "reiniciar" do painel: uma câmera, ou todas. */
  reiniciar(id?: string): void {
    const alvos =
      id === undefined ? [...this.#pontes.values()] : [this.#pontes.get(id)]
    for (const ponte of alvos) ponte?.reiniciar()
  }

  /**
   * "Ei Zelo, as câmeras estão com erro": reinicia todas, espera elas
   * voltarem e diz como cada uma ficou. Não aguardado — a voz confirma na
   * hora e o resultado vem quando houver.
   */
  reparar(): void {
    if (this.#reparando) return
    this.#reparando = true
    void this.#repararEAvisar().finally(() => {
      this.#reparando = false
    })
  }

  async #repararEAvisar(): Promise<void> {
    for (const ponte of this.#pontes.values()) {
      ponte.acordar(ESPERA_DO_REPARO_MS + 30_000)
      ponte.reiniciar()
    }
    await new Promise((pronto) => setTimeout(pronto, ESPERA_DO_REPARO_MS))
    const situacoes: SituacaoDaCamera[] = [...this.#pontes].map(
      ([id, ponte]) => ({
        nome: this.#nomes.get(id) ?? id,
        ...(ponte.situacao ?? { fase: 'sem_resposta' }),
      }),
    )
    this.#anunciar?.(resumoDoReparo(situacoes))
  }

  girar(direcao: DirecaoDaCamera): void {
    this.ponte()?.girar(direcao)
  }

  seguir(ligar: boolean): void {
    this.ponte()?.seguir(ligar)
  }

  /**
   * Liga ou desliga a vigilância contínua — de todas as câmeras (`null`, o de
   * sempre) ou só das escolhidas pelo dono, pelo nome no painel (2026-10-03).
   * Sem `cameras`, mantém a escolha que já havia.
   *
   * A câmera fora da escolha não abre sessão em segundo plano, e por isso não
   * é "esperada" — sem push de "fora do ar" para uma câmera que ninguém vigia.
   */
  vigiar(
    ligada: boolean,
    cameras: readonly string[] | null = this.vigiadas,
  ): void {
    this.#vigiando = ligada
    this.#vigiadas = cameras === null ? null : new Set(cameras)
    for (const [id, ponte] of this.#pontes) ponte.vigiar(this.#deveVigiar(id))
  }

  #deveVigiar(id: string): boolean {
    return this.#vigiando && (this.#vigiadas === null || this.#vigiadas.has(id))
  }

  get vigiando(): boolean {
    return this.#vigiando
  }

  /** As escolhidas, por id. `null` = todas. */
  get vigiadas(): readonly string[] | null {
    return this.#vigiadas === null ? null : [...this.#vigiadas]
  }
}
