import type { Acao } from '../value-objects/acao.js'
import { Comando } from '../value-objects/comando.js'
import { contemExpressao } from '../value-objects/texto.js'

export interface AcaoDaRotina {
  readonly dispositivoId: string
  readonly acao: Acao
}

/**
 * O que a rotina faz **fora da casa** — programa e web (D31, passo 5).
 *
 * Separado de `AcaoDaRotina` e não unificado num tipo só porque a natureza é
 * outra: uma ação de dispositivo é aplicada pelo `ControladorDeDispositivos` e
 * devolve estado; uma capacidade é executada por adapters diferentes, cada um
 * com o seu jeito de falhar. Um campo `tipo` numa união seria a mesma coisa —
 * mas a coluna do banco e o schema do painel já existem para `acoes`, e mudar
 * o formato delas calaria as rotinas que o usuário já tem.
 *
 * **Guarda o efeito resolvido, como D30 exige** — e "resolvido" aqui é a
 * chave, não o `Aplicativo`. A barreira de D20 diz que só se abre o que veio
 * de `permitidos()`, então o objeto precisa nascer da lista **no disparo**;
 * guardá-lo dentro da rotina criaria um segundo caminho, que sobreviveria à
 * remoção do programa da lista. O que fica é a chave — estável como o id do
 * dispositivo — e o nome, que serve para o agente dizer o que não achou.
 */
export type CapacidadeDaRotina =
  | {
      readonly tipo: 'programa'
      /** Como a lista de permissão o reconhece. */
      readonly chave: string
      /** Como o agente o chama ao falar. */
      readonly nome: string
      readonly acao: 'abrir' | 'fechar'
    }
  | {
      readonly tipo: 'busca'
      /** O nome do `ServicoWeb`, procurado na lista fechada no disparo. */
      readonly servico: string
      readonly termo: string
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
     * Programa e web, na ordem em que o usuário ditou.
     *
     * Ordem preservada porque ela é dele: "abra o Insomnia e o Docker" tem uma
     * sequência, e reordenar seria decidir por ele. As da casa continuam em
     * paralelo — apagar três luzes uma de cada vez seria três vezes mais lento
     * sem ganho nenhum.
     */
    readonly capacidades: readonly CapacidadeDaRotina[],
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
    capacidades?: readonly CapacidadeDaRotina[] | undefined
    resposta?: string | undefined
  }): Rotina {
    const resposta = dados.resposta?.trim()
    return new Rotina(
      dados.id,
      dados.nome,
      [...dados.frases],
      [...(dados.acoes ?? [])],
      [...(dados.capacidades ?? [])],
      resposta === '' ? undefined : resposta,
    )
  }

  /**
   * A rotina tem algo a fazer, ou é só uma fala ensinada?
   *
   * Existe porque "nada a executar" deixou de ser `acoes.length === 0` no dia
   * em que a rotina passou a abrir programa. A pergunta é feita em dois
   * lugares, e escrevê-la à mão nos dois é como um deles fica para trás.
   */
  get vazia(): boolean {
    return this.acoes.length === 0 && this.capacidades.length === 0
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
