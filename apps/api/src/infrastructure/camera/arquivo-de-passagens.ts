import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import type {
  AmostraDaPassagem,
  RegistroDePassagens,
} from '../../domain/ports/canal-de-aviso.js'
import type {
  RegistroDePassagensDeVeiculo,
  VeiculoDaPassagem,
} from '../../domain/ports/veiculos.js'
import type {
  DadosDaPlaca,
  TipoDeVeiculo,
} from '../../domain/services/veiculo.js'
import {
  agruparPessoas,
  type AmostraDaPessoa,
  type CaixaNaFoto,
  type PessoaDaPassagem,
} from '../../domain/services/pessoas-da-passagem.js'
import {
  semelhanca,
  type Assinaturas,
  type Reconhecimento,
} from '../../domain/services/reconhecer-rosto.js'

/** Uma amostra guardada na passagem — o vetor fica no JSON, a foto ao lado. */
interface AmostraGuardada {
  readonly i: number
  readonly trilha?: number
  readonly rosto?: readonly number[]
  readonly aparencia?: readonly number[]
  readonly qualidade?: number
  readonly temMiniatura: boolean
  readonly temCorpo: boolean
}

/**
 * Amostras por pessoa (a trilha): o bastante para um rosto de vários ângulos.
 * Era um teto só para a passagem inteira, e com duas pessoas em cena a
 * primeira enchia as 30 e a segunda ficava sem nenhuma (2026-10-05).
 */
const AMOSTRAS_POR_TRILHA = 12
const AMOSTRAS_POR_PASSAGEM = 60
/** Duas amostras assim parecidas são a mesma — a segunda não acrescenta nada. */
const AMOSTRA_REPETIDA = 0.97
/**
 * Quanto uma passagem sem nome espera o dono na "Chamada" antes de sair. As
 * nomeadas e as reconhecidas seguem o teto de sempre.
 */
const PRAZO_DA_PENDENTE_MS = 7 * 24 * 60 * 60 * 1000
const PENDENTES_NO_MAXIMO = 200
/** Veículos guardados para cada passagem de gente: a rua tem muito mais carro. */
const VEICULOS_POR_PESSOA = 3

/** O veículo de uma passagem (2026-10-02). Passagem sem isto é de gente. */
export interface VeiculoGuardado {
  readonly tipo: TipoDeVeiculo
  /** A placa mais lida — mesmo incerta, para o dono conferir na foto. */
  readonly placa?: string
  /** Lida com certeza: só assim ela nomeia e é consultada. */
  readonly placaCerta: boolean
  readonly certezaDaPlaca?: number
  readonly leituras: number
  readonly cor?: string
  readonly dados?: DadosDaPlaca
  /** O nome que a placa já tinha quando passou; `null`: placa sem nome. */
  readonly conhecido?: string | null
  /** A segunda foto é a placa (ou, sem placa legível, o veículo inteiro). */
  readonly ampliadaEPlaca: boolean
}

