import type {
  AnunciadorDeVoz,
  AvisoDaCamera,
  Campainha,
  CanalDeAviso,
} from '../../domain/ports/canal-de-aviso.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { ContadorDeAvisos } from '../../domain/services/contador-de-avisos.js'
import type {
  ConsultaDePlaca,
  RegistroDePassagensDeVeiculo,
  RepositorioDeVeiculos,
  VeiculoConhecido,
} from '../../domain/ports/veiculos.js'
import {
  duracaoEscrita,
  duracaoFalada,
} from '../../domain/services/duracao-por-extenso.js'
import { FUSO_DA_CASA } from '../../domain/services/hora-por-extenso.js'
import { daCamera } from '../../domain/services/lugar-da-camera.js'
import {
  caracteristicas,
  corDoVeiculo,
  descricaoEscrita,
  fraseDaConsulta,
  fraseDaPlacaDepois,
  fraseDaSaida,
  fraseDoVeiculo,
  marcaEModelo,
  modeloDoVeiculo,
  placaFalada,
  placaValida,
  rotuloDoTipo,
  type DadosDaPlaca,
  type QuemPassou,
  type TipoDeVeiculo,
} from '../../domain/services/veiculo.js'
import {
  REGRAS_PADRAO,
  textoDoAviso,
  type ChaveDeModelo,
  type RegrasDeAviso,
} from '../../domain/value-objects/regras-de-aviso.js'
import type { CanaisLigados } from './avisar-passagem-na-camera.js'

/** A foto do veículo, como a ponte manda (`veiculo_foto`). */
export interface FotoDoVeiculo {
  readonly passagemId: string
  readonly tipo: TipoDeVeiculo
  readonly original?: Uint8Array
  /** A placa ampliada — ou o veículo inteiro, sem placa legível. */
  readonly ampliada?: Uint8Array
  readonly ampliadaEPlaca: boolean
  readonly placa?: string
  readonly placaCerta: boolean
  readonly certezaDaPlaca?: number
  readonly leituras: number
  /** A cor pela imagem — a do documento manda quando a consulta trouxer. */
  readonly cor?: string
}

/** A placa ficou certa depois da foto (`veiculo_placa`). */
export interface PlacaLidaDepois {
  readonly passagemId: string
  readonly placa: string
  readonly ampliada?: Uint8Array
}

/** O que o overlay escreve no veículo identificado (verde). */
export interface RotuloDoVeiculo {
  readonly nome?: string
  readonly placa?: string
  /** Marca e modelo da consulta: "Fiat Palio Elx Flex". */
  readonly modelo?: string
  /** "2008/2008", ou um ano só. */
  readonly ano?: string
  readonly cor?: string
  /** Só com fonte que diga — a gratuita não diz. */
  readonly situacao?: 'regular' | 'irregular'
}

/**
 * A mesma placa na mesma câmera há menos que isto: é o mesmo veículo, não
 * outra passagem — a sessão da câmera reaberta com o carro estacionado, ou o
 * rastreador que perdeu o carro atrás de alguém. Fica calado.
 */
const MESMO_VEICULO_MS = 20_000

/**
 * Quanto a fala espera a consulta da placa. Passou disso, fala sem os dados,
 * e eles vêm numa segunda frase quando chegarem.
 */
const ESPERA_DA_CONSULTA_MS = 4_000

/** A consulta vale por 30 dias: modelo e ano não mudam, a cor quase nunca. */
const VALIDADE_DA_CONSULTA_MS = 30 * 24 * 60 * 60_000

interface EmCena {
  readonly tipo: TipoDeVeiculo
  readonly hora: string
  placa?: string | undefined
  nome?: string | undefined
  /** Mesmo veículo de há pouco: a passagem existe, mas o Zelo não fala dela. */
  calada: boolean
  /**
   * Calada pelas regras do dono (o já identificado que não repete, ou o
   * máximo de avisos): nem a saída é avisada.
   */
  semAviso?: boolean
}

