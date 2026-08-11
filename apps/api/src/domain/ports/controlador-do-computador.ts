import type { Aplicativo } from '../value-objects/aplicativo.js'

/**
 * Abre programas nesta máquina — e **só** os da lista de permissão.
 *
 * D20: "acender a luz errada é irritante; executar o programa errado é
 * execução de código disparada por voz, num sistema onde o wake word tem falso
 * positivo medido e o STT confunde palavras." No teste que originou a decisão,
 * transcrições reais saíram como "E já..." e "Ei, Javis!".
 *
 * A port devolve a lista porque quem decide se um pedido é permitido é o
 * **domínio**, com a lista em mãos, antes de qualquer coisa executar. Um
 * `abrir(nome: string)` que validasse lá dentro deixaria a regra na
 * infraestrutura, onde o teste de domínio não a alcança.
 */
export interface ControladorDoComputador {
  /** Os aplicativos permitidos, como o usuário os chama. */
  permitidos(): readonly Aplicativo[]

  /**
   * Abre o aplicativo. Só é chamado com algo que veio de `permitidos()`.
   *
   * Lança se não abrir. Falhar em silêncio faria o agente dizer "pronto,
   * senhor" sem nada ter acontecido — que é exatamente o defeito que originou
   * D20.
   */
  abrir(aplicativo: Aplicativo): Promise<void>
}

export class ProgramaNaoAbriu extends Error {
  constructor(nome: string, causa?: unknown) {
    super(`Não consegui abrir ${nome}.`, { cause: causa })
    this.name = 'ProgramaNaoAbriu'
  }
}