export interface Passagem {
  readonly id: string
  readonly em: string
  readonly confianca: number
  readonly quantidade: number
  /** Em qual câmera — "Quintal", "Entrada". Ausente nas passagens antigas. */
  readonly camera?: string
  /** A foto sai depois da detecção, quando a pessoa entra inteira no quadro. */
  readonly temFoto: boolean
  readonly temRecorte: boolean
  readonly assinatura: readonly number[] | null
  readonly aparencia: readonly number[] | null
  /** A qualidade do rosto da foto (`qualidade_do_rosto`), se havia rosto. */
  readonly qualidade?: number | null
  /** O GFPGAN refez o rosto ampliado (`rosto-ia.jpg`) — só para ver. */
  readonly temRostoIA?: boolean
  /** Quem o reconhecimento achou que era, na hora. */
  readonly reconhecida: Reconhecimento | null
  /** O que o dono respondeu: um nome, `null` para desconhecida, ausente se não respondeu. */
  readonly nome?: string | null
  /** A trilha do fotografado — as amostras dela são as desta pessoa. */
  readonly trilha?: number
  /**
   * Todo rosto e roupa revistos durante a passagem, além da foto (2026-10-02:
   * "cada foto registrada não deve sobrescrever a outra"). Nomear ensina todas.
   */
  readonly amostras?: readonly AmostraGuardada[]
  /** Passagem de veículo: o tipo, a placa, a cor e a consulta. */
  readonly veiculo?: VeiculoGuardado
  /** Onde cada pessoa está na foto, pela trilha — o que a tela deixa clicar. */
  readonly caixas?: readonly CaixaNaFoto[]
  /**
   * O que o dono respondeu de **cada pessoa** da passagem, pela chave dela:
   * um nome, ou `null` para "não conheço" (2026-10-05).
   */
  readonly nomes?: Readonly<Record<string, string | null>>
  /** Quem o reconhecimento achou em cada trilha, na hora. */
  readonly reconhecidas?: Readonly<Record<string, Reconhecimento>>
  /** Veículo: todos os veículos da foto, cada um pela passagem dele. */
  readonly veiculosNaFoto?: readonly VeiculoNaFoto[]
}

/** Um veículo da foto de outra passagem de veículo (2026-10-05). */
export interface VeiculoNaFoto {
  readonly passagemId: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly confianca?: number
}

/** `original`, `rosto`, `rosto-ia`, `placa` — ou a foto pequena de uma amostra. */
export type QualFoto = string

/**
 * Os arquivos de foto que uma passagem tem. Nada de caminho vindo de fora: o
 * nome tem de ser um destes.
 */
const FOTO_VALIDA =
  /^(original|rosto|rosto-ia|placa|miniatura|corpo|amostra-\d{1,3}-(rosto|corpo))$/

/** Uma das pessoas da passagem, com o que o dono e o reconhecimento disseram. */
export interface PessoaComNome extends PessoaDaPassagem {
  /** O nome dado pelo dono; `null`: não conhece; ausente: não respondeu. */
  readonly nome?: string | null
  readonly reconhecida?: Reconhecimento
}

/** Ids gerados aqui: tempo em base 36 e acaso. Nada de caminho vindo de fora. */
const ID_VALIDO = /^[a-z0-9]{8,12}-[a-f0-9]{8}$/

/**
 * As últimas passagens pela câmera, em disco, em `dados/camera/<id>/`.
 *
 * Em disco e não em memória, e isso foi o defeito: o push abre a foto pelo id,
 * e a API reinicia a cada arquivo salvo (`tsx watch`) e a cada `pnpm dev` — a
 * foto sumia entre o aviso chegar e o dono tocar nele.
 *
 * **Com teto, de propósito.** São fotos de quem passou pelo portão: guardar
 * para sempre seria montar um arquivo de vigilância que ninguém pediu. Ficam as
 * 50 últimas de gente e as 150 últimas de veículo, cada uma no seu teto; a
 * cópia que dura é a do WhatsApp do dono. `dados/` está fora do Git.
 *
 * **Menos as pendentes:** passagem sem nome e sem rosto reconhecido espera o
 * dono na "Chamada" por até 7 dias (no máximo 200) — o teto de 50 apagava
 * quem ainda não tinha sido nomeado.
 */
