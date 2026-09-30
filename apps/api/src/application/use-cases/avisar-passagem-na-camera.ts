import type {
  AnunciadorDeVoz,
  AvisoDaCamera,
  CanalDeAviso,
  RegistroDePassagens,
  RepositorioDeRostos,
} from '../../domain/ports/canal-de-aviso.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import {
  duracaoEscrita,
  duracaoFalada,
} from '../../domain/services/duracao-por-extenso.js'
import { FUSO_DA_CASA } from '../../domain/services/hora-por-extenso.js'
import {
  reconhecer,
  type Reconhecimento,
} from '../../domain/services/reconhecer-rosto.js'

export interface Chegada {
  readonly passagemId: string
  readonly confianca: number
  readonly quantidade: number
  readonly original?: Uint8Array
  readonly rosto?: Uint8Array
  /** Só existe com rosto de frente — de costas não há o que reconhecer. */
  readonly assinatura?: readonly number[]
}

/**
 * Alguém passou pela câmera da Entrada: o Jarvis fala, o celular recebe, e —
 * se for alguém que ele não conhece — pergunta o nome.
 *
 * Dois momentos por passagem, e só dois — a regra de "uma chegada, uma saída"
 * é da ponte, que vê os quadros. Aqui se decide o que dizer e para onde.
 *
 * **Os canais correm em paralelo e falham sozinhos.** O push precisa ser
 * imediato; esperar o WhatsApp (que sobe um Chrome, resolve o número e envia
 * foto) antes dele jogaria fora justamente o motivo de ter push.
 *
 * **A pergunta do nome vem depois dos avisos**, como o Jose pediu: primeiro o
 * que aconteceu, depois o que fazer com isso.
 *
 * O texto é fixo e não passa pelo LLM, pelo motivo de sempre neste projeto: o
 * fato é determinístico, e um modelo de 8B descreveria quem passou sem ter
 * visto nada além de uma caixa.
 */
export class AvisarPassagemNaCamera {
  #chegouAs: string | undefined
  #quem: string | undefined

  constructor(
    private readonly deps: {
      readonly canais: readonly CanalDeAviso[]
      readonly voz: AnunciadorDeVoz
      readonly relogio: Relogio
      readonly rostos: RepositorioDeRostos
      readonly passagens: RegistroDePassagens
      /** Pergunta, depois dos avisos, se o dono quer dar nome à pessoa. */
      readonly perguntarNome?: (passagemId: string) => Promise<void>
      readonly aoFalhar?: (canal: string, erro: unknown) => void
    },
  ) {}

  async chegou(chegada: Chegada): Promise<Reconhecimento | undefined> {
    const hora = horaCurta(this.deps.relogio.agora())
    this.#chegouAs = hora

    const reconhecida =
      chegada.assinatura === undefined
        ? undefined
        : reconhecer(chegada.assinatura, this.deps.rostos.listar())
    this.#quem = reconhecida?.nome

    // "Reconheci José" e não "José identificado": o particípio teria gênero, e
    // o nome não diz qual.
    this.deps.voz.dizer(
      reconhecida === undefined
        ? 'Senhor, pessoa identificada passando na câmera.'
        : `Senhor, reconheci ${reconhecida.nome} na câmera.`,
    )

    const confianca = `${String(Math.round(chegada.confianca * 100))}%`
    const quem =
      reconhecida !== undefined
        ? `${reconhecida.nome} reconhecido(a) — ${String(Math.round(reconhecida.semelhanca * 100))}% de semelhança do rosto`
        : chegada.quantidade > 1
          ? `${String(chegada.quantidade)} pessoas identificadas`
          : 'Pessoa identificada'

    await this.#enviar({
      tipo: 'chegada',
      titulo:
        reconhecida === undefined
          ? 'Pessoa na câmera da entrada'
          : `${reconhecida.nome} na câmera da entrada`,
      texto: `${quem} às ${hora} · ${confianca} de confiança.`,
      ...(chegada.original === undefined
        ? {}
        : {
            fotos: {
              passagemId: chegada.passagemId,
              original: chegada.original,
              ...(chegada.rosto === undefined ? {} : { rosto: chegada.rosto }),
              rostoVisivel: chegada.assinatura !== undefined,
            },
          }),
    })

    // Só se há rosto para lembrar: nomear uma foto de costas não ensinaria o
    // reconhecimento a nada, e a pergunta viraria ruído.
    if (
      reconhecida === undefined &&
      chegada.assinatura !== undefined &&
      this.deps.perguntarNome !== undefined
    ) {
      try {
        await this.deps.perguntarNome(chegada.passagemId)
      } catch (erro) {
        this.deps.aoFalhar?.('pergunta do nome', erro)
      }
    }
    return reconhecida
  }

  async saiu(duracaoS: number): Promise<void> {
    const quem = this.#quem
    this.deps.voz.dizer(
      quem === undefined
        ? `Senhor, a pessoa identificada anteriormente permaneceu por ${duracaoFalada(duracaoS)} na câmera.`
        : `Senhor, ${quem} permaneceu por ${duracaoFalada(duracaoS)} na câmera.`,
    )

    const chegada =
      this.#chegouAs === undefined ? '' : ` Chegou às ${this.#chegouAs}.`
    this.#chegouAs = undefined
    this.#quem = undefined
    await this.#enviar({
      tipo: 'saida',
      titulo:
        quem === undefined
          ? 'A pessoa saiu da câmera'
          : `${quem} saiu da câmera`,
      texto: `Permaneceu ${duracaoEscrita(duracaoS)} na câmera da entrada.${chegada}`,
    })
  }

  /**
   * O dono respondeu: um nome, ou `null` para deixar anônima.
   *
   * Devolve a frase de confirmação — quem perguntou é quem responde, pelo
   * mesmo canal.
   */
  nomear(passagemId: string, nome: string | null): string {
    this.deps.passagens.marcar(passagemId, nome)
    if (nome === null) return 'Certo, senhor. A pessoa fica anônima.'

    const assinatura = this.deps.passagens.assinaturaDe(passagemId)
    if (assinatura === undefined) {
      return `Anotei ${nome}, mas o rosto não estava visível nesta foto — não dá para reconhecer da próxima vez.`
    }
    this.deps.rostos.lembrar(nome, assinatura)
    return `Anotado, senhor: ${nome}. Da próxima vez que passar pela câmera, eu digo o nome.`
  }

  async #enviar(aviso: AvisoDaCamera): Promise<void> {
    const resultados = await Promise.allSettled(
      this.deps.canais.map((canal) => canal.enviar(aviso)),
    )
    resultados.forEach((resultado, indice) => {
      if (resultado.status === 'rejected') {
        this.deps.aoFalhar?.(
          this.deps.canais[indice]?.nome ?? '?',
          resultado.reason,
        )
      }
    })
  }
}

function horaCurta(quando: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: FUSO_DA_CASA,
  }).format(quando)
}