/**
 * Um veículo passou pela câmera — pedido do Jose em 2026-10-02.
 *
 * 1. **Foto** — a ponte tira quando a placa foi lida com certeza e o veículo
 *    está inteiro no quadro, ou no prazo (6 s) com o melhor que houve. Aqui:
 *    consulta a placa, e o Zelo e a Alexa falam ("um carro foi identificado
 *    passando na câmera do quintal, placa …, cor cinza. É um Fiat Palio…");
 *    push e WhatsApp levam a foto e a placa ampliada; o WhatsApp pergunta "você
 *    conhece este veículo?", com os dados da consulta já escritos.
 * 2. **Placa depois** — o carro que só mostrou a placa depois da foto.
 * 3. **Saiu** — "permaneceu por X".
 *
 * Não há push na detecção, ao contrário da pessoa: sem a placa, "carro
 * detectado" seria um aviso a cada vez que a câmera reabre com o carro da casa
 * estacionado. A foto sai em até 6 s — é o "imediatamente" do pedido.
 *
 * **O nome é da placa, e só dela.** Placa lida sem certeza não vira nome, não
 * é consultada e não pergunta nada: "não coloque o nome desse veículo branco
 * em outro veículo branco".
 */
export class AvisarVeiculoNaCamera {
  readonly #emCena = new Map<string, EmCena>()
  /** Quantos avisos cada placa já teve — para o máximo das regras. */
  readonly #contador = new ContadorDeAvisos()

  constructor(
    private readonly deps: {
      readonly imediatos: readonly CanalDeAviso[]
      readonly comFoto: readonly CanalDeAviso[]
      readonly voz: AnunciadorDeVoz
      /** Só o `anunciar` delas: a frase na Alexa, sem campainha. */
      readonly campainhas?: readonly Campainha[]
      readonly camera: () => string
      readonly canais?: () => CanaisLigados
      readonly relogio: Relogio
      readonly veiculos: RepositorioDeVeiculos
      readonly passagens: RegistroDePassagensDeVeiculo
      readonly consulta?: ConsultaDePlaca
      /**
       * Perfil `essencial`: ninguém lê placa, e as frases não falam dela —
       * nem "placa não legível". Ausente: lê, como sempre.
       */
      readonly semPlaca?: boolean
      /**
       * "Você conhece este veículo?" — ou, com `sugestao`, "É o Palio do
       * José?": confirmar soma confiabilidade à placa.
       */
      readonly perguntar?: (
        passagemId: string,
        hora: string,
        pergunta: { readonly veiculo: string; readonly sugestao?: string },
      ) => Promise<void>
      readonly aoFalhar?: (canal: string, erro: unknown) => void
      /**
       * As regras do dono: repetir ou não o veículo já identificado, máximo,
       * atraso e textos. Lidas a cada aviso. Ausente: as de sempre.
       */
      readonly regras?: () => RegrasDeAviso
      /** A espera do atraso. Ausente: o relógio de verdade. */
      readonly esperar?: (ms: number) => Promise<void>
      /**
       * O rótulo mudou depois da foto — a consulta atrasada, o nome dado
       * pelo dono: o overlay é atualizado com ele.
       */
      readonly aoRotular?: (passagemId: string, rotulo: RotuloDoVeiculo) => void
      /**
       * Cada aviso, com a frase e o que cada canal respondeu — vai para um
       * arquivo: "não falou" se responde lendo, não adivinhando.
       */
      readonly aoRegistrar?: (registro: {
        readonly momento: 'foto' | 'placa' | 'consulta' | 'saida'
        readonly passagemId: string
        readonly placa?: string
        readonly calada?: boolean
        readonly frase?: string
        readonly canais?: Readonly<Record<string, string>>
      }) => void
    },
  ) {}

