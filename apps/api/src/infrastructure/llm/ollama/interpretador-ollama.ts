import { z } from 'zod'

import type { InterpretadorDeCapacidades } from '../../../domain/ports/interpretador-de-capacidades.js'
import {
  CATALOGO_DE_CAPACIDADES,
  type ChamadaDeCapacidade,
} from '../../../domain/value-objects/capacidade.js'

/**
 * O que o modelo tem permissão de devolver — e a validação que faz isso valer.
 *
 * `nome` é um enum fechado, não uma string: o modelo **inventa** capacidade
 * quando não encontra uma que sirva, e um enum recusa isso antes de o valor
 * sair daqui. É o mecanismo inteiro de D31 em quatro linhas.
 */
const ChamadaSchema = z.discriminatedUnion('nome', [
  z.object({ nome: z.literal('abrir_programa'), alvo: z.string().min(1) }),
  z.object({ nome: z.literal('fechar_programa'), alvo: z.string().min(1) }),
  z.object({ nome: z.literal('aprender_programa'), alvo: z.string().min(1) }),
  z.object({
    nome: z.literal('buscar_na_web'),
    servico: z.string().min(1),
    termo: z.string(),
  }),
  // Sem campo nenhum: não há o que o modelo possa dizer sobre desligar além
  // de "é isso". A confirmação vem de outro lugar, e por outro caminho.
  z.object({ nome: z.literal('desligar_computador') }),
])

const RespostaSchema = z.object({
  message: z.object({ content: z.string() }).optional(),
})

/**
 * Como o catálogo do domínio vira instrução, sem ser escrito duas vezes.
 *
 * O prompt é montado da mesma constante que `intencaoDaChamada` valida —
 * descrever num lugar e validar noutro faria as duas divergirem, e o sintoma
 * seria o modelo pedindo algo que o domínio recusa em silêncio.
 */
function instrucoes(conhecidos: readonly string[]): string {
  const linhas = CATALOGO_DE_CAPACIDADES.map(
    (capacidade) =>
      `- ${capacidade.descricao}\n  Formato: ${capacidade.parametros}\n` +
      `  Exemplo de pedido: "${capacidade.exemplo}"`,
  ).join('\n')

  /*
   * O vocabulário, que é a metade que faltava.
   *
   * Sem esta lista, "fechar ou insominar" — Insomnia, saindo destroçado do
   * Whisper — foi classificado como pedido nenhum, virou conversa, e o modelo
   * respondeu que o programa "está aberto e funcionando normalmente, mas não
   * sei desligá-lo". Com ela, o mesmo áudio vira `fechar_programa` com o alvo
   * escrito certo, em 360ms. A frase com ponto final e a sem ponto passaram a
   * dar o mesmo resultado, o que antes não acontecia.
   *
   * É vocabulário, não permissão: D31 diz que capacidade é código e vocabulário
   * se aprende, e a lista de programas é exatamente o lado que se aprende. A
   * permissão continua sendo conferida no domínio, contra a lista de D20.
   *
   * A última linha é a que impede o efeito colateral medido: com a lista à
   * vista, o modelo tende a **encaixar à força** qualquer pedido no nome mais
   * próximo — "abra o Photoshop" voltou como "Docker Desktop" até a instrução
   * existir.
   */
  const vocabulario =
    conhecidos.length === 0
      ? []
      : [
          '',
          `Programas conhecidos: ${conhecidos.join(', ')}.`,
          'O pedido vem de reconhecimento de fala e pode estar mal transcrito.',
          'Se o programa pedido for um da lista, copie o nome exatamente como',
          'está escrito nela.',
          'Se não for nenhum da lista, copie o nome como o usuário falou.',
          'NUNCA troque um programa que não está na lista por um que está.',
        ]

  return [
    'Você classifica pedidos em português para um assistente doméstico.',
    'Responda APENAS com JSON, sem texto antes ou depois.',
    '',
    'As ações possíveis são exatamente estas:',
    linhas,
    ...vocabulario,
    '',
    // O escape mais importante do prompt. Sem ele o modelo força um encaixe
    // em qualquer frase, porque foi isso que a instrução pediu — e conversa
    // comum vira comando.
    'Se o pedido não for exatamente uma dessas ações, responda {"nome":"nenhuma"}.',
    'Na dúvida, responda {"nome":"nenhuma"}.',
    'Nunca invente uma ação que não esteja na lista.',
  ].join('\n')
}

export interface OpcoesDoInterpretador {
  readonly url: string
  readonly modelo: string
  readonly buscar?: typeof fetch
  /**
   * Teto de espera. Curto de propósito: isto roda **antes** da resposta, e
   * cada milissegundo aqui atrasa a primeira palavra falada. Estourar o tempo
   * devolve `undefined`, e o pedido segue como conversa — que é o que
   * acontecia antes deste passe existir.
   */
  readonly tempoLimiteMs?: number
}

/**
 * O segundo passe de D31, no modelo local.
 *
 * Local pelo mesmo motivo de tudo o mais neste projeto: classificar um pedido
 * exige ver o pedido, e o pedido é fala do usuário dentro da casa dele.
 */
export class InterpretadorOllama implements InterpretadorDeCapacidades {
  private readonly buscar: typeof fetch

  constructor(private readonly opcoes: OpcoesDoInterpretador) {
    this.buscar = opcoes.buscar ?? fetch
  }

  async interpretar(
    texto: string,
    conhecidos: readonly string[] = [],
  ): Promise<ChamadaDeCapacidade | undefined> {
    if (texto.trim() === '') return undefined

    try {
      const resposta = await this.buscar(`${this.opcoes.url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(this.opcoes.tempoLimiteMs ?? 2_000),
        body: JSON.stringify({
          model: this.opcoes.modelo,
          stream: false,
          // O Ollama garante JSON sintático; o enum de `ChamadaSchema` é quem
          // garante o **conteúdo**. Um sem o outro não basta.
          format: 'json',
          keep_alive: '30m',
          messages: [
            { role: 'system', content: instrucoes(conhecidos) },
            { role: 'user', content: texto },
          ],
          options: {
            // Classificação não quer criatividade. Zero também torna o
            // comportamento reproduzível, que é o que permite depurar quando
            // um pedido real for classificado errado.
            temperature: 0,
            // A resposta é um JSON de uma linha. Teto baixo corta pela raiz o
            // modelo que resolve explicar a decisão.
            num_predict: 80,
          },
        }),
      })

      if (!resposta.ok) return undefined

      const corpo = RespostaSchema.safeParse(await resposta.json())
      if (!corpo.success) return undefined

      const conteudo = corpo.data.message?.content ?? ''
      if (conteudo.trim() === '') return undefined

      const chamada = ChamadaSchema.safeParse(JSON.parse(conteudo))
      // Falhou a validação: ou é `{"nome":"nenhuma"}`, que é o desfecho
      // esperado e frequente, ou o modelo inventou. Os dois viram conversa.
      return chamada.success ? chamada.data : undefined
    } catch {
      // Modelo fora do ar, tempo esgotado, JSON quebrado. Todos o mesmo
      // desfecho: segue como conversa, exatamente como antes deste passe.
      return undefined
    }
  }
}