export class ArquivoDePassagens
  implements RegistroDePassagens, RegistroDePassagensDeVeiculo
{
  readonly #ouvintes = new Set<(passagem: Passagem) => void>()

  constructor(
    private readonly pasta: string,
    private readonly limite = 50,
  ) {
    mkdirSync(pasta, { recursive: true })
  }

  /** Avisado a cada mudança — a tela da foto atualiza quando a foto chega. */
  aoMudar(ouvinte: (passagem: Passagem) => void): void {
    this.#ouvintes.add(ouvinte)
  }

  /** A detecção: a passagem nasce aqui, ainda sem foto. */
  abrir(dados: {
    confianca: number
    quantidade: number
    camera?: string
  }): Passagem {
    const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
    mkdirSync(join(this.pasta, id), { recursive: true })
    const passagem: Passagem = {
      id,
      em: new Date().toISOString(),
      confianca: dados.confianca,
      quantidade: dados.quantidade,
      ...(dados.camera === undefined ? {} : { camera: dados.camera }),
      temFoto: false,
      temRecorte: false,
      assinatura: null,
      aparencia: null,
      reconhecida: null,
    }
    this.#gravar(passagem)
    this.#podar()
    return passagem
  }

  /** Um veículo chegou: a passagem dele nasce aqui, ainda sem foto. */
  abrirVeiculo(dados: {
    tipo: TipoDeVeiculo
    confianca: number
    camera: string
  }): Passagem {
    const passagem = this.abrir({
      confianca: dados.confianca,
      quantidade: 1,
      camera: dados.camera,
    })
    const comVeiculo: Passagem = {
      ...passagem,
      veiculo: {
        tipo: dados.tipo,
        placaCerta: false,
        leituras: 0,
        ampliadaEPlaca: false,
      },
    }
    this.#gravar(comVeiculo)
    return comVeiculo
  }

  fotografarVeiculo(
    id: string,
    dados: {
      original?: Uint8Array
      ampliada?: Uint8Array
      ampliadaEPlaca: boolean
      placa?: string
      placaCerta: boolean
      certezaDaPlaca?: number
      leituras: number
      cor?: string
      tipo: TipoDeVeiculo
    },
  ): void {
    const passagem = this.ler(id)
    if (passagem === undefined) return
    const pasta = join(this.pasta, id)
    if (dados.original !== undefined) {
      writeFileSync(join(pasta, 'original.jpg'), dados.original)
    }
    if (dados.ampliada !== undefined) {
      writeFileSync(join(pasta, 'placa.jpg'), dados.ampliada)
    }
    const { original: _o, ampliada: _a, ...veiculo } = dados
    this.#gravar({
      ...passagem,
      temFoto: dados.original !== undefined,
      veiculo: { ...passagem.veiculo, ...veiculo },
    })
  }

  anotarVeiculo(
    id: string,
    campos: {
      placa?: string
      placaCerta?: boolean
      cor?: string
      dados?: DadosDaPlaca
      conhecido?: string | null
      ampliada?: Uint8Array
    },
  ): void {
    const passagem = this.ler(id)
    if (passagem?.veiculo === undefined) return
    const { ampliada, ...resto } = campos
    if (ampliada !== undefined) {
      writeFileSync(join(this.pasta, id, 'placa.jpg'), ampliada)
    }
    this.#gravar({
      ...passagem,
      veiculo: {
        ...passagem.veiculo,
        ...resto,
        ...(ampliada === undefined ? {} : { ampliadaEPlaca: true }),
      },
    })
  }

  /** Os veículos que saíram na mesma foto deste. */
  anotarVeiculosNaFoto(id: string, naFoto: readonly VeiculoNaFoto[]): void {
    const passagem = this.ler(id)
    if (passagem?.veiculo === undefined) return
    this.#gravar({ ...passagem, veiculosNaFoto: naFoto })
  }

  lerVeiculo(id: string): VeiculoDaPassagem | undefined {
    const passagem = this.ler(id)
    const veiculo = passagem?.veiculo
    if (passagem === undefined || veiculo === undefined) return undefined
    return {
      tipo: veiculo.tipo,
      placaCerta: veiculo.placaCerta,
      ...(passagem.camera === undefined ? {} : { camera: passagem.camera }),
      ...(veiculo.placa === undefined ? {} : { placa: veiculo.placa }),
      ...(veiculo.cor === undefined ? {} : { cor: veiculo.cor }),
      ...(veiculo.dados === undefined ? {} : { dados: veiculo.dados }),
    }
  }

  /** A foto, quando a pessoa entrou inteira no quadro. */
  fotografar(
    id: string,
    dados: {
      original?: Uint8Array
      recorte?: Uint8Array
      assinaturas: Assinaturas
      miniatura?: Uint8Array
      corpo?: Uint8Array
      trilha?: number
      /** Todos os que estão na foto: é o que deixa escolher cada um. */
      caixas?: readonly CaixaNaFoto[]
    },
  ): Passagem | undefined {
    const passagem = this.ler(id)
    if (passagem === undefined) return undefined
    const pasta = join(this.pasta, id)
    if (dados.original !== undefined) {
      writeFileSync(join(pasta, 'original.jpg'), dados.original)
    }
    if (dados.recorte !== undefined) {
      writeFileSync(join(pasta, 'rosto.jpg'), dados.recorte)
    }
    if (dados.miniatura !== undefined) {
      writeFileSync(join(pasta, 'miniatura.jpg'), dados.miniatura)
    }
    if (dados.corpo !== undefined) {
      writeFileSync(join(pasta, 'corpo.jpg'), dados.corpo)
    }
    const atualizada: Passagem = {
      ...passagem,
      temFoto: dados.original !== undefined,
      temRecorte: dados.recorte !== undefined,
      assinatura: dados.assinaturas.rosto ?? null,
      aparencia: dados.assinaturas.aparencia ?? null,
      qualidade: dados.assinaturas.qualidade ?? null,
      ...(dados.trilha === undefined ? {} : { trilha: dados.trilha }),
      ...(dados.caixas === undefined ? {} : { caixas: dados.caixas }),
    }
    this.#gravar(atualizada)
    return atualizada
  }

  /**
   * Um rosto ou uma roupa vistos de novo no meio da passagem: **somam**, nunca
   * substituem a foto nem as outras. Repetida (quase igual a uma já guardada)
   * não entra, e há teto por passagem.
   */
  guardarAmostra(
    id: string,
    dados: {
      trilha: number
      assinaturas: Assinaturas
      miniatura?: Uint8Array
      corpo?: Uint8Array
    },
  ): void {
    const passagem = this.ler(id)
    if (passagem === undefined) return
    const { rosto, aparencia, qualidade } = dados.assinaturas
    if (rosto === undefined && aparencia === undefined) return
    const guardadas = passagem.amostras ?? []
    if (guardadas.length >= AMOSTRAS_POR_PASSAGEM) return
    // O teto e a repetição são **da pessoa**: a roupa parecida de outro (um
    // uniforme) não é repetição, e quem chegou depois ainda tem vez.
    const daTrilha = guardadas.filter((outra) => outra.trilha === dados.trilha)
    if (daTrilha.length >= AMOSTRAS_POR_TRILHA) return
    const repetida = (
      vetor: readonly number[] | undefined,
      campo: 'rosto' | 'aparencia',
    ): boolean =>
      vetor === undefined ||
      daTrilha.some((outra) => {
        const ja = outra[campo]
        return ja !== undefined && semelhanca(vetor, ja) >= AMOSTRA_REPETIDA
      })
    if (repetida(rosto, 'rosto') && repetida(aparencia, 'aparencia')) return

    const i =
      guardadas.reduce((maior, outra) => Math.max(maior, outra.i), 0) + 1
    const pasta = join(this.pasta, id)
    if (dados.miniatura !== undefined) {
      writeFileSync(
        join(pasta, `amostra-${String(i)}-rosto.jpg`),
        dados.miniatura,
      )
    }
    if (dados.corpo !== undefined) {
      writeFileSync(join(pasta, `amostra-${String(i)}-corpo.jpg`), dados.corpo)
    }
    const nova: AmostraGuardada = {
      i,
      trilha: dados.trilha,
      ...(rosto === undefined ? {} : { rosto }),
      ...(aparencia === undefined ? {} : { aparencia }),
      ...(qualidade === undefined ? {} : { qualidade }),
      temMiniatura: dados.miniatura !== undefined,
      temCorpo: dados.corpo !== undefined,
    }
    this.#gravar({ ...passagem, amostras: [...guardadas, nova] })
  }

  /**
   * O que nomear esta passagem ensina: a foto e cada amostra **da pessoa
   * fotografada** — a trilha da foto. Sem trilha na foto, ou com amostras de
   * uma trilha só, todas: é uma pessoa só.
   */
  amostrasDe(id: string, pessoa?: string): AmostraDaPassagem[] {
    const passagem = this.ler(id)
    if (passagem === undefined) return []
    if (pessoa !== undefined) return this.#amostrasDaPessoa(passagem, pessoa)
    const da = this.miniaturasDe(id)
    const foto: AmostraDaPassagem = {
      assinaturas: {
        ...(passagem.assinatura === null ? {} : { rosto: passagem.assinatura }),
        ...(passagem.aparencia === null
          ? {}
          : { aparencia: passagem.aparencia }),
        ...(passagem.qualidade == null
          ? {}
          : { qualidade: passagem.qualidade }),
      },
      ...da,
    }
    const guardadas = passagem.amostras ?? []
    const trilhas = new Set(guardadas.map((amostra) => amostra.trilha))
    const daPessoa = guardadas.filter(
      (amostra) =>
        passagem.trilha === undefined ||
        trilhas.size <= 1 ||
        amostra.trilha === passagem.trilha,
    )
    const ler = (nome: string): Uint8Array | undefined => {
      const arquivo = join(this.pasta, id, nome)
      return existsSync(arquivo) ? readFileSync(arquivo) : undefined
    }
    return [
      ...(foto.assinaturas.rosto === undefined &&
      foto.assinaturas.aparencia === undefined
        ? []
        : [foto]),
      ...daPessoa.map((amostra): AmostraDaPassagem => {
        const miniatura = amostra.temMiniatura
          ? ler(`amostra-${String(amostra.i)}-rosto.jpg`)
          : undefined
        const corpo = amostra.temCorpo
          ? ler(`amostra-${String(amostra.i)}-corpo.jpg`)
          : undefined
        return {
          assinaturas: {
            ...(amostra.rosto === undefined ? {} : { rosto: amostra.rosto }),
            ...(amostra.aparencia === undefined
              ? {}
              : { aparencia: amostra.aparencia }),
            ...(amostra.qualidade === undefined
              ? {}
              : { qualidade: amostra.qualidade }),
          },
          ...(miniatura === undefined ? {} : { miniatura }),
          ...(corpo === undefined ? {} : { corpo }),
        }
      }),
    ]
  }

  /** As amostras de **uma** das pessoas da passagem, com as fotos pequenas. */
  #amostrasDaPessoa(passagem: Passagem, chave: string): AmostraDaPassagem[] {
    const alvo = this.pessoasDe(passagem.id).find(
      (pessoa) => pessoa.chave === chave,
    )
    if (alvo === undefined) return []
    const ler = (nome: string): Uint8Array | undefined => {
      const arquivo = join(this.pasta, passagem.id, nome)
      return existsSync(arquivo) ? readFileSync(arquivo) : undefined
    }
    return alvo.amostras.map((amostra): AmostraDaPassagem => {
      // A de número 0 é a da própria foto, guardada com outro nome.
      const miniatura = amostra.temMiniatura
        ? ler(
            amostra.i === 0
              ? 'miniatura.jpg'
              : `amostra-${String(amostra.i)}-rosto.jpg`,
          )
        : undefined
      const corpo = amostra.temCorpo
        ? ler(
            amostra.i === 0
              ? 'corpo.jpg'
              : `amostra-${String(amostra.i)}-corpo.jpg`,
          )
        : undefined
      return {
        assinaturas: {
          ...(amostra.rosto === undefined ? {} : { rosto: amostra.rosto }),
          ...(amostra.aparencia === undefined
            ? {}
            : { aparencia: amostra.aparencia }),
          ...(amostra.qualidade === undefined
            ? {}
            : { qualidade: amostra.qualidade }),
        },
        ...(miniatura === undefined ? {} : { miniatura }),
        ...(corpo === undefined ? {} : { corpo }),
      }
    })
  }

  /**
   * As pessoas da passagem, cada uma com o que se sabe dela — o que a tela
   * mostra para o dono escolher e dar nome (2026-10-05).
   */
  pessoasDe(id: string): PessoaComNome[] {
    const passagem = this.ler(id)
    if (passagem === undefined || passagem.veiculo !== undefined) return []
    const pasta = join(this.pasta, id)
    return pessoasDa(passagem, {
      temMiniatura: existsSync(join(pasta, 'miniatura.jpg')),
      temCorpo: existsSync(join(pasta, 'corpo.jpg')),
    })
  }

  /** Quem o reconhecimento achou numa trilha. O rosto não cede à roupa. */
  anotarReconhecimentoDaTrilha(
    id: string,
    trilha: number,
    reconhecida: Reconhecimento,
  ): void {
    const passagem = this.ler(id)
    if (passagem === undefined) return
    const antes = passagem.reconhecidas?.[String(trilha)]
    if (antes?.por === 'rosto' && reconhecida.por !== 'rosto') return
    this.#gravar({
      ...passagem,
      reconhecidas: { ...passagem.reconhecidas, [String(trilha)]: reconhecida },
    })
  }

  /**
   * A "Chamada": quem passou e ainda não tem nome — nem dado pelo dono, nem
   * reconhecido pelo rosto. Pela roupa ainda é pendente: é só sugestão. Da
   * mais nova para a mais velha.
   */
  pendentes(): Passagem[] {
    // Só gente: carro e moto têm a tela "Veículos" (pedido do Jose em
    // 2026-10-02 — "não misture carro com pessoa"). Os veículos sem nome
    // continuam protegidos do teto de 50 por `pendente`.
    return this.#ids()
      .reverse()
      .map((id) => this.ler(id))
      .filter(
        (passagem): passagem is Passagem =>
          passagem !== undefined &&
          passagem.veiculo === undefined &&
          pendente(passagem),
      )
  }

  /**
   * As passagens guardadas de gente ou de veículo, da mais nova para a mais
   * velha — as mesmas que o push e o WhatsApp avisaram, nomeadas ou não. Só
   * as que têm foto: sem ela não há o que mostrar.
   */
  recentes(de: 'pessoa' | 'veiculo', limite = 40): Passagem[] {
    const lidas: Passagem[] = []
    for (const id of this.#ids().reverse()) {
      const passagem = this.ler(id)
      if (passagem === undefined || !passagem.temFoto) continue
      if ((passagem.veiculo !== undefined) !== (de === 'veiculo')) continue
      lidas.push(passagem)
      if (lidas.length >= limite) break
    }
    return lidas
  }

  /** O rosto ampliado refeito pelo GFPGAN — chega ~1s depois da foto. */
  melhorarRosto(id: string, jpeg: Uint8Array): void {
    const passagem = this.ler(id)
    if (passagem === undefined) return
    writeFileSync(join(this.pasta, id, 'rosto-ia.jpg'), jpeg)
    this.#gravar({ ...passagem, temRostoIA: true })
  }

  ler(id: string): Passagem | undefined {
    if (!ID_VALIDO.test(id)) return undefined
    const pasta = join(this.pasta, id)
    const arquivo = join(pasta, 'passagem.json')
    if (!existsSync(arquivo)) return undefined
    const lida = JSON.parse(
      readFileSync(arquivo, 'utf8'),
    ) as Partial<Passagem> &
      Pick<Passagem, 'id' | 'em' | 'confianca' | 'quantidade'>
    // O que está no disco manda: passagens do primeiro formato não tinham
    // `temFoto`, e o arquivo existir é a resposta mais honesta de qualquer jeito.
    return {
      ...lida,
      temFoto: existsSync(join(pasta, 'original.jpg')),
      temRecorte:
        existsSync(join(pasta, 'rosto.jpg')) ||
        existsSync(join(pasta, 'placa.jpg')),
      temRostoIA: existsSync(join(pasta, 'rosto-ia.jpg')),
      assinatura: lida.assinatura ?? null,
      aparencia: lida.aparencia ?? null,
      reconhecida: lida.reconhecida ?? null,
    }
  }

  foto(id: string, qual: QualFoto): Buffer | undefined {
    if (!ID_VALIDO.test(id) || !FOTO_VALIDA.test(qual)) return undefined
    const arquivo = join(this.pasta, id, `${qual}.jpg`)
    return existsSync(arquivo) ? readFileSync(arquivo) : undefined
  }

  /** A mais recente com foto — é o que o "enviar teste" manda. */
  ultimaComFoto(): Passagem | undefined {
    const ids = this.#ids().reverse()
    for (const id of ids) {
      const passagem = this.ler(id)
      if (passagem?.temFoto === true) return passagem
    }
    return undefined
  }

  anotarReconhecimento(
    id: string,
    reconhecida: Reconhecimento | undefined,
  ): void {
    const passagem = this.ler(id)
    if (passagem === undefined) return
    this.#gravar({ ...passagem, reconhecida: reconhecida ?? null })
  }

  assinaturasDe(id: string): Assinaturas | undefined {
    const passagem = this.ler(id)
    if (passagem === undefined) return undefined
    return {
      rosto: passagem.assinatura ?? undefined,
      aparencia: passagem.aparencia ?? undefined,
      qualidade: passagem.qualidade ?? undefined,
    }
  }

  miniaturasDe(id: string): { miniatura?: Uint8Array; corpo?: Uint8Array } {
    if (!ID_VALIDO.test(id)) return {}
    const ler = (nome: string): Uint8Array | undefined => {
      const arquivo = join(this.pasta, id, nome)
      return existsSync(arquivo) ? readFileSync(arquivo) : undefined
    }
    const miniatura = ler('miniatura.jpg')
    const corpo = ler('corpo.jpg')
    return {
      ...(miniatura === undefined ? {} : { miniatura }),
      ...(corpo === undefined ? {} : { corpo }),
    }
  }

  marcar(id: string, nome: string | null, pessoa?: string): void {
    const passagem = this.ler(id)
    if (passagem === undefined) return
    if (pessoa === undefined) {
      this.#gravar({ ...passagem, nome })
      return
    }
    // O nome de uma das pessoas. Sendo a da foto (ou a única), vale também
    // como o nome da passagem — é o que o WhatsApp e as telas antigas leem.
    const pessoas = this.pessoasDe(id)
    const alvo = pessoas.find((item) => item.chave === pessoa)
    this.#gravar({
      ...passagem,
      nomes: { ...passagem.nomes, [pessoa]: nome },
      ...(alvo?.daFoto === true || pessoas.length <= 1 ? { nome } : {}),
    })
  }

  #gravar(passagem: Passagem): void {
    writeFileSync(
      join(this.pasta, passagem.id, 'passagem.json'),
      JSON.stringify(passagem),
    )
    for (const ouvinte of this.#ouvintes) ouvinte(passagem)
  }

  #ids(): string[] {
    // O id começa pelo instante em base 36, então a ordem alfabética é a
    // ordem de chegada.
    return readdirSync(this.pasta)
      .filter((nome) => ID_VALIDO.test(nome))
      .sort()
  }

  #podar(): void {
    const agora = Date.now()
    // Gente e veículo com tetos separados: a câmera da rua faz dezenas de
    // carros por hora, e eles apagavam em minutos as passagens de gente — o
    // painel do PC mostrava menos do que o push e o WhatsApp já tinham
    // avisado (2026-10-05).
    const resolvidas: string[] = []
    const veiculosResolvidos: string[] = []
    const pendentesNovas: string[] = []
    for (const id of this.#ids()) {
      const passagem = this.ler(id)
      if (passagem === undefined) continue
      if (!pendente(passagem)) {
        if (passagem.veiculo === undefined) resolvidas.push(id)
        else veiculosResolvidos.push(id)
      } else if (agora - Date.parse(passagem.em) <= PRAZO_DA_PENDENTE_MS) {
        pendentesNovas.push(id)
      } else {
        this.#apagar(id)
      }
    }
    for (const velho of resolvidas.slice(
      0,
      Math.max(0, resolvidas.length - this.limite),
    )) {
      this.#apagar(velho)
    }
    const limiteDeVeiculos = this.limite * VEICULOS_POR_PESSOA
    for (const velho of veiculosResolvidos.slice(
      0,
      Math.max(0, veiculosResolvidos.length - limiteDeVeiculos),
    )) {
      this.#apagar(velho)
    }
    for (const velho of pendentesNovas.slice(
      0,
      Math.max(0, pendentesNovas.length - PENDENTES_NO_MAXIMO),
    )) {
      this.#apagar(velho)
    }
  }

  #apagar(id: string): void {
    rmSync(join(this.pasta, id), { recursive: true, force: true })
  }
}