  /** A passagem abriu na ponte (`veiculo`): só lembra a hora. */
  chegou(passagemId: string, tipo: TipoDeVeiculo): void {
    this.#emCena.set(passagemId, {
      tipo,
      hora: horaCurta(this.deps.relogio.agora()),
      calada: false,
    })
  }

  async fotografou(foto: FotoDoVeiculo): Promise<RotuloDoVeiculo> {
    const cena = this.#cena(foto.passagemId, foto.tipo)
    const placa =
      foto.placaCerta && foto.placa !== undefined
        ? placaValida(foto.placa)
        : undefined
    this.deps.passagens.fotografarVeiculo(foto.passagemId, {
      ...(foto.original === undefined ? {} : { original: foto.original }),
      ...(foto.ampliada === undefined ? {} : { ampliada: foto.ampliada }),
      ampliadaEPlaca: foto.ampliadaEPlaca,
      ...(foto.placa === undefined ? {} : { placa: foto.placa }),
      placaCerta: placa !== undefined,
      ...(foto.certezaDaPlaca === undefined
        ? {}
        : { certezaDaPlaca: foto.certezaDaPlaca }),
      leituras: foto.leituras,
      ...(foto.cor === undefined ? {} : { cor: foto.cor }),
      tipo: foto.tipo,
    })

    const { quem, antes, consulta } = await this.#identificar(
      foto.passagemId,
      placa,
      foto.tipo,
      foto.cor,
    )
    cena.placa = quem.placa
    cena.nome = quem.nome
    const deHaPouco =
      antes !== undefined &&
      antes.ultimaCamera === this.deps.camera() &&
      this.deps.relogio.agora().getTime() - antes.ultimaVez < MESMO_VEICULO_MS
    // As regras do dono: o já identificado que não se repete, ou o máximo de
    // avisos do mesmo veículo. O de há pouco não gasta aviso nenhum.
    cena.semAviso =
      !deHaPouco &&
      (this.#jaIdentificadoCala(quem, antes) || !this.#cabeAviso(quem))
    cena.calada = deHaPouco || cena.semAviso
    // A consulta passou da espera: os dados vêm numa segunda frase — ou, com
    // o veículo de há pouco, só no overlay.
    void consulta?.then((dados) => {
      if (dados === undefined) return
      if (cena.calada) {
        this.deps.aoRotular?.(foto.passagemId, rotulo({ ...quem, dados }))
      } else {
        this.#contarConsulta(foto.passagemId, { ...quem, dados })
      }
    })
    if (cena.calada) {
      this.deps.aoRegistrar?.({
        momento: 'foto',
        passagemId: foto.passagemId,
        ...(quem.placa === undefined ? {} : { placa: quem.placa }),
        calada: true,
      })
      return rotulo(quem)
    }

    await this.#comAtraso(async () => {
      const frase = this.#texto(
        'veiculo.fala',
        this.#variaveis(quem, cena.hora, 'falada'),
        fraseDoVeiculo(quem, this.#lePlaca),
      )
      const falados = this.#falar(frase)
      const ligado = this.#ligado()
      const canais = await this.#enviar(
        [...this.deps.imediatos, ...this.deps.comFoto].filter((canal) =>
          ligado(canal.nome),
        ),
        this.#aviso(foto.passagemId, quem, cena.hora, {
          ...(foto.original === undefined ? {} : { original: foto.original }),
          ...(foto.ampliada === undefined ? {} : { ampliada: foto.ampliada }),
          ampliadaEPlaca: foto.ampliadaEPlaca,
        }),
      )
      this.deps.aoRegistrar?.({
        momento: 'foto',
        passagemId: foto.passagemId,
        ...(quem.placa === undefined ? {} : { placa: quem.placa }),
        frase,
        canais: { ...(await falados), ...canais },
      })
      if (quem.placa !== undefined && ligado('whatsapp')) {
        await this.#perguntar(foto.passagemId, cena.hora, quem)
      }
    })
    return rotulo(quem)
  }

  /** A placa apareceu depois da foto: o veículo já tinha sido anunciado sem ela. */
  async placaDepois(lida: PlacaLidaDepois): Promise<RotuloDoVeiculo> {
    const cena = this.#cena(lida.passagemId, 'veiculo')
    const placa = placaValida(lida.placa)
    if (placa === undefined || placa === cena.placa) return rotulo(cena)
    const anterior = this.deps.passagens.lerVeiculo(lida.passagemId)
    this.deps.passagens.anotarVeiculo(lida.passagemId, {
      placa,
      placaCerta: true,
      ...(lida.ampliada === undefined ? {} : { ampliada: lida.ampliada }),
    })
    const { quem, antes, consulta } = await this.#identificar(
      lida.passagemId,
      placa,
      anterior?.tipo ?? cena.tipo,
      anterior?.cor,
    )
    cena.placa = placa
    cena.nome = quem.nome
    // Agora se sabe quem é: se é um já identificado que o dono mandou não
    // repetir, a passagem cala daqui em diante — a saída inclusive.
    if (!cena.calada && this.#jaIdentificadoCala(quem, antes)) {
      cena.semAviso = true
      cena.calada = true
    }
    if (cena.calada) return rotulo(quem)

    const frase = fraseDaPlacaDepois(quem)
    const falados = this.#falar(frase)
    const ligado = this.#ligado()
    const canais = await this.#enviar(
      [...this.deps.imediatos, ...this.deps.comFoto].filter((canal) =>
        ligado(canal.nome),
      ),
      this.#aviso(lida.passagemId, quem, cena.hora, {
        ...(lida.ampliada === undefined ? {} : { ampliada: lida.ampliada }),
        ampliadaEPlaca: lida.ampliada !== undefined,
      }),
    )
    this.deps.aoRegistrar?.({
      momento: 'placa',
      passagemId: lida.passagemId,
      placa,
      frase,
      canais: { ...(await falados), ...canais },
    })
    if (ligado('whatsapp'))
      await this.#perguntar(lida.passagemId, cena.hora, quem)
    void consulta?.then((dados) => {
      if (dados !== undefined) {
        this.#contarConsulta(lida.passagemId, { ...quem, dados })
      }
    })
    return rotulo(quem)
  }

  async saiu(passagemId: string, duracaoS: number): Promise<void> {
    const cena = this.#emCena.get(passagemId)
    this.#emCena.delete(passagemId)
    const tipo = cena?.tipo ?? 'veiculo'
    const camera = this.deps.camera()
    if (cena?.placa !== undefined) {
      this.deps.veiculos.viuPorUltimo(
        cena.placa,
        this.deps.relogio.agora().getTime(),
      )
    }
    const quem = {
      tipo,
      camera,
      ...(cena?.placa === undefined ? {} : { placa: cena.placa }),
      ...(cena?.nome === undefined ? {} : { nome: cena.nome }),
    }
    if (cena?.semAviso === true) {
      this.deps.aoRegistrar?.({
        momento: 'saida',
        passagemId,
        ...(cena.placa === undefined ? {} : { placa: cena.placa }),
        calada: true,
      })
      return
    }
    const artigoENome = `o ${rotuloDoTipo(tipo).toLowerCase()}`.replace(
      /^o moto$/,
      'a moto',
    )
    const chegada = cena === undefined ? '' : ` Chegou às ${cena.hora}.`
    const nome =
      cena?.nome ??
      (cena?.placa === undefined
        ? `O ${rotuloDoTipo(tipo).toLowerCase()}`
        : `${rotuloDoTipo(tipo)} ${cena.placa}`)
    // Espera o mesmo que a chegada esperou: senão sairia antes dela.
    await this.#comAtraso(async () => {
      const variaveis = (placa: (lida: string) => string) => ({
        quem:
          cena?.nome !== undefined && cena.placa !== undefined
            ? `veículo ${cena.nome}`
            : cena?.placa === undefined
              ? artigoENome
              : `${artigoENome} de placa ${placa(cena.placa)}`,
        da_camera: daCamera(camera),
        chegada,
      })
      const frase = this.#texto(
        'veiculo.saida.fala',
        { ...variaveis(placaFalada), duracao: duracaoFalada(duracaoS) },
        fraseDaSaida(quem, duracaoFalada(duracaoS)),
      )
      if (this.#ligado()('zelo')) this.deps.voz.dizer(frase)
      this.deps.aoRegistrar?.({
        momento: 'saida',
        passagemId,
        ...(cena?.placa === undefined ? {} : { placa: cena.placa }),
        frase,
      })
      const ligado = this.#ligado()
      const escritas = {
        ...variaveis((lida) => lida),
        duracao: duracaoEscrita(duracaoS),
      }
      await this.#enviar(
        [...this.deps.imediatos, ...this.deps.comFoto].filter((canal) =>
          ligado(canal.nome),
        ),
        {
          tipo: 'saida',
          titulo: this.#texto(
            'veiculo.saida.titulo',
            escritas,
            `${nome} saiu da câmera ${daCamera(camera)}`,
          ),
          texto: this.#texto(
            'veiculo.saida.texto',
            escritas,
            `Permaneceu ${duracaoEscrita(duracaoS)} na câmera ${daCamera(camera)}.${chegada}`,
          ),
          passagemId,
        },
      )
    })
  }

  /**
   * O dono respondeu — WhatsApp, tela da foto ou "Chamada". O nome vai **para
   * a placa**; sem placa lida com certeza, fica só nesta passagem.
   */
  nomear(passagemId: string, nome: string | null): string {
    const veiculo = this.deps.passagens.lerVeiculo(passagemId)
    this.deps.passagens.marcar(passagemId, nome)
    const placa = veiculo?.placaCerta === true ? veiculo.placa : undefined
    if (nome === null) {
      return 'Certo, senhor. Continuo tratando como veículo desconhecido.'
    }
    if (placa === undefined) {
      return `Anotei ${nome} nesta passagem, senhor, mas a placa não foi lida com certeza. Só reconheço veículo pela placa — a cor e o modelo não bastam —, então não vou chamar outro veículo de ${nome}.`
    }
    const conhecido = this.deps.veiculos.nomear(placa, nome)
    this.deps.passagens.anotarVeiculo(passagemId, { conhecido: nome })
    const cena = this.#emCena.get(passagemId)
    if (cena !== undefined) cena.nome = nome
    this.deps.aoRotular?.(passagemId, {
      ...rotulo({ ...veiculo, placa }),
      nome,
    })
    const vezes = conhecido?.avistamentos ?? 1
    const confirmacoes = conhecido?.confirmacoes ?? 1
    return `Anotado, senhor: placa ${placa} é ${nome}. ${String(vezes)} ${vezes === 1 ? 'passagem' : 'passagens'} e ${String(confirmacoes)} ${confirmacoes === 1 ? 'confirmação' : 'confirmações'} até agora. Da próxima vez que ela passar, digo o nome.`
  }

  /**
   * Quem é, pela placa: o conhecido e a consulta (esperada até
   * `ESPERA_DA_CONSULTA_MS`). Devolve também a consulta que passou da espera.
   */
  async #identificar(
    passagemId: string,
    placa: string | undefined,
    tipo: TipoDeVeiculo,
    corDaImagem: string | undefined,
  ): Promise<{
    quem: QuemPassou
    antes: VeiculoConhecido | undefined
    consulta: Promise<DadosDaPlaca | undefined> | undefined
  }> {
    const camera = this.deps.camera()
    const agora = this.deps.relogio.agora().getTime()
    const antes =
      placa === undefined ? undefined : this.deps.veiculos.ler(placa)
    let dados =
      antes?.dados !== undefined &&
      agora - (antes.consultadoEm ?? 0) < VALIDADE_DA_CONSULTA_MS
        ? antes.dados
        : undefined
    let atrasada: Promise<DadosDaPlaca | undefined> | undefined
    if (placa !== undefined && dados === undefined) {
      const consulta = this.#consultar(placa, passagemId)
      const chegou = await Promise.race([
        consulta.then((lidos) => ({ lidos })),
        esperar(ESPERA_DA_CONSULTA_MS).then(() => undefined),
      ])
      if (chegou === undefined) atrasada = consulta
      else dados = chegou.lidos
    }
    const cor = corDoVeiculo(corDaImagem, dados)
    if (placa !== undefined) {
      this.deps.veiculos.avistar(
        placa,
        { tipo, ...(cor === undefined ? {} : { cor }), camera, passagemId },
        agora,
      )
    }
    this.deps.passagens.anotarVeiculo(passagemId, {
      ...(cor === undefined ? {} : { cor }),
      ...(dados === undefined ? {} : { dados }),
      conhecido: antes?.nome ?? null,
    })
    const quem: QuemPassou = {
      tipo,
      camera,
      ...(placa === undefined ? {} : { placa }),
      ...(cor === undefined ? {} : { cor }),
      ...(dados === undefined ? {} : { dados }),
      ...(antes?.nome === undefined ? {} : { nome: antes.nome }),
      vezesAntes: antes?.avistamentos ?? 0,
    }
    return { quem, antes, consulta: atrasada }
  }

  /** Consulta e guarda — no veículo e na passagem. Falha vira `undefined`. */
  async #consultar(
    placa: string,
    passagemId: string,
  ): Promise<DadosDaPlaca | undefined> {
    const consulta = this.deps.consulta
    if (consulta === undefined) return undefined
    try {
      const dados = await consulta.consultar(placa)
      if (dados !== undefined) {
        this.deps.veiculos.guardarDados(
          placa,
          dados,
          this.deps.relogio.agora().getTime(),
        )
        this.deps.passagens.anotarVeiculo(passagemId, { dados })
      }
      return dados
    } catch (erro) {
      this.deps.aoFalhar?.(`consulta ${consulta.nome}`, erro)
      return undefined
    }
  }

  /** A consulta que chegou depois da fala: uma segunda frase e um push. */
  #contarConsulta(passagemId: string, quem: QuemPassou): void {
    this.deps.aoRotular?.(passagemId, rotulo(quem))
    const frase = fraseDaConsulta(quem)
    if (frase === undefined) return
    this.deps.aoRegistrar?.({
      momento: 'consulta',
      passagemId,
      ...(quem.placa === undefined ? {} : { placa: quem.placa }),
      frase,
    })
    void this.#falar(frase)
    const ligado = this.#ligado()
    void this.#enviar(
      [...this.deps.imediatos, ...this.deps.comFoto].filter((canal) =>
        ligado(canal.nome),
      ),
      {
        tipo: 'veiculo',
        titulo: `Placa ${quem.placa ?? ''}: ${descricaoEscrita(quem)}`,
        texto: textoDaConsulta(quem.dados) ?? '',
        passagemId,
      },
    )
  }

  async #perguntar(
    passagemId: string,
    hora: string,
    quem: QuemPassou,
  ): Promise<void> {
    if (this.deps.perguntar === undefined) return
    try {
      await this.deps.perguntar(passagemId, hora, {
        veiculo: descricaoEscrita(quem),
        ...(quem.nome === undefined ? {} : { sugestao: quem.nome }),
      })
    } catch (erro) {
      this.deps.aoFalhar?.('pergunta', erro)
    }
  }

  #aviso(
    passagemId: string,
    quem: QuemPassou,
    hora: string,
    fotos: {
      readonly original?: Uint8Array
      readonly ampliada?: Uint8Array
      readonly ampliadaEPlaca: boolean
    },
  ): AvisoDaCamera {
    const rotuloDoVeiculo = rotuloDoTipo(quem.tipo)
    const quemE =
      quem.nome !== undefined
        ? `${quem.nome}${quem.placa === undefined ? '' : ` (${quem.placa})`}`
        : `${rotuloDoVeiculo}${quem.placa === undefined ? '' : ` ${quem.placa}`}`
    const jaVisto =
      quem.nome === undefined && (quem.vezesAntes ?? 0) > 0
        ? ` Já passou ${String(quem.vezesAntes)} ${quem.vezesAntes === 1 ? 'vez' : 'vezes'}.`
        : ''
    const consulta = textoDaConsulta(quem.dados)
    const original = fotos.original
    return {
      tipo: 'veiculo',
      titulo: this.#texto(
        'veiculo.titulo',
        this.#variaveis(quem, hora, 'escrita'),
        `🚗 ${quemE} na câmera ${daCamera(quem.camera)}`,
      ),
      // A consulta da placa segue embaixo do texto, reescrito ou não.
      texto: [
        this.#texto(
          'veiculo.texto',
          this.#variaveis(quem, hora, 'escrita'),
          `${descricaoEscrita(quem, this.#lePlaca)} às ${hora}.${jaVisto}`,
        ),
        ...(consulta === undefined ? [] : [consulta]),
      ].join('\n'),
      passagemId,
      ...(original === undefined
        ? {}
        : {
            fotos: {
              passagemId,
              original,
              ...(fotos.ampliada === undefined
                ? {}
                : { rosto: fotos.ampliada }),
              legendaDoRecorte: fotos.ampliadaEPlaca
                ? `Placa ampliada${quem.placa === undefined ? '' : ` — lida: ${quem.placa}`}`
                : this.#lePlaca
                  ? `${rotuloDoVeiculo} ampliado — a placa não estava legível`
                  : `${rotuloDoVeiculo} ampliado`,
            },
          }),
    }
  }

  #regras(): RegrasDeAviso {
    return this.deps.regras?.() ?? REGRAS_PADRAO
  }

  get #lePlaca(): boolean {
    return this.deps.semPlaca !== true
  }

  /** O texto que o dono reescreveu, ou o de sempre. */
  #texto(
    chave: ChaveDeModelo,
    variaveis: Readonly<Record<string, string>>,
    padrao: string,
  ): string {
    return textoDoAviso(this.#regras(), chave, variaveis, padrao)
  }

  /** O que os textos reescritos podem usar. A placa falada sai soletrada. */
  #variaveis(
    quem: QuemPassou,
    hora: string,
    placa: 'falada' | 'escrita',
  ): Record<string, string> {
    const veiculo = rotuloDoTipo(quem.tipo).toLowerCase()
    const modelo =
      quem.dados === undefined ? undefined : modeloDoVeiculo(quem.dados)
    return {
      quem: quem.nome ?? `${quem.tipo === 'moto' ? 'uma' : 'um'} ${veiculo}`,
      veiculo,
      placa:
        quem.placa === undefined
          ? 'não legível'
          : placa === 'falada'
            ? placaFalada(quem.placa)
            : quem.placa,
      cor: quem.cor === undefined ? '' : `, cor ${quem.cor}`,
      modelo: modelo ?? '',
      da_camera: daCamera(quem.camera),
      hora,
      descricao: descricaoEscrita(quem, this.#lePlaca),
    }
  }

  /**
   * O veículo já identificado pela placa numa passagem anterior, e a regra
   * do dono para ele: não repetir nunca, ou só depois de um intervalo.
   */
  #jaIdentificadoCala(
    quem: QuemPassou,
    antes: VeiculoConhecido | undefined,
  ): boolean {
    if (quem.placa === undefined || antes === undefined) return false
    const { repetirIdentificado, intervaloDoIdentificadoMin } =
      this.#regras().veiculo
    if (!repetirIdentificado) return true
    return (
      intervaloDoIdentificadoMin > 0 &&
      this.deps.relogio.agora().getTime() - antes.ultimaVez <
        intervaloDoIdentificadoMin * 60_000
    )
  }

  /** Cabe mais um aviso deste veículo — e, cabendo, já conta. */
  #cabeAviso(quem: QuemPassou): boolean {
    const { maximo, janelaMin } = this.#regras().veiculo
    return this.#contador.gastar(
      quem.placa ?? `sem-placa@${quem.camera.toLowerCase()}`,
      this.deps.relogio.agora().getTime(),
      maximo,
      janelaMin * 60_000,
    )
  }

  /**
   * O aviso na hora (o padrão: quem chamou espera por ele) ou depois do
   * atraso das regras — e aí ninguém espera.
   */
  async #comAtraso(avisar: () => Promise<void>): Promise<void> {
    const segundos = this.#regras().veiculo.atrasoS
    if (segundos <= 0) {
      await avisar()
      return
    }
    const aguardar = this.deps.esperar ?? esperar
    void aguardar(segundos * 1000)
      .then(avisar)
      .catch((erro: unknown) => {
        this.deps.aoFalhar?.('atraso', erro)
      })
  }

  #cena(passagemId: string, tipo: TipoDeVeiculo): EmCena {
    let cena = this.#emCena.get(passagemId)
    if (cena === undefined) {
      cena = {
        tipo,
        hora: horaCurta(this.deps.relogio.agora()),
        calada: false,
      }
      this.#emCena.set(passagemId, cena)
    }
    return cena
  }

  /**
   * A frase no Zelo (PC e navegadores) e na Alexa, cada um se estiver ligado.
   * Devolve o que cada um respondeu — a Alexa recusa calada o que não cabe
   * nela, e o log tem de mostrar isso (2026-10-02: o Echo só apitou).
   */
  async #falar(frase: string): Promise<Record<string, string>> {
    const ligado = this.#ligado()
    const relatorio: Record<string, string> = {}
    if (ligado('zelo')) {
      this.deps.voz.dizer(frase)
      relatorio['zelo'] = 'falou'
    } else {
      relatorio['zelo'] = 'desligado'
    }
    await Promise.all(
      (this.deps.campainhas ?? []).map(async (campainha) => {
        if (campainha.anunciar === undefined) return
        if (!ligado(campainha.nome)) {
          relatorio[campainha.nome] = 'desligado'
          return
        }
        try {
          await campainha.anunciar(frase)
          relatorio[campainha.nome] = 'ok'
        } catch (erro) {
          this.deps.aoFalhar?.(campainha.nome, erro)
          relatorio[campainha.nome] =
            erro instanceof Error ? erro.message : String(erro)
        }
      }),
    )
    return relatorio
  }

  #ligado(): (nomeDoCanal: string) => boolean {
    const canais = new Map<string, boolean>(
      Object.entries(this.deps.canais?.() ?? {}),
    )
    return (nomeDoCanal) => canais.get(nomeDoCanal) ?? true
  }

  async #enviar(
    canais: readonly CanalDeAviso[],
    aviso: AvisoDaCamera,
  ): Promise<Record<string, string>> {
    const resultados = await Promise.allSettled(
      canais.map((canal) => canal.enviar(aviso)),
    )
    const relatorio: Record<string, string> = {}
    resultados.forEach((resultado, indice) => {
      const nome = canais[indice]?.nome ?? '?'
      if (resultado.status === 'rejected') {
        this.deps.aoFalhar?.(nome, resultado.reason)
        relatorio[nome] =
          resultado.reason instanceof Error
            ? resultado.reason.message
            : String(resultado.reason)
      } else {
        relatorio[nome] = 'ok'
      }
    })
    return relatorio
  }
}

