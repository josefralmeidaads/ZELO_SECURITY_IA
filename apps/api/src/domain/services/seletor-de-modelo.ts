import type { Intencao } from '../value-objects/intencao.js'
import type { DecisaoDeRoteamento } from '../value-objects/destino-llm.js'
import type { Enunciado } from '../value-objects/enunciado.js'
import { contemExpressao } from '../value-objects/texto.js'

/**
 * Pedido explícito do usuário para usar a nuvem.
 *
 * Lista curta e literal de propósito: "modelo grande" precisa ser uma escolha
 * dita, não uma inferência sobre o tom da pergunta.
 */
const PEDIDOS_DE_NUVEM: readonly string[] = [
  'modelo grande',
  'modelo maior',
  'usa a nuvem',
  'use a nuvem',
  'pergunta pro modelo grande',
  'pergunte ao modelo grande',
  'manda pra nuvem',
]

/**
 * A lista curta e nomeada de D7 — tarefas que o modelo local não entrega bem.
 *
 * Cada entrada é um gatilho verificável, não uma categoria vaga. Crescer esta
 * lista é uma decisão consciente, e é isso que a torna auditável.
 */
const TAREFAS_ALEM_DO_LOCAL: readonly {
  readonly termos: readonly string[]
  readonly motivo: string
}[] = [
  {
    termos: ['código', 'codigo', 'função', 'funcao', 'script', 'programa'],
    motivo: 'tarefa de código — está na lista de D7',
  },
  {
    termos: ['passo a passo', 'detalhadamente', 'explique em detalhe'],
    motivo: 'raciocínio de várias etapas — está na lista de D7',
  },
  {
    termos: ['redija', 'escreva um texto', 'artigo', 'redação', 'redacao'],
    motivo: 'texto longo — está na lista de D7',
  },
]

/**
 * Decide onde a resposta é gerada.
 *
 * As cinco regras de apps/api/CLAUDE.md:
 *
 * ```
 * 1. enunciado resolve como comando de dispositivo  → local, sempre
 * 2. conversa simples ou consulta à memória          → local
 * 3. tarefa que excede a capacidade local            → candidato a nuvem
 * 4. destino = nuvem E há fato pessoal no contexto   → PEDIR AUTORIZAÇÃO
 * 5. autorização negada                              → responder com o local
 * ```
 *
 * As regras 4 e 5 **não** estão aqui: quem as executa é
 * `AutorizarCompartilhamento`, porque envolvem I/O (perguntar ao usuário) e
 * este é um serviço de domínio puro. O que este seletor faz é produzir o
 * `destino` que as dispara.
 *
 * **Ollama local é o padrão** (`CLAUDE.md` da raiz). Nuvem é exceção, e toda
 * exceção sai daqui com uma frase que a justifica.
 */
export class SeletorDeModelo {
  constructor(private readonly nuvemHabilitada: boolean) {}

  decidir(
    enunciado: Enunciado,
    intencao: Intencao,
    localJaFalhou = false,
  ): DecisaoDeRoteamento {
    // A nuvem desligada encerra o assunto antes de qualquer heurística.
    // D1: ela nasce desligada e o padrão precisa sobreviver à distração.
    if (!this.nuvemHabilitada) {
      return { destino: 'local', motivo: 'nuvem desligada por configuração' }
    }

    // 1. Comando de dispositivo não chega a nenhum modelo — mas se chegasse,
    //    seria local. Estado da casa nunca vale uma saída de dado.
    if (intencao.tipo !== 'conversa') {
      return { destino: 'local', motivo: 'comando de dispositivo' }
    }

    const texto = enunciado.texto

    const pedido = PEDIDOS_DE_NUVEM.find((frase) =>
      contemExpressao(texto, frase),
    )
    if (pedido !== undefined) {
      return { destino: 'nuvem', motivo: `o senhor pediu: "${pedido}"` }
    }

    if (localJaFalhou) {
      return {
        destino: 'nuvem',
        motivo: 'o modelo local tentou e não deu conta',
      }
    }

    const tarefa = TAREFAS_ALEM_DO_LOCAL.find((candidata) =>
      candidata.termos.some((termo) => contemExpressao(texto, termo)),
    )
    if (tarefa !== undefined) {
      return { destino: 'nuvem', motivo: tarefa.motivo }
    }

    // 2. O resto é local. Este é o caminho comum, e é ele que faz a mitigação
    //    de D10 funcionar: a maioria das chamadas não carrega fato nenhum.
    return { destino: 'local', motivo: 'conversa comum' }
  }
}