/**
 * Sem nome do dono e sem rosto reconhecido — espera na "Chamada". Veículo:
 * com placa lida, foto e nenhum nome para ela.
 */
function pendente(passagem: Passagem): boolean {
  if (passagem.veiculo !== undefined) {
    return (
      passagem.nome === undefined &&
      passagem.veiculo.placaCerta &&
      passagem.veiculo.conhecido == null &&
      passagem.temFoto
    )
  }
  // Várias pessoas: a passagem espera enquanto alguma delas, com rosto ou
  // roupa para ensinar, não tiver nome nem rosto reconhecido.
  const pessoas = pessoasDa(passagem, { temMiniatura: false, temCorpo: false })
  if (pessoas.length >= 2) {
    // Quem está na foto conta mesmo sem amostra: o dono quer dar nome a ele.
    return pessoas.some(
      (pessoa) =>
        pessoa.nome === undefined && pessoa.reconhecida?.por !== 'rosto',
    )
  }
  return (
    passagem.nome === undefined &&
    passagem.reconhecida?.por !== 'rosto' &&
    (passagem.temFoto || (passagem.amostras?.length ?? 0) > 0)
  )
}

/**
 * As pessoas de uma passagem (`agruparPessoas`), cada uma com o nome que o
 * dono deu e com quem o reconhecimento achou que era.
 */
