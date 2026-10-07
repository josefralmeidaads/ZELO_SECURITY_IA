import { CentralNaoConfirmou } from '../../domain/errors/central-nao-confirmou.js'
import { CentralRecusouOComando } from '../../domain/errors/central-recusou-o-comando.js'
import type {
  CentralDeAlarme,
  ConversaComACentral,
  EstadoDaCentral,
} from '../../domain/ports/central-de-alarme.js'

export type ComandoDoAlarme = 'armar' | 'desarmar'

export interface DependenciasDoAlarme {
  readonly central: CentralDeAlarme
  /** Quantas vezes a central é lida depois do comando, à espera de mudar. */
  readonly leituras?: number
  /** O intervalo entre uma leitura e outra. */
  readonly intervaloMs?: number
  /** Quantas vezes o armar é tentado, anulando o que aparecer aberto. */
  readonly tentativasDeArmar?: number
  /** Quantas leituras seguidas, no máximo, à procura do setor que pisca. */
  readonly leiturasDeVigia?: number
  /** Trocada no teste: lá ninguém espera de verdade. */
  readonly esperar?: (ms: number) => Promise<void>
}

const LEITURAS = 8
const INTERVALO_MS = 1_000
const TENTATIVAS_DE_ARMAR = 4
/**
 * À procura do setor que pisca: uma leitura a cada 300 ms, por até ~8 s a
 * cada recusa (a leitura em si leva ~100 ms).
 * Medido na central do MR Despachante (2026-10-07): o setor 1 — sensor de
 * presença, com gente na sala — aparece aberto por ~2 s a cada ~10, e a
 * central recusa o armar o tempo todo, não só nesses 2 s.
 */
const RESPIRO_MS = 300
const LEITURAS_DE_VIGIA = 20

/**
 * Armar e desarmar a central de alarme pelo painel (2026-10-07).
 *
 * **Quem diz que armou é a central.** O comando aceito não basta: a central
 * é lida de novo, na mesma conversa, até dizer o estado pedido — e é esse
 * estado lido que volta. Sem a confirmação, `CentralNaoConfirmou`.
 *
 * **O comando sai sempre** (pedido do Jose): o que a leitura diz não segura o
 * botão. Estado lido errado nunca pode deixar o dono sem conseguir desarmar.
 *
 * **Armar é forçado** (pedido do Jose): com setor aberto a central recusa, e
 * então os setores abertos são **anulados** e o armar é repetido — o que o
 * app da fabricante faz neste protocolo. O setor anulado fica fora da
 * proteção até o próximo desarme, e volta na lista do estado devolvido: o
 * painel mostra quais são.
 */
export class ComandarAlarme {
  readonly #central: CentralDeAlarme
  readonly #leituras: number
  readonly #intervaloMs: number
  readonly #tentativasDeArmar: number
  readonly #leiturasDeVigia: number
  readonly #esperar: (ms: number) => Promise<void>

  constructor({
    central,
    leituras = LEITURAS,
    intervaloMs = INTERVALO_MS,
    tentativasDeArmar = TENTATIVAS_DE_ARMAR,
    leiturasDeVigia = LEITURAS_DE_VIGIA,
    esperar = (ms) => new Promise((pronto) => setTimeout(pronto, ms)),
  }: DependenciasDoAlarme) {
    this.#central = central
    this.#leituras = leituras
    this.#intervaloMs = intervaloMs
    this.#tentativasDeArmar = tentativasDeArmar
    this.#leiturasDeVigia = leiturasDeVigia
    this.#esperar = esperar
  }

  ler(): Promise<EstadoDaCentral> {
    return this.#central.conversar((central) => central.ler())
  }

