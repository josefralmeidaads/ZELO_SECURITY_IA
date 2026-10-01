import type {
  AnunciadorDeVoz,
  AvisoDaCamera,
  Campainha,
  CanalDeAviso,
  FotosDaPassagem,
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
  daCamera,
  fraseDaPorta,
} from '../../domain/services/lugar-da-camera.js'
import {
  reconhecer,
  rostoServe,
  serveParaAprender,
  type Assinaturas,
  type Reconhecimento,
} from '../../domain/services/reconhecer-rosto.js'

export interface Deteccao {
  readonly passagemId: string
  readonly confianca: number
  readonly quantidade: number
}

export interface Fotografia {
  readonly passagemId: string
  readonly original?: Uint8Array
  readonly rosto?: Uint8Array
  readonly assinaturas: Assinaturas
  /** A trilha do fotografado: é por ela que se sabe se é quem está na porta. */
  readonly trilha?: number
  /** O rosto alinhado e o corpo, pequenos — as fotos da amostra se aprender. */
  readonly miniatura?: Uint8Array
  readonly corpo?: Uint8Array
}

/** Os lugares em que a campainha toca, ligáveis no painel de avisos. */
export interface CanaisLigados {
  readonly zelo: boolean
  readonly alexa: boolean
  readonly push: boolean
  readonly whatsapp: boolean
}

export interface ChegadaNaPorta {
  readonly passagemId?: string
  /** Passou pela grade (`entrou`) ou ficou nela (`parada`). */
  readonly motivo?: 'entrou' | 'parada'
  /** A trilha de quem chegou à grade. */
  readonly trilha?: number
  /** O nome que o overlay já dava a essa trilha, se algum. */
  readonly nome?: string
}

/** O rosto visto de novo no meio da passagem (`ponte.py`, `_rever_rostos`). */
export interface Revista {
  readonly trilha: number
  readonly assinaturas: Assinaturas
  readonly miniatura?: Uint8Array
  readonly corpo?: Uint8Array
}

/**
 * Quanto esperar para dizer o mesmo nome de novo, pelo rosto.
 *
 * O rastreador troca o id de quem fica meio encoberto pela grade, e cada
 * trilha nova seria revista e anunciada. Quem sai e volta — o Bruno às 13:26
 * de 2026-10-01 — leva mais que isto.
 */
const REANUNCIAR_MS = 8_000
/** Pela roupa, o mesmo nome só volta a ser dito depois de um minuto. */
const REANUNCIAR_PELA_ROUPA_MS = 60_000

/**
 * Alguém passou pela câmera da Entrada.
 *
 * Três momentos, e cada um fala por um canal diferente:
 *
 * 1. **Detectou** — o push sai na hora, sem foto. A detecção não espera nada.
 * 2. **Fotografou** — a ponte só tira a foto com a pessoa inteira no quadro
 *    (pedido do Jose: o ciclista das 14:34 saiu cortado ao meio na borda).
 *    Aqui o Zelo fala, reconhece, e manda as fotos pelo WhatsApp. Conhecida:
 *    fala o nome e não pergunta nada. Desconhecida: pergunta se o dono conhece.
 * 3. **Chegou à porta** — passou da calçada para a grade da varanda: a
 *    campainha toca no Zelo (PC e navegadores) e na Alexa, com o nome de
 *    quem é, e o push e o WhatsApp levam a foto.
 * 4. **Saiu** — voz, push e WhatsApp com o tempo que ficou.
 *
 * **Os canais correm em paralelo e falham sozinhos.** Um WhatsApp fora do ar
 * não segura o push.
 *
 * O texto é fixo e não passa pelo LLM, pelo motivo de sempre neste projeto: o
 * fato é determinístico, e um modelo de 8B descreveria quem passou sem ter
 * visto nada além de uma caixa.
 */
