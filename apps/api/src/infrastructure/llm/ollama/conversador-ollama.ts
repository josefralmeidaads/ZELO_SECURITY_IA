import { z } from 'zod'

import type {
  ContextoDoModelo,
  Conversador,
} from '../../../domain/ports/conversador.js'
import type { Relogio } from '../../../domain/ports/relogio.js'
import type { Turno } from '../../../domain/value-objects/turno.js'
import {
  dataPorExtenso,
  FUSO_DA_CASA,
  horaPorExtenso,
} from '../../../domain/services/hora-por-extenso.js'
import { PERSONA_JARVIS } from '../persona/jarvis.js'
import { OllamaIndisponivel, OllamaRecusou } from './erros.js'

/**
 * Mantém o modelo residente na GPU entre um comando e outro.
 *
 * Mesmo argumento de `voice/CLAUDE.md` para o STT: recarregar o modelo a cada
 * ativação adiciona segundos de latência perceptível, e o alvo de D6 para a
 * primeira palavra é 1,5s. O padrão do Ollama são 5 minutos — curto demais
 * para um agente que fica em silêncio a maior parte do dia.
 */
const MANTER_CARREGADO = '30m'

/** Só o que este adapter consome. O resto da linha é descartado. */
const PedacoSchema = z.object({
  message: z.object({ content: z.string() }).optional(),
  done: z.boolean().optional(),
  error: z.string().optional(),
})

export interface OpcoesDoOllama {
  readonly url: string
  readonly modelo: string
  /** Injetável para teste — o adapter não deve exigir um servidor de verdade. */
  readonly buscar?: typeof fetch
  /**
   * De onde vem "agora". Injetável para o teste não depender do relógio.
   *
   * Existe porque o modelo **não tem** relógio: perguntado que horas eram, ele
   * respondeu "São 07h45 da manhã, senhor" às 10h, com toda a convicção.
   * Mandar a persona "não inventar" não resolve — sem o dado, ele preenche a
   * lacuna. Com o dado, acerta.
   */
  readonly relogio?: Relogio
}

/** O fuso da casa. O agente é doméstico e a casa não viaja. */
const FUSO = FUSO_DA_CASA

/**
 * A hora chega ao modelo **já por extenso**.
 *
 * Não é preciosismo: a resposta vai para o Piper, e "15:09" sintetizado sai
 * robótico. Pedir ao modelo que formate seria pior — um modelo de 8B que
 * recebe "15:09" e a instrução "fale por extenso" às vezes obedece e às vezes
 * inventa outro horário no caminho. Recebendo a frase pronta, ele só repete.
 */
function agoraPorExtenso(relogio: Relogio | undefined): string {
  const agora = relogio?.agora() ?? new Date()
  return `${dataPorExtenso(agora, FUSO)}, ${horaPorExtenso(agora, FUSO)}`
}

/**
 * Adapter local do `Conversador` (`docs/planejamento.md` §4: Ollama local é o
 * padrão; nuvem é exceção).
 *
 * A persona entra aqui, como mensagem `system`, e não no domínio — trocar o
 * jeito do agente não pode exigir tocar em caso de uso.
 */
export class ConversadorOllama implements Conversador {
  private readonly buscar: typeof fetch

  constructor(private readonly opcoes: OpcoesDoOllama) {
    this.buscar = opcoes.buscar ?? fetch
  }

  get identificador(): string {
    return `ollama:${this.opcoes.modelo}`
  }

