import {
  VOCABULARIO_DE_DISPOSITIVO,
  type Dispositivo,
} from '../entities/dispositivo.js'
import type { Acao } from '../value-objects/acao.js'
import { Comando } from '../value-objects/comando.js'
import { Comodo } from '../value-objects/comodo.js'
import type { Rotina } from '../entities/rotina.js'
import type { Enunciado } from '../value-objects/enunciado.js'
import type { Intencao, RotinaResolvida } from '../value-objects/intencao.js'
import { contemExpressao } from '../value-objects/texto.js'

/**
 * Como se pede cada ação em voz alta, em português do Brasil.
 *
 * Imperativo e infinitivo, porque as duas formas aparecem na fala natural
 * ("apague a luz" e "pode apagar a luz"). Terceira pessoa entra porque o STT
 * confunde "acenda" com "acende" o tempo todo.
 */
const VERBOS: readonly {
  readonly acao: Acao
  readonly formas: readonly string[]
}[] = [
  {
    acao: 'ligar',
    formas: ['acenda', 'acende', 'acender', 'ligue', 'liga', 'ligar'],
  },
  {
    acao: 'desligar',
    formas: ['apague', 'apaga', 'apagar', 'desligue', 'desliga', 'desligar'],
  },
]

/**
 * Traduz `Enunciado` + dispositivos conhecidos em `Intencao` tipada.
 *
 * Os cinco caminhos de apps/api/CLAUDE.md, nesta ordem:
 *
 * ```
 * 1. confiança da transcrição < LIMIAR       → PedirRepeticao
 * 2. intenção ambígua entre 2+ alvos         → PedirDesambiguacao
 * 3. alvo não existe ou está offline         → RespostaDeErro clara
 * 4. intenção reconhecida com alvo único     → Comando
 * 5. nenhuma intenção de controle detectada  → Conversa (vai para o LLM)
 * ```
 *
 * Serviço de domínio, sem I/O: recebe a lista de dispositivos pronta. É isto
 * que impede o `if` de acabar dentro do adapter da casa — o defeito que
 * `docs/planejamento.md` §2 condena.
 *
 * **Por que regra e não LLM.** Medido na fase 2: perguntado "acenda a luz da
 * sala", o modelo respondeu "A luz da sala está acesa, senhor" sem que
 * existisse lâmpada alguma. Um comando de dispositivo precisa ser reconhecido
 * antes de chegar ao LLM, não por ele.
 */
export class ResolvedorDeIntencao {
  constructor(private readonly limiarDeConfianca: number) {}

  resolver(
    enunciado: Enunciado,
    dispositivos: readonly Dispositivo[],
    rotinas: readonly Rotina[] = [],
  ): Intencao {
    const texto = enunciado.texto

    // 1. Transcrição fraca: perguntar de novo custa menos que agir errado.
    if (
      enunciado.confianca !== undefined &&
      enunciado.confianca < this.limiarDeConfianca
    ) {
      return { tipo: 'pedir_repeticao', confianca: enunciado.confianca }
    }

    // Rotina antes de verbo: "boa noite" e "cheguei" não têm verbo de
    // controle, e sem esta checagem cairiam em `Conversa` — o LLM responderia
    // "boa noite, senhor" sem apagar luz nenhuma.
    const rotina = this.rotinaPedida(texto, rotinas)
    if (rotina !== undefined) return rotina

    const acao = this.acaoPedida(texto)
    // 5. Sem verbo de controle não há o que executar.
    if (acao === undefined) return { tipo: 'conversa' }

    const candidatos = this.candidatos(texto, dispositivos)

    if (candidatos.length === 0) {
      // Verbo sozinho não faz comando: "ligue para minha mãe" é conversa.
      // Só vira erro quando o enunciado fala de um aparelho que não existe.
      const falaDeAparelho = VOCABULARIO_DE_DISPOSITIVO.some((palavra) =>
        contemExpressao(texto, palavra),
      )
      if (!falaDeAparelho) return { tipo: 'conversa' }

      return {
        tipo: 'resposta_de_erro',
        codigo: 'alvo_desconhecido',
        mensagem: 'Não encontrei esse dispositivo, senhor.',
      }
    }

    // 2. Vários alvos possíveis: perguntar, nunca adivinhar.
    if (candidatos.length > 1) {
      return { tipo: 'pedir_desambiguacao', candidatos }
    }

    const alvo = candidatos[0]
    if (alvo === undefined) return { tipo: 'conversa' }

    // 3. Alvo existe mas não serve, ou não responde.
    if (!alvo.aceita(acao)) {
      return {
        tipo: 'resposta_de_erro',
        codigo: 'acao_nao_suportada',
        mensagem: `${alvo.nome} não faz isso, senhor.`,
      }
    }
    if (!alvo.estado.alcancavel) {
      return {
        tipo: 'resposta_de_erro',
        codigo: 'alvo_sem_resposta',
        mensagem: `${alvo.nome} não está respondendo, senhor.`,
      }
    }

    // 4. Alvo único, ação suportada.
    return { tipo: 'comando', comando: Comando.de(acao, alvo.id), alvo }
  }

  /**
   * A rotina cujo gatilho mais longo casa com o enunciado.
   *
   * Mais longo desempata: se "boa noite" e "boa noite a todos" forem gatilhos
   * de rotinas diferentes, a específica ganha. Sem isso a ordem do arquivo de
   * configuração decidiria, o que é acidente e não regra.
   */
  private rotinaPedida(
    texto: string,
    rotinas: readonly Rotina[],
  ): RotinaResolvida | undefined {
    let melhor: { rotina: Rotina; gatilho: string } | undefined

    for (const rotina of rotinas) {
      const gatilho = rotina.gatilhoEm(texto)
      if (gatilho === undefined) continue
      if (melhor === undefined || gatilho.length > melhor.gatilho.length) {
        melhor = { rotina, gatilho }
      }
    }

    if (melhor === undefined) return undefined
    return {
      tipo: 'rotina',
      rotina: melhor.rotina,
      gatilho: melhor.gatilho,
      alvos: [],
    }
  }

  private acaoPedida(texto: string): Acao | undefined {
    for (const verbo of VERBOS) {
      if (verbo.formas.some((forma) => contemExpressao(texto, forma))) {
        return verbo.acao
      }
    }
    return undefined
  }

  /**
   * Nome antes de tipo: "acenda o abajur do canto" identifica um aparelho, e
   * "acenda a luz" identifica uma categoria. Deixar os dois no mesmo saco
   * transformaria todo pedido nominal numa desambiguação desnecessária.
   *
   * O cômodo entra como filtro, não como critério de entrada: "acenda a luz da
   * sala" começa com todas as luzes e afunila para as da sala.
   */
  private candidatos(
    texto: string,
    dispositivos: readonly Dispositivo[],
  ): readonly Dispositivo[] {
    const porNome = dispositivos.filter((d) => d.ehMencionadoPorNome(texto))
    const encontrados =
      porNome.length > 0
        ? porNome
        : dispositivos.filter((d) => d.ehMencionadoPorTipo(texto))

    const noComodo = encontrados.filter((d) => d.estaNoComodo(texto))
    if (noComodo.length > 0) return noComodo

    // Cômodo nomeado, mas nenhum aparelho lá. Devolver a lista de outros
    // cômodos como "candidatos" faria o agente perguntar "qual delas?" e
    // oferecer a luz da cozinha para quem pediu a da garagem.
    if (
      Comodo.algumMencionadoEm(
        texto,
        encontrados.map((d) => d.comodo),
      )
    ) {
      return []
    }

    return encontrados
  }
}