/**
 * As linhas da consulta para as mensagens escritas. A fonte gratuita não diz
 * se há roubo, furto ou licenciamento atrasado — e a mensagem diz isso, para
 * ninguém tomar silêncio por "regular".
 */
export function textoDaConsulta(
  dados: DadosDaPlaca | undefined,
): string | undefined {
  if (dados === undefined) return undefined
  const detalhes = caracteristicas(dados)
  const fipe = dados.fipe?.[0]
  return [
    ...(detalhes === undefined ? [] : [detalhes]),
    ...(fipe === undefined ? [] : [`FIPE ${fipe.modelo}: ${fipe.valor}`]),
    `Fonte: ${dados.fonte} (não informa roubo, furto nem licenciamento).`,
  ].join('\n')
}

function rotulo(quem: {
  nome?: string | undefined
  placa?: string | undefined
  cor?: string | undefined
  dados?: DadosDaPlaca | undefined
}): RotuloDoVeiculo {
  const dados = quem.dados
  const modelo = dados === undefined ? undefined : marcaEModelo(dados)
  const ano =
    dados?.ano !== undefined &&
    dados.anoModelo !== undefined &&
    dados.ano !== dados.anoModelo
      ? `${dados.ano}/${dados.anoModelo}`
      : (dados?.anoModelo ?? dados?.ano)
  return {
    ...(quem.nome === undefined ? {} : { nome: quem.nome }),
    ...(quem.placa === undefined ? {} : { placa: quem.placa }),
    ...(modelo === undefined ? {} : { modelo }),
    ...(ano === undefined ? {} : { ano }),
    ...(quem.cor === undefined ? {} : { cor: quem.cor }),
    ...(dados?.situacao === undefined ? {} : { situacao: dados.situacao }),
  }
}

function esperar(ms: number): Promise<void> {
  return new Promise((pronto) => setTimeout(pronto, ms).unref())
}

function horaCurta(quando: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: FUSO_DA_CASA,
  }).format(quando)
}