export class AvisarPassagemNaCamera {
  #chegouAs: string | undefined
  #quem: Reconhecimento | undefined
  #confianca = 0
  #quantidade = 1
  #trilhaDaFoto: number | undefined
  /** Último anúncio de cada nome: quando, e se foi pelo rosto ou pela roupa. */
  readonly #anunciados = new Map<
    string,
    { readonly em: number; readonly por: Reconhecimento['por'] }
  >()

  constructor(
    private readonly deps: {
      /** O push: rápido, sem foto (o iPhone não mostra imagem). */
      readonly imediatos: readonly CanalDeAviso[]
      /** O WhatsApp: com as fotos, e é onde a conversa do nome acontece. */
      readonly comFoto: readonly CanalDeAviso[]
      readonly voz: AnunciadorDeVoz
      /** O Zelo e a Alexa, quando alguém chega à porta. */
      readonly campainhas?: readonly Campainha[]
      /** O nome da câmera ativa — "Entrada", "Quintal". */
      readonly camera?: () => string
      /** Onde a campainha toca. Ausente: em todos. */
      readonly canais?: () => CanaisLigados
      /** As fotos guardadas da passagem, para o aviso da porta. */
      readonly fotosDa?: (passagemId: string) => FotosDaPassagem | undefined
      readonly relogio: Relogio
      readonly rostos: RepositorioDeRostos
      readonly passagens: RegistroDePassagens
      /**
       * Depois das fotos: "Você conhece essa pessoa?" para desconhecida, ou
       * "Parece ser José — é ele?" quando foi reconhecida só pela roupa e a
       * foto tem rosto (o SIM ensina o rosto).
       */
      readonly perguntar?: (
        passagemId: string,
        hora: string,
        sugestao?: string,
      ) => Promise<void>
      readonly aoFalhar?: (canal: string, erro: unknown) => void
      /**
       * Cada toque da campainha, com o que cada canal respondeu (`ok` ou o
       * erro). Vai para um arquivo: "não tocou na Alexa" se responde lendo,
       * não adivinhando.
       */
      readonly aoTocarCampainha?: (registro: {
        readonly quem: string
        readonly motivo: 'entrou' | 'parada'
        readonly camera: string
        readonly canais: Readonly<Record<string, string>>
      }) => void
    },
  ) {}

