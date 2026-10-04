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
  fraseDaInvasao,
  fraseDaPorta,
  fraseDeIdentificado,
  fraseDeIdentificadoDepois,
  fraseDePessoaNaCamera,
  fraseDoNomeDepois,
  identificad,
  naCamera,
  naEntrada,
} from '../../domain/services/lugar-da-camera.js'
import {
  reconhecer,
  rostoServe,
  serveParaAprender,
  type Assinaturas,
  type Genero,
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
  /** O fotografado está, agora, na zona da campainha / da invasão. */
  readonly naPorta?: boolean
  readonly naInvasao?: boolean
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
  /** Quem foi revisto está, agora, na zona da campainha / da invasão. */
  readonly naPorta?: boolean
  readonly naInvasao?: boolean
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
 * Até quando o nome que chega depois da campainha ainda corrige o "alguém"
 * dela. No ERROS.mp4 (2026-10-02) o rosto veio 4 a 8 s depois do toque.
 */
const CORRIGIR_CAMPAINHA_MS = 60_000
/**
 * A campainha que toca **antes** da chegada ainda é desta passagem. Quem sai
 * de casa já dentro da zona toca a campainha antes das 3 detecções que fazem a
 * chegada (MELHORIA_3.mp4, 2026-10-03): a chegada apagava o "alguém" da
 * campainha, e o nome que veio 3 s depois saiu como "identificado na câmera".
 */
const CAMPAINHA_ANTES_DA_CHEGADA_MS = 10_000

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
  #passagemId: string | undefined
  /** A campainha tocou dizendo "alguém" — quando. O nome que vier depois corrige. */
  #campainhaSemNome: number | undefined
  /** O push com o nome desta passagem já saiu. */
  #nomeAvisado = false
  /** O Zelo já disse "pessoa identificada" sem nome nesta passagem. */
  #falouSemNome = false
  /** Esta passagem tocou a campainha / a sirene — a saída diz de onde saiu. */
  #tocouNaPorta = false
  #invadiu = false
  /** O último toque de campainha ou sirene, para a chegada que vem depois. */
  #ultimoToque: number | undefined
  /** Conta as passagens: o mesmo nome não se repete dentro de uma. */
  #passagem = 0
  /** Último anúncio de cada nome: quando, por onde, e em que passagem. */
  readonly #anunciados = new Map<
    string,
    {
      readonly em: number
      readonly por: Reconhecimento['por']
      readonly passagem: number
    }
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
      /** Onde a sirene da invasão toca. Ausente: nos mesmos da campainha. */
      readonly canaisDaInvasao?: () => CanaisLigados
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
        readonly motivo: 'entrou' | 'parada' | 'invasao'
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
    this.#passagemId = deteccao.passagemId
    this.#falouSemNome = false
    // A campainha que tocou há pouco é desta mesma passagem: quem saiu de casa
    // já dentro da zona. O que ela deixou anotado fica.
    const agora = this.deps.relogio.agora().getTime()
    const tocouAgora =
      this.#ultimoToque !== undefined &&
      agora - this.#ultimoToque < CAMPAINHA_ANTES_DA_CHEGADA_MS
    if (!tocouAgora) {
      this.#passagem += 1
      this.#campainhaSemNome = undefined
      this.#nomeAvisado = false
      this.#tocouNaPorta = false
      this.#invadiu = false
    }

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
        passagem: this.#passagem,
      })
    }

    // As frases são as do Jose, ditadas em 2026-09-30. Pela roupa, o ", pela
    // roupa" no fim é o que separa certeza de sugestão: o rosto afirma, a
    // aparência só aponta. A campainha que já tocou com "alguém" é corrigida
    // em vez disso ("era José na porta do quintal").
    const corrigiu =
      reconhecida !== undefined &&
      this.#corrigirCampainha(reconhecida, foto.naPorta === true)
    if (!corrigiu) {
      // A primeira frase da passagem vai também à Alexa (pedido do Jose em
      // 2026-10-02: "a Alexa deve dizer pessoa identificada junto com o
      // Zelo"). As seguintes ficam no Zelo e no push.
      const frase =
        reconhecida === undefined
          ? fraseDePessoaNaCamera(this.#camera())
          : this.#fraseDeIdentificado(reconhecida)
      this.deps.voz.dizer(frase)
      this.#anunciarNaAlexa(frase)
      if (reconhecida === undefined) this.#falouSemNome = true
    }
    if (reconhecida !== undefined) this.#nomeAvisado = true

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
    // Nem quando a correção da campainha já levou o nome ao celular.
    await this.#enviar(
      reconhecida === undefined || corrigiu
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
        : this.#reviuPelaRoupa(
            revista.trilha,
            aparencia,
            revista.naPorta === true,
          )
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
    // O nome dito pela roupa segundos antes não é dito de novo pelo rosto:
    // no ERROS.mp4 o Zelo falou "José, pela roupa" e, 4 s depois, "José" —
    // duas frases para a mesma pessoa (2026-10-02). E o nome já dito pelo
    // rosto nesta passagem não se repete: no MELHORIA_3.mp4 o "identificado"
    // voltou 8 s depois, logo após a campainha dizer o nome (2026-10-03).
    const anterior = this.#anunciados.get(reconhecida.nome)
    const jaDitoPeloRosto =
      anterior?.passagem === this.#passagem && anterior.por === 'rosto'
    if (
      anterior === undefined ||
      (!jaDitoPeloRosto && agora - anterior.em >= REANUNCIAR_MS)
    ) {
      this.#anunciados.set(reconhecida.nome, {
        em: agora,
        por: 'rosto',
        passagem: this.#passagem,
      })
      this.#anunciarNome(reconhecida, revista.naPorta === true)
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
    naPorta: boolean,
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
      (anterior.passagem !== this.#passagem &&
        agora - anterior.em >= REANUNCIAR_PELA_ROUPA_MS)
    ) {
      this.#anunciados.set(reconhecida.nome, {
        em: agora,
        por: 'aparencia',
        passagem: this.#passagem,
      })
      this.#anunciarNome(reconhecida, naPorta)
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

  /**
   * Saiu da vista. Pedido do Jose em 2026-10-03: a frase diz **de onde** —
   * "saiu da entrada" se tocou a campainha, "saiu do quintal" se invadiu, e
   * "saiu da câmera da entrada" se só passou pela câmera.
   */
  async saiu(duracaoS: number): Promise<void> {
    const quem = this.#quem?.nome
    const deOnde = saiuDe(this.#camera(), {
      invadiu: this.#invadiu,
      tocouNaPorta: this.#tocouNaPorta,
    })
    // O Zelo e a Alexa dizem a mesma frase (pedido do Jose em 2026-10-03: a
    // Alexa calava na saída).
    const frase =
      quem === undefined
        ? `Senhor, a pessoa identificada anteriormente permaneceu por ${duracaoFalada(duracaoS)} e saiu ${deOnde}.`
        : `Senhor, pessoa ${quem} permaneceu por ${duracaoFalada(duracaoS)} e saiu ${deOnde}.`
    this.deps.voz.dizer(frase)
    this.#anunciarNaAlexa(frase)

    const chegada =
      this.#chegouAs === undefined ? '' : ` Chegou às ${this.#chegouAs}.`
    this.#chegouAs = undefined
    this.#quem = undefined
    this.#campainhaSemNome = undefined
    this.#tocouNaPorta = false
    this.#invadiu = false
    this.#ultimoToque = undefined
    await this.#enviar([...this.deps.imediatos, ...this.deps.comFoto], {
      tipo: 'saida',
      titulo:
        quem === undefined
          ? `A pessoa saiu ${deOnde}`
          : `${quem} saiu ${deOnde}`,
      texto: `Permaneceu ${duracaoEscrita(duracaoS)} e saiu ${deOnde}.${chegada}`,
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
    const frase = `Senhor, ${fraseDaPorta(nome ?? 'pessoa identificada', camera)}${pelaRoupa}.`
    const ondeEsta = fraseDaPorta(nome ?? 'Pessoa identificada', camera)

    const fotos =
      porta.passagemId === undefined
        ? undefined
        : this.deps.fotosDa?.(porta.passagemId)
    const aviso: AvisoDaCamera = {
      tipo: 'porta',
      titulo: `🔔 ${ondeEsta}`,
      texto:
        nome === undefined
          ? `${ondeEsta} às ${hora}. Toque para ver a foto e dizer se conhece.`
          : `${ondeEsta} às ${hora}.`,
      ...(porta.passagemId === undefined
        ? {}
        : { passagemId: porta.passagemId }),
      ...(fotos === undefined ? {} : { fotos }),
    }

    // Sem nome agora: o rosto que vier depois corrige o "alguém".
    const agora = this.deps.relogio.agora().getTime()
    this.#campainhaSemNome = nome === undefined ? agora : undefined
    this.#tocouNaPorta = true
    this.#ultimoToque = agora
    if (nome !== undefined && quem !== undefined) {
      this.#nomeAvisado = true
      // A campainha disse o nome: é um anúncio dele nesta passagem.
      this.#anunciados.set(nome, {
        em: agora,
        por: quem.por,
        passagem: this.#passagem,
      })
    }
    const ligado = this.#ligado()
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

  /**
   * Pisou na zona de invasão: a sirene no PC, nos navegadores e na Alexa, e
   * push e WhatsApp com a foto. Pedido do Jose em 2026-10-02 — "invasão com
   * pessoa identificada, ou invasão com o nome da pessoa".
   */
  async invadiu(porta: ChegadaNaPorta): Promise<void> {
    const quem = this.#quemChegou(porta)
    this.#invadiu = true
    this.#ultimoToque = this.deps.relogio.agora().getTime()
    const hora = horaCurta(this.deps.relogio.agora())
    const camera = this.deps.camera?.() ?? 'Entrada'
    const frase = fraseDaInvasao(quem?.nome, camera, quem?.por === 'aparencia')
    const fotos =
      porta.passagemId === undefined
        ? undefined
        : this.deps.fotosDa?.(porta.passagemId)
    const aviso: AvisoDaCamera = {
      tipo: 'invasao',
      titulo: `🚨 Invasão ${naCamera(camera)}`,
      texto: `${quem?.nome ?? 'Pessoa não identificada'} às ${hora}.`,
      ...(porta.passagemId === undefined
        ? {}
        : { passagemId: porta.passagemId }),
      ...(fotos === undefined ? {} : { fotos }),
    }
    const ligado = this.#ligado(this.deps.canaisDaInvasao ?? this.deps.canais)
    const sirenes = (this.deps.campainhas ?? []).filter((campainha) =>
      ligado(campainha.nome),
    )
    const [tocadas, enviados] = await Promise.all([
      Promise.allSettled(
        sirenes.map((campainha) =>
          campainha.sirene === undefined
            ? campainha.tocar(frase)
            : campainha.sirene(frase),
        ),
      ).then((resultados) =>
        relatar(
          sirenes.map((campainha) => campainha.nome),
          resultados,
          this.deps.aoFalhar,
        ),
      ),
      this.#enviar(
        [...this.deps.imediatos, ...this.deps.comFoto].filter((canal) =>
          ligado(canal.nome),
        ),
        aviso,
      ),
    ])
    this.deps.aoTocarCampainha?.({
      quem: quem?.nome ?? 'alguém',
      motivo: 'invasao',
      camera,
      canais: { ...tocadas, ...enviados },
    })
    // Como na campainha: sem nome, o "você conhece?" volta ao WhatsApp.
    if (
      quem === undefined &&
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
  }

  /**
   * Um nome novo nesta passagem: corrige a campainha que disse "alguém" ou,
   * sem campainha, diz quem é — e manda o push com o nome, se ainda não
   * saiu. Antes o nome reconhecido depois da foto só saía pela voz: o push e a
   * Alexa ficavam no "pessoa identificada" (2026-10-02).
   */
  #anunciarNome(
    reconhecida: Pick<Reconhecimento, 'nome' | 'por'>,
    naPorta = false,
  ): void {
    if (this.#corrigirCampainha(reconhecida, naPorta)) return
    const genero = this.#generoDe(reconhecida.nome)
    const frase = this.#falouSemNome
      ? fraseDeIdentificadoDepois(reconhecida.nome, this.#camera(), {
          ...(genero === undefined ? {} : { genero }),
          pelaRoupa: reconhecida.por === 'aparencia',
        })
      : this.#fraseDeIdentificado(reconhecida)
    // O que o Zelo diz, a Alexa diz (2026-10-03): antes o nome que chegava
    // depois ficava só nas caixas do PC.
    this.deps.voz.dizer(frase)
    this.#anunciarNaAlexa(frase)
    if (this.#nomeAvisado) return
    this.#nomeAvisado = true
    const hora = horaCurta(this.deps.relogio.agora())
    const ligado = this.#ligado()
    void this.#enviar(
      this.deps.imediatos.filter((canal) => ligado(canal.nome)),
      {
        tipo: 'chegada',
        titulo: `${reconhecida.nome} na câmera ${this.#daCamera()}`,
        texto:
          reconhecida.por === 'rosto'
            ? `${reconhecida.nome} ${identificad(this.#generoDe(reconhecida.nome))} pelo rosto às ${hora}.`
            : `Parece ser ${reconhecida.nome}, pela roupa, às ${hora}.`,
        ...(this.#passagemId === undefined
          ? {}
          : { passagemId: this.#passagemId }),
      },
    )
  }

  /**
   * A campainha tocou com "alguém" há pouco: diz quem é, em todo lugar.
   *
   * Ainda na zona, a frase é a da campainha com o nome — "Senhor, José
   * Francisco está na entrada", pedido do Jose em 2026-10-03 (MELHORIA_3.mp4).
   * Já fora dela, "era José Francisco na entrada".
   */
  #corrigirCampainha(
    reconhecida: Pick<Reconhecimento, 'nome' | 'por'>,
    naPorta: boolean,
  ): boolean {
    const tocou = this.#campainhaSemNome
    const agora = this.deps.relogio.agora().getTime()
    if (tocou === undefined || agora - tocou > CORRIGIR_CAMPAINHA_MS) {
      return false
    }
    this.#campainhaSemNome = undefined
    this.#nomeAvisado = true
    const camera = this.deps.camera?.() ?? 'Entrada'
    const pelaRoupa = reconhecida.por === 'aparencia'
    const frase = naPorta
      ? `Senhor, ${fraseDaPorta(reconhecida.nome, camera)}${pelaRoupa ? ', pela roupa' : ''}.`
      : fraseDoNomeDepois(reconhecida.nome, camera, pelaRoupa)
    this.deps.voz.dizer(frase)
    const ligado = this.#ligado()
    for (const campainha of this.deps.campainhas ?? []) {
      if (campainha.anunciar === undefined || !ligado(campainha.nome)) continue
      campainha.anunciar(frase).catch((erro: unknown) => {
        this.deps.aoFalhar?.(campainha.nome, erro)
      })
    }
    void this.#enviar(
      this.deps.imediatos.filter((canal) => ligado(canal.nome)),
      {
        tipo: 'porta',
        titulo: naPorta
          ? `🔔 ${fraseDaPorta(reconhecida.nome, camera)}`
          : `🔔 Era ${reconhecida.nome} ${naEntrada(camera)}`,
        texto: frase.replace(/^Senhor, /, ''),
        ...(this.#passagemId === undefined
          ? {}
          : { passagemId: this.#passagemId }),
      },
    )
    return true
  }

  /**
   * Canal que não está na lista (um adaptador novo) toca: desligar é ato do
   * dono, e ele só desliga o que vê no painel.
   */
  #ligado(
    lerCanais: (() => CanaisLigados) | undefined = this.deps.canais,
  ): (nomeDoCanal: string) => boolean {
    const canais = new Map<string, boolean>(Object.entries(lerCanais?.() ?? {}))
    return (nomeDoCanal) => canais.get(nomeDoCanal) ?? true
  }

  #camera(): string {
    return this.deps.camera?.() ?? 'Entrada'
  }

  #daCamera(): string {
    return daCamera(this.#camera())
  }

  /** O gênero que o dono deu à pessoa na tela Biometria, se deu. */
  #generoDe(nome: string): Genero | undefined {
    return this.deps.rostos
      .listar()
      .find((pessoa) => pessoa.nome.toLowerCase() === nome.toLowerCase())
      ?.genero
  }

  #fraseDeIdentificado(
    reconhecida: Pick<Reconhecimento, 'nome' | 'por'>,
  ): string {
    const genero = this.#generoDe(reconhecida.nome)
    return fraseDeIdentificado(reconhecida.nome, this.#camera(), {
      ...(genero === undefined ? {} : { genero }),
      pelaRoupa: reconhecida.por === 'aparencia',
    })
  }

  /** Só a frase na Alexa, sem som — as que não são campainha nem sirene. */
  #anunciarNaAlexa(frase: string): void {
    const ligado = this.#ligado()
    for (const campainha of this.deps.campainhas ?? []) {
      if (campainha.anunciar === undefined || !ligado(campainha.nome)) continue
      campainha.anunciar(frase).catch((erro: unknown) => {
        this.deps.aoFalhar?.(campainha.nome, erro)
      })
    }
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

    // Tudo o que a passagem viu da pessoa fotografada — a foto e cada rosto e
    // roupa revistos —, e não só a foto: nada sobrescreve nada, cada amostra
    // soma (pedido do Jose em 2026-10-02). A biometria descarta as repetidas.
    const amostras = this.deps.passagens.amostrasDe?.(passagemId) ?? [
      {
        assinaturas: this.deps.passagens.assinaturasDe(passagemId) ?? {},
        ...this.deps.passagens.miniaturasDe(passagemId),
      },
    ]
    const em = this.deps.relogio.agora().getTime()
    let rostos = 0
    let roupas = 0
    for (const amostra of amostras) {
      const { qualidade, aparencia } = amostra.assinaturas
      // Rosto pequeno, de lado ou borrado não entra na biometria nem com o
      // nome do dono: seria uma amostra que bate com qualquer um. A roupa
      // entra — é a roupa do dia, que reconhece de costas.
      const rosto = rostoServe(amostra.assinaturas)
        ? amostra.assinaturas.rosto
        : undefined
      if (rosto === undefined && aparencia === undefined) continue
      this.deps.rostos.lembrar(
        nome,
        {
          rosto,
          aparencia,
          qualidade,
          origem: 'passagem',
          ...(rosto === undefined ? {} : { miniatura: amostra.miniatura }),
          corpo: amostra.corpo,
        },
        em,
      )
      if (rosto !== undefined) rostos += 1
      if (aparencia !== undefined) roupas += 1
    }
    if (rostos === 0 && roupas === 0) {
      return `Anotei ${nome} nesta passagem, senhor, mas a foto não serve para reconhecer da próxima vez.`
    }
    const somou = `${String(rostos)} ${rostos === 1 ? 'rosto' : 'rostos'} e ${String(roupas)} ${roupas === 1 ? 'roupa' : 'roupas'} desta passagem`
    if (rostos > 0) {
      return `Anotado, senhor: ${nome}. Guardei ${somou}. Quando passar de frente pela câmera, eu digo o nome.`
    }
    return `Anotado, senhor: ${nome}. Guardei ${somou}, mas o rosto não serve — de costas, de lado ou pequeno demais —, então reconheço pela roupa até o fim do dia. Para reconhecer pelo rosto, cadastre ${nome} na tela Biometria.`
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

/**
 * De onde a pessoa saiu: "do quintal" (invadiu), "da entrada" ou "da entrada do
 * quintal" (tocou a campainha), ou "da câmera da entrada" (só passou).
 */
function saiuDe(
  camera: string,
  { invadiu, tocouNaPorta }: { invadiu: boolean; tocouNaPorta: boolean },
): string {
  if (invadiu) return daCamera(camera)
  if (tocouNaPorta) return naEntrada(camera).replace(/^na /, 'da ')
  return `da câmera ${daCamera(camera)}`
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