  executar(comando: ComandoDoAlarme): Promise<EstadoDaCentral> {
    const pedida = comando === 'armar'
    return this.#central.conversar(async (central) => {
      // A primeira leitura confere a senha antes de qualquer comando, e diz
      // o que está aberto.
      const antes = await central.ler()

      let anulados: readonly number[] = []
      let recusa: CentralRecusouOComando | undefined
      if (pedida) {
        anulados = await this.#armarForcado(central, antes)
      } else {
        try {
          await central.desarmar()
        } catch (erro) {
          // Recusa a um desarme que já valia não é falha: decide a leitura.
          if (!(erro instanceof CentralRecusouOComando)) throw erro
          recusa = erro
        }
      }

      for (let leitura = 0; leitura < this.#leituras; leitura += 1) {
        if (leitura > 0) await this.#esperar(this.#intervaloMs)
        const agora = await central.ler()
        if (agora.armada === pedida) {
          return {
            ...agora,
            setoresAnulados: pedida
              ? juntar(agora.setoresAnulados, anulados)
              : agora.setoresAnulados,
          }
        }
        // Recusado e sem mudar: não adianta esperar.
        if (recusa !== undefined) throw recusa
      }
      throw new CentralNaoConfirmou(comando)
    })
  }

  /**
   * Arma; recusada por setor aberto, anula o que estiver aberto e arma de
   * novo. Devolve os setores que anulou.
   *
   * Sensor de presença pisca: para a central o setor está aberto, e na
   * leitura ele só aparece por um instante. Cada recusa **vigia** a central
   * à procura de um setor novo aberto, soma o que viu e tenta outra vez —
   * mesmo sem novidade, porque a central também recusa o armar colado na
   * anulação (visto em 2026-10-07: setor 1 anulado e aceito, armar recusado
   * no mesmo instante).
   *
   * **Não armou, desfaz**: a anulação volta ao que era. Setor anulado com a
   * central desarmada ficaria fora da proteção no próximo armar pelo
   * teclado, sem ninguém saber.
   */
  async #armarForcado(
    central: ConversaComACentral,
    antes: EstadoDaCentral,
  ): Promise<readonly number[]> {
    const jaAnulados = antes.setoresAnulados
    let abertos: readonly number[] = antes.setoresAbertos
    let anulou = false

    try {
      for (let tentativa = 1; ; tentativa += 1) {
        try {
          if (abertos.length > 0) {
            await central.anular(juntar(jaAnulados, abertos))
            anulou = true
            await this.#esperar(RESPIRO_MS)
          }
          await central.armar()
          return abertos
        } catch (erro) {
          if (!(erro instanceof CentralRecusouOComando)) throw erro
          const insistir =
            erro.motivo === 'setores_abertos' &&
            tentativa < this.#tentativasDeArmar
          const vistos = await this.#vigiarAbertos(central, abertos, insistir)
          // Recusou porque já estava armada: é o que foi pedido.
          if (vistos === 'armada') return abertos
          if (!insistir) throw erro
          abertos = vistos
        }
      }
    } catch (erro) {
      if (anulou) {
        try {
          await central.anular(jaAnulados)
        } catch {
          // O erro que interessa a quem pediu é o do armar.
        }
      }
      throw erro
    }
  }

  /**
   * Lê a central até aparecer aberto um setor que ainda não está em
   * `conhecidos` (ou até o limite), e devolve os conhecidos mais os novos.
   * `'armada'` se, no meio disso, ela disser que está armada. Sem `insistir`,
   * é uma leitura só.
   */
  async #vigiarAbertos(
    central: ConversaComACentral,
    conhecidos: readonly number[],
    insistir: boolean,
  ): Promise<readonly number[] | 'armada'> {
    const leituras = insistir ? this.#leiturasDeVigia : 1
    for (let leitura = 0; leitura < leituras; leitura += 1) {
      await this.#esperar(RESPIRO_MS)
      const lido = await central.ler()
      if (lido.armada) return 'armada'
      const vistos = juntar(conhecidos, lido.setoresAbertos)
      if (vistos.length > conhecidos.length) return vistos
    }
    return conhecidos
  }
}

function juntar(um: readonly number[], outro: readonly number[]): number[] {
  return [...new Set([...um, ...outro])].sort((a, b) => a - b)
}