  async detectou(deteccao: Deteccao): Promise<void> {
    const hora = horaCurta(this.deps.relogio.agora())
    this.#chegouAs = hora
    this.#quem = undefined
    this.#confianca = deteccao.confianca
    this.#quantidade = deteccao.quantidade
    this.#trilhaDaFoto = undefined

    const quem =
      deteccao.quantidade > 1
        ? `${String(deteccao.quantidade)} pessoas detectadas`
        : 'Pessoa detectada'
    await this.#enviar(this.deps.imediatos, {
      tipo: 'deteccao',
      titulo: `Pessoa na câmera ${this.#daCamera()}`,
      texto: `${quem} às ${hora} · ${porcento(deteccao.confianca)} de confiança. A foto vem no WhatsApp.`,
      passagemId: deteccao.passagemId,
    })
  }

  async fotografou(foto: Fotografia): Promise<Reconhecimento | undefined> {
    const hora = this.#chegouAs ?? horaCurta(this.deps.relogio.agora())
    const reconhecida = reconhecer(
      foto.assinaturas,
      this.deps.rostos.listar(),
      this.deps.relogio.agora().getTime(),
    )
    this.#quem = reconhecida
    this.#trilhaDaFoto = foto.trilha
    this.#aprender(reconhecida, foto)
    if (reconhecida !== undefined) {
      this.#anunciados.set(reconhecida.nome, {
        em: this.deps.relogio.agora().getTime(),
        por: reconhecida.por,
      })
    }

    // As frases são as do Jose, ditadas em 2026-09-30. Pela roupa, o ", pela
    // roupa" no fim é o que separa certeza de sugestão: o rosto afirma, a
    // aparência só aponta.
    this.deps.voz.dizer(
      reconhecida === undefined
        ? 'Senhor, pessoa identificada passando na câmera.'
        : reconhecida.por === 'rosto'
          ? `Senhor, pessoa ${reconhecida.nome} identificado na câmera.`
          : `Senhor, pessoa ${reconhecida.nome} identificado na câmera, pela roupa.`,
    )

    const quem =
      reconhecida === undefined
        ? this.#quantidade > 1
          ? `${String(this.#quantidade)} pessoas identificadas`
          : 'Pessoa identificada'
        : reconhecida.por === 'rosto'
          ? `${reconhecida.nome}, pelo rosto (${porcento(reconhecida.semelhanca)} de semelhança)`
          : `Parece ser ${reconhecida.nome}, pela roupa (${porcento(reconhecida.semelhanca)} de semelhança)`
    const titulo =
      reconhecida === undefined
        ? `Pessoa na câmera ${this.#daCamera()}`
        : `${reconhecida.nome} na câmera ${this.#daCamera()}`
    const texto = `${quem} às ${hora} · ${porcento(this.#confianca)} de confiança.`

    const aviso: AvisoDaCamera = {
      tipo: 'chegada',
      titulo,
      texto,
      passagemId: foto.passagemId,
      ...(foto.original === undefined
        ? {}
        : {
            fotos: {
              passagemId: foto.passagemId,
              original: foto.original,
              ...(foto.rosto === undefined ? {} : { rosto: foto.rosto }),
              rostoVisivel: foto.assinaturas.rosto !== undefined,
            },
          }),
    }
    // Conhecida ganha um segundo push, agora com o nome — o primeiro só dizia
    // "pessoa". Desconhecida não: o push já saiu, e a conversa é no WhatsApp.
    await this.#enviar(
      reconhecida === undefined
        ? this.deps.comFoto
        : [...this.deps.imediatos, ...this.deps.comFoto],
      aviso,
    )

    const confirmar =
      reconhecida?.por === 'aparencia' && foto.assinaturas.rosto !== undefined
    if (
      (reconhecida === undefined || confirmar) &&
      this.deps.perguntar !== undefined
    ) {
      try {
        await this.deps.perguntar(
          foto.passagemId,
          hora,
          confirmar ? reconhecida.nome : undefined,
        )
      } catch (erro) {
        this.deps.aoFalhar?.('pergunta', erro)
      }
    }
    return reconhecida
  }

  /**
   * O rosto apareceu de novo no meio da passagem: reconhece e fala.
   *
   * Pedido do Jose em 2026-10-01: o Bruno saiu de costas, reconhecido pela
   * roupa, e voltou de frente segundos depois — na mesma passagem, sem foto
   * nova, e o Zelo não disse nada. Só o rosto conta aqui: a roupa já foi
   * julgada na foto. Fala se o nome é novo nesta passagem, se antes era só
   * pela roupa, ou se o último anúncio passou de `REANUNCIAR_MS`.
   */
  reviu(revista: Revista): Reconhecimento | undefined {
    const { rosto, qualidade, aparencia } = revista.assinaturas
    if (rosto === undefined || !rostoServe({ rosto, qualidade })) {
      return aparencia === undefined
        ? undefined
        : this.#reviuPelaRoupa(revista.trilha, aparencia)
    }
    const agora = this.deps.relogio.agora().getTime()
    const reconhecida = reconhecer(
      { rosto, qualidade },
      this.deps.rostos.listar(),
      agora,
    )
    if (reconhecida?.por !== 'rosto') return undefined
    this.#aprender(reconhecida, revista)

    if (this.#quem === undefined || this.#quem.por === 'aparencia') {
      this.#quem = reconhecida
      this.#trilhaDaFoto = revista.trilha
    }
    const anterior = this.#anunciados.get(reconhecida.nome)
    if (
      anterior === undefined ||
      anterior.por === 'aparencia' ||
      agora - anterior.em >= REANUNCIAR_MS
    ) {
      this.#anunciados.set(reconhecida.nome, { em: agora, por: 'rosto' })
      this.deps.voz.dizer(
        `Senhor, pessoa ${reconhecida.nome} identificado na câmera.`,
      )
    }
    return reconhecida
  }

  /**
   * Sem rosto, de longe ou de costas: a roupa do dia, que um rosto ou o
   * cadastro já confirmou hoje. Dá nome ao overlay; fala só se esse nome não
   * foi dito no último minuto — quem já foi anunciado de perto não precisa ser
   * anunciado de novo a cada passo.
   */
  #reviuPelaRoupa(
    trilha: number,
    aparencia: readonly number[],
  ): Reconhecimento | undefined {
    const agora = this.deps.relogio.agora().getTime()
    const reconhecida = reconhecer(
      { aparencia },
      this.deps.rostos.listar(),
      agora,
    )
    if (reconhecida === undefined) return undefined
    if (this.#quem === undefined) {
      this.#quem = reconhecida
      this.#trilhaDaFoto = trilha
    }
    const anterior = this.#anunciados.get(reconhecida.nome)
    if (
      anterior === undefined ||
      agora - anterior.em >= REANUNCIAR_PELA_ROUPA_MS
    ) {
      this.#anunciados.set(reconhecida.nome, { em: agora, por: 'aparencia' })
      this.deps.voz.dizer(
        `Senhor, pessoa ${reconhecida.nome} identificado na câmera, pela roupa.`,
      )
    }
    return reconhecida
  }

  /**
   * O que o reconhecimento ensina à biometria, sem o dono.
   *
   * - **Pelo rosto, com folga larga** (`serveParaAprender`): o rosto vira
   *   amostra nova — é como a biometria cresce com o uso.
   * - **Pelo rosto, qualquer um que passou nas travas**: a roupa desta foto
   *   fica como a roupa de hoje dessa pessoa. É o que reconhece **de costas**
   *   quando ela for embora: a roupa foi confirmada por um rosto.
   * - **Pela roupa**: nada. A roupa ensinando quem é quem faria de um engano
   *   uma regra.
   */
  #aprender(
    reconhecida: Reconhecimento | undefined,
    foto: {
      readonly assinaturas: Assinaturas
      readonly miniatura?: Uint8Array
      readonly corpo?: Uint8Array
    },
  ): void {
    if (reconhecida?.por !== 'rosto') return
    const { rosto, qualidade, aparencia } = foto.assinaturas
    const rostoNovo = serveParaAprender(reconhecida, qualidade)
    if (!rostoNovo && aparencia === undefined) return
    this.deps.rostos.lembrar(
      reconhecida.nome,
      {
        origem: 'aprendida',
        ...(rostoNovo ? { rosto, qualidade, miniatura: foto.miniatura } : {}),
        aparencia,
        corpo: foto.corpo,
      },
      this.deps.relogio.agora().getTime(),
    )
  }

  async saiu(duracaoS: number): Promise<void> {
    const quem = this.#quem?.nome
    this.deps.voz.dizer(
      quem === undefined
        ? `Senhor, a pessoa identificada anteriormente permaneceu por ${duracaoFalada(duracaoS)} na câmera.`
        : `Senhor, pessoa ${quem} permaneceu por ${duracaoFalada(duracaoS)} na câmera.`,
    )

    const chegada =
      this.#chegouAs === undefined ? '' : ` Chegou às ${this.#chegouAs}.`
    this.#chegouAs = undefined
    this.#quem = undefined
    await this.#enviar([...this.deps.imediatos, ...this.deps.comFoto], {
      tipo: 'saida',
      titulo:
        quem === undefined
          ? 'A pessoa saiu da câmera'
          : `${quem} saiu da câmera`,
      texto: `Permaneceu ${duracaoEscrita(duracaoS)} na câmera ${this.#daCamera()}.${chegada}`,
    })
  }

  /**
   * Alguém chegou à grade da varanda vindo da rua: a campainha.
   *
   * Pedido do Jose em 2026-10-01, com o vídeo dele mesmo entrando pela grade.
   * A frase é a mesma em todo lugar — caixas do PC, navegadores, Alexa — e a
   * campainha toca antes dela em cada um. Desconhecida: "alguém", e a
   * pergunta "você conhece?" volta ao WhatsApp, agora que a pessoa está na
   * porta. Conhecida: o nome, sem pergunta.
   */
  async naPorta(porta: ChegadaNaPorta): Promise<Reconhecimento | undefined> {
    const quem = this.#quemChegou(porta)
    const hora = horaCurta(this.deps.relogio.agora())
    const nome = quem?.nome
    const camera = this.deps.camera?.() ?? 'Entrada'
    const motivo = porta.motivo ?? 'parada'
    const pelaRoupa = quem?.por === 'aparencia' ? ', pela roupa' : ''
    const frase = `Senhor, ${fraseDaPorta(nome ?? 'alguém', camera, motivo)}${pelaRoupa}.`
    const ondeEsta = fraseDaPorta(nome ?? 'Alguém', camera, motivo)

    const fotos =
      porta.passagemId === undefined
        ? undefined
        : this.deps.fotosDa?.(porta.passagemId)
    const aviso: AvisoDaCamera = {
      tipo: 'porta',
      titulo: `🔔 ${nome ?? 'Alguém'} na porta ${daCamera(camera)}`,
      texto:
        nome === undefined
          ? `${ondeEsta} às ${hora}. Toque para ver a foto e dizer se conhece.`
          : `${ondeEsta} às ${hora}.`,
      ...(porta.passagemId === undefined
        ? {}
        : { passagemId: porta.passagemId }),
      ...(fotos === undefined ? {} : { fotos }),
    }

    // Canal que não está na lista (um adaptador novo) toca: desligar é ato do
    // dono, e ele só desliga o que vê no painel.
    const canais = new Map<string, boolean>(
      Object.entries(this.deps.canais?.() ?? {}),
    )
    const ligado = (nomeDoCanal: string): boolean =>
      canais.get(nomeDoCanal) ?? true
    const [tocadas, enviados] = await Promise.all([
      this.#tocar(frase, ligado),
      this.#enviar(
        [...this.deps.imediatos, ...this.deps.comFoto].filter((canal) =>
          ligado(canal.nome),
        ),
        aviso,
      ),
    ])
    this.deps.aoTocarCampainha?.({
      quem: nome ?? 'alguém',
      motivo,
      camera,
      canais: { ...tocadas, ...enviados },
    })

    if (
      nome === undefined &&
      porta.passagemId !== undefined &&
      ligado('whatsapp') &&
      this.deps.perguntar !== undefined
    ) {
      try {
        await this.deps.perguntar(porta.passagemId, hora)
      } catch (erro) {
        this.deps.aoFalhar?.('pergunta', erro)
      }
    }
    // Só o que veio desta passagem (com a semelhança): o nome do overlay ele
    // já mostra.
    return quem !== undefined && quem.semelhanca !== undefined
      ? { nome: quem.nome, por: quem.por, semelhanca: quem.semelhanca }
      : undefined
  }

  /**
   * Quem está na porta: o que já se sabe **agora** — o reconhecido nesta
   * passagem, se for a mesma pessoa; senão o nome que o overlay dava à trilha.
   *
   * Não espera a foto. Esperava até 4s, e com os 3s que a ponte exigia de
   * pessoa parada a campainha tocava com ela já no portão (2026-10-01).
   * Porteiro que demora não serve: sem nome ainda, é "alguém".
   *
   * "A mesma" é a trilha da foto — ou, com uma pessoa só na passagem, ela.
   */
  #quemChegou(
    porta: ChegadaNaPorta,
  ):
    | (Pick<Reconhecimento, 'nome' | 'por'> & { semelhanca?: number })
    | undefined {
    const mesma =
      this.#quantidade === 1 ||
      (porta.trilha !== undefined && porta.trilha === this.#trilhaDaFoto)
    if (this.#quem !== undefined && mesma) return this.#quem
    return porta.nome === undefined
      ? undefined
      : { nome: porta.nome, por: 'rosto' }
  }

  #daCamera(): string {
    return daCamera(this.deps.camera?.() ?? 'Entrada')
  }

  async #tocar(
    frase: string,
    ligado: (nome: string) => boolean,
  ): Promise<Record<string, string>> {
    const campainhas = (this.deps.campainhas ?? []).filter((campainha) =>
      ligado(campainha.nome),
    )
    const resultados = await Promise.allSettled(
      campainhas.map((campainha) => campainha.tocar(frase)),
    )
    return relatar(
      campainhas.map((campainha) => campainha.nome),
      resultados,
      this.deps.aoFalhar,
    )
  }

  /**
   * O dono respondeu: um nome, ou `null` para deixar como desconhecida.
   *
   * Devolve a frase de confirmação — quem perguntou é quem responde, pelo
   * mesmo canal. O que dá para prometer depende do que a foto mostrou.
   */
  nomear(passagemId: string, nome: string | null): string {
    this.deps.passagens.marcar(passagemId, nome)
    if (nome === null) {
      return 'Certo, senhor. Continuo tratando como pessoa desconhecida.'
    }

    const assinaturas = this.deps.passagens.assinaturasDe(passagemId)
    // Rosto pequeno, de lado ou borrado não entra na biometria nem com o nome
    // do dono: seria uma amostra que bate com qualquer um. A roupa entra.
    const rosto =
      assinaturas !== undefined && rostoServe(assinaturas)
        ? assinaturas.rosto
        : undefined
    const aparencia = assinaturas?.aparencia
    if (rosto === undefined && aparencia === undefined) {
      return `Anotei ${nome} nesta passagem, senhor, mas a foto não serve para reconhecer da próxima vez.`
    }
    this.deps.rostos.lembrar(
      nome,
      {
        rosto,
        aparencia,
        qualidade: assinaturas?.qualidade,
        origem: 'passagem',
        ...this.deps.passagens.miniaturasDe(passagemId),
      },
      this.deps.relogio.agora().getTime(),
    )
    if (rosto !== undefined) {
      return `Anotado, senhor: ${nome}. Quando passar de frente pela câmera, eu digo o nome.`
    }
    return `Anotado, senhor: ${nome}. Nesta foto o rosto não serve — de costas, de lado ou pequeno demais —, então reconheço pela roupa até o fim do dia. Para reconhecer pelo rosto, cadastre ${nome} na tela Biometria.`
  }

  async #enviar(
    canais: readonly CanalDeAviso[],
    aviso: AvisoDaCamera,
  ): Promise<Record<string, string>> {
    const resultados = await Promise.allSettled(
      canais.map((canal) => canal.enviar(aviso)),
    )
    return relatar(
      canais.map((canal) => canal.nome),
      resultados,
      this.deps.aoFalhar,
    )
  }
}

/** `{ canal: 'ok' | erro }`, e cada falha também a `aoFalhar`. */
function relatar(
  nomes: readonly string[],
  resultados: readonly PromiseSettledResult<unknown>[],
  aoFalhar: ((canal: string, erro: unknown) => void) | undefined,
): Record<string, string> {
  const relatorio: Record<string, string> = {}
  resultados.forEach((resultado, indice) => {
    const nome = nomes[indice] ?? '?'
    if (resultado.status === 'fulfilled') {
      relatorio[nome] = 'ok'
      return
    }
    aoFalhar?.(nome, resultado.reason)
    relatorio[nome] =
      resultado.reason instanceof Error
        ? resultado.reason.message
        : String(resultado.reason)
  })
  return relatorio
}

function porcento(valor: number): string {
  return `${String(Math.round(valor * 100))}%`
}

function horaCurta(quando: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: FUSO_DA_CASA,
  }).format(quando)
}
