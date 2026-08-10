import type { Acao } from '../value-objects/acao.js'
import { Comando } from '../value-objects/comando.js'
import { contemExpressao } from '../value-objects/texto.js'

export interface AcaoDaRotina {
  readonly dispositivoId: string
  readonly acao: Acao
}

/**
 * Sequência de comandos disparada por uma frase — apps/api/CLAUDE.md.
 *
 * Existe porque "boa noite" e "cheguei" **não têm verbo de controle**. O
 * `ResolvedorDeIntencao` procura verbo e alvo; sem rotina, essas frases cairiam
 * em `Conversa` e o LLM responderia "boa noite, senhor" sem apagar nada — a
 * mesma alucinação que a fase 4 corrigiu para comandos.
 *
 * A frase é o gatilho inteiro, não uma palavra: "noite" sozinha casaria com
 * "que noite bonita".
 */
export class Rotina {
  private constructor(
    readonly id: string,
    readonly nome: string,
    readonly frases: readonly string[],
    readonly acoes: readonly AcaoDaRotina[],
    /**
     * O que ele responde, quando há algo a dizer.
     *
     * Unifica dois casos que pareciam diferentes: "cheguei" acende a luz e
     * "acorda criança" só responde. Os dois são frase gatilho → efeito, e
     * separá-los em dois conceitos dobraria a tela, a tabela e o resolvedor
     * para uma distinção que o usuário não faz.
     *
     * Sem resposta, o efeito é só o dos dispositivos — e a frase padrão de
     * comando vale. Com resposta e sem ações, é uma fala ensinada.
     */
    readonly resposta: string | undefined,
  ) {}

  static de(dados: {
    id: string
    nome: string
    frases: readonly string[]
    acoes?: readonly AcaoDaRotina[] | undefined
    resposta?: string | undefined
  }): Rotina {
    const resposta = dados.resposta?.trim()
    return new Rotina(
      dados.id,
      dados.nome,
      [...dados.frases],
      [...(dados.acoes ?? [])],
      resposta === '' ? undefined : resposta,
    )
  }

  /**
   * A frase mais longa que casa, ou `undefined`.
   *
   * Devolve a mais longa porque "cheguei em casa" e "cheguei" podem estar as
   * duas na lista, e casar a curta primeiro esconderia qual gatilho de fato
   * disparou — informação que vai para a timeline.
   */
  gatilhoEm(enunciado: string): string | undefined {
    return [...this.frases]
      .sort((a, b) => b.length - a.length)
      .find((frase) => contemExpressao(enunciado, frase))
  }

  get comandos(): readonly Comando[] {
    return this.acoes.map((acao) => Comando.de(acao.acao, acao.dispositivoId))
  }
}