function pessoasDa(
  passagem: Passagem,
  daFoto: { temMiniatura: boolean; temCorpo: boolean },
): PessoaComNome[] {
  const amostraDaFoto: AmostraDaPessoa[] =
    passagem.assinatura === null && passagem.aparencia === null
      ? []
      : [
          {
            i: 0,
            trilha: passagem.trilha,
            rosto: passagem.assinatura ?? undefined,
            aparencia: passagem.aparencia ?? undefined,
            qualidade: passagem.qualidade ?? undefined,
            ...daFoto,
          },
        ]
  return agruparPessoas({
    trilhaDaFoto: passagem.trilha,
    amostras: [...amostraDaFoto, ...(passagem.amostras ?? [])],
    caixas: passagem.caixas ?? [],
  }).map((pessoa): PessoaComNome => {
    const daTrilha = pessoa.trilhas
      .map((trilha) => passagem.reconhecidas?.[String(trilha)])
      .filter((achada) => achada !== undefined)
    // O rosto primeiro; na pessoa da foto vale também o da passagem.
    const peloRosto = daTrilha.find((achada) => achada.por === 'rosto')
    const daPassagem =
      pessoa.daFoto && passagem.reconhecida !== null
        ? passagem.reconhecida
        : undefined
    const reconhecida = peloRosto ?? daPassagem ?? daTrilha[0]
    // A resposta à pessoa; na da foto, vale também a dada à passagem.
    const nome =
      passagem.nomes?.[pessoa.chave] !== undefined
        ? passagem.nomes[pessoa.chave]
        : pessoa.daFoto
          ? passagem.nome
          : undefined
    return {
      ...pessoa,
      ...(nome === undefined ? {} : { nome }),
      ...(reconhecida === undefined ? {} : { reconhecida }),
    }
  })
}