  /**
   * Carrega o modelo na GPU sem gerar nada.
   *
   * Não está na port de propósito: aquecer é detalhe deste adapter — um
   * provedor de nuvem não tem o que aquecer — e a composition root conhece o
   * tipo concreto. Colocar isso em `Conversador` obrigaria todo adapter futuro
   * a implementar método vazio.
   *
   * Existe porque a primeira resposta depois do boot paga a carga inteira do
   * modelo: medi 46s com o llama3.1:8b, contra o alvo de 1,5s de D6. Pagar
   * isso durante o boot é invisível; pagar na primeira pergunta, não.
   */
  async aquecer(sinal?: AbortSignal): Promise<void> {
    const endereco = `${this.opcoes.url}/api/chat`
    try {
      // `messages` vazio faz o Ollama só residenciar o modelo e responder.
      await this.buscar(endereco, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.opcoes.modelo,
          messages: [],
          stream: false,
          keep_alive: MANTER_CARREGADO,
        }),
        ...(sinal ? { signal: sinal } : {}),
      })
    } catch (erro) {
      if (sinal?.aborted) return
      throw new OllamaIndisponivel(endereco, erro)
    }
  }

  async *conversar(
    turnos: readonly Turno[],
    contexto?: ContextoDoModelo,
    sinal?: AbortSignal,
  ): AsyncIterable<string> {
    // Os fatos entram como mensagem de sistema separada, e não coladas na
    // persona: assim o prompt mostra, na própria estrutura, o que é jeito do
    // agente e o que é dado do usuário — e trocar um não mexe no outro.
    const memoria =
      contexto === undefined || contexto.fatos.length === 0
        ? []
        : [
            {
              role: 'system',
              content: [
                'O que o senhor já lhe contou sobre si:',
                ...contexto.fatos.map((fato) => `- ${fato}`),
                'Use isso só quando for relevante. Não recite de volta.',
              ].join('\n'),
            },
          ]

    const corpo = {
      model: this.opcoes.modelo,
      stream: true,
      keep_alive: MANTER_CARREGADO,
      messages: [
        { role: 'system', content: PERSONA_JARVIS },
        {
          role: 'system',
          content: `Agora é ${agoraPorExtenso(this.opcoes.relogio)}. Use esta data e hora quando o senhor perguntar, repetindo por extenso como está escrito aqui — nunca em formato de relógio. Não estime.`,
        },
        ...memoria,
        ...turnos.map((turno) => ({
          role: turno.papel === 'usuario' ? 'user' : 'assistant',
          content: turno.texto,
        })),
      ],
    }

    const endereco = `${this.opcoes.url}/api/chat`
    let resposta: Response
    try {
      resposta = await this.buscar(endereco, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(corpo),
        ...(sinal ? { signal: sinal } : {}),
      })
    } catch (erro) {
      // Abortar é escolha de quem chamou, não falha do servidor.
      if (sinal?.aborted) return
      throw new OllamaIndisponivel(endereco, erro)
    }

    if (!resposta.ok) {
      throw new OllamaRecusou(
        `HTTP ${String(resposta.status)} — ${(await resposta.text()).trim() || 'sem detalhe'}`,
      )
    }
    if (resposta.body === null) {
      throw new OllamaRecusou('resposta sem corpo')
    }

    for await (const linha of linhas(resposta.body, sinal)) {
      // Linha que não conhecemos é ruído de versão nova, não motivo para parar.
      const pedaco = PedacoSchema.safeParse(comoJson(linha))
      if (!pedaco.success) continue
      if (pedaco.data.error !== undefined) {
        throw new OllamaRecusou(pedaco.data.error)
      }

      const conteudo = pedaco.data.message?.content
      if (conteudo !== undefined && conteudo !== '') yield conteudo
      if (pedaco.data.done === true) return
    }
  }
}

/** JSON quebrado no meio do stream não derruba a conversa — vira linha ignorada. */
function comoJson(linha: string): unknown {
  try {
    return JSON.parse(linha)
  } catch {
    return undefined
  }
}

/**
 * O Ollama responde NDJSON: um objeto por linha, enviados aos poucos. Um
 * pedaço da rede não corresponde a uma linha — pode trazer meia linha ou
 * três — então o resto fica no buffer até o `\n` chegar.
 */
async function* linhas(
  corpo: ReadableStream<Uint8Array>,
  sinal?: AbortSignal,
): AsyncIterable<string> {
  const decodificador = new TextDecoder()
  let buffer = ''

  for await (const bloco of corpo) {
    if (sinal?.aborted) return
    buffer += decodificador.decode(bloco, { stream: true })

    let quebra = buffer.indexOf('\n')
    while (quebra !== -1) {
      const linha = buffer.slice(0, quebra).trim()
      buffer = buffer.slice(quebra + 1)
      if (linha !== '') yield linha
      quebra = buffer.indexOf('\n')
    }
  }

  const resto = buffer.trim()
  if (resto !== '') yield resto
}
