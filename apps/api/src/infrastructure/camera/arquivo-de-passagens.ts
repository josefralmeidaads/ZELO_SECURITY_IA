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

/** Amostras por passagem: o bastante para um rosto de vários ângulos. */
const AMOSTRAS_POR_PASSAGEM = 30
/** Duas amostras assim parecidas são a mesma — a segunda não acrescenta nada. */
const AMOSTRA_REPETIDA = 0.97
/**
 * Quanto uma passagem sem nome espera o dono na "Chamada" antes de sair. As
 * nomeadas e as reconhecidas seguem o teto de sempre.
 */
const PRAZO_DA_PENDENTE_MS = 7 * 24 * 60 * 60 * 1000
const PENDENTES_NO_MAXIMO = 200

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
}

export type QualFoto = 'original' | 'rosto' | 'rosto-ia'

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
 * 50 últimas; a cópia que dura é a do WhatsApp do dono. `dados/` está fora do
 * Git.
 *
 * **Menos as pendentes:** passagem sem nome e sem rosto reconhecido espera o
 * dono na "Chamada" por até 7 dias (no máximo 200) — o teto de 50 apagava
 * quem ainda não tinha sido nomeado.
 */
export class ArquivoDePassagens implements RegistroDePassagens {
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
    const repetida = (
      vetor: readonly number[] | undefined,
      campo: 'rosto' | 'aparencia',
    ): boolean =>
      vetor === undefined ||
      guardadas.some((outra) => {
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
  amostrasDe(id: string): AmostraDaPassagem[] {
    const passagem = this.ler(id)
    if (passagem === undefined) return []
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

  /**
   * A "Chamada": quem passou e ainda não tem nome — nem dado pelo dono, nem
   * reconhecido pelo rosto. Pela roupa ainda é pendente: é só sugestão. Da
   * mais nova para a mais velha.
   */
  pendentes(): Passagem[] {
    return this.#ids()
      .reverse()
      .map((id) => this.ler(id))
      .filter(
        (passagem): passagem is Passagem =>
          passagem !== undefined && pendente(passagem),
      )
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
      temRecorte: existsSync(join(pasta, 'rosto.jpg')),
      temRostoIA: existsSync(join(pasta, 'rosto-ia.jpg')),
      assinatura: lida.assinatura ?? null,
      aparencia: lida.aparencia ?? null,
      reconhecida: lida.reconhecida ?? null,
    }
  }

  foto(id: string, qual: QualFoto): Buffer | undefined {
    if (!ID_VALIDO.test(id)) return undefined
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

  marcar(id: string, nome: string | null): void {
    const passagem = this.ler(id)
    if (passagem === undefined) return
    this.#gravar({ ...passagem, nome })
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
    const resolvidas: string[] = []
    const pendentesNovas: string[] = []
    for (const id of this.#ids()) {
      const passagem = this.ler(id)
      if (passagem === undefined) continue
      if (!pendente(passagem)) {
        resolvidas.push(id)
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

/** Sem nome do dono e sem rosto reconhecido — espera na "Chamada". */
function pendente(passagem: Passagem): boolean {
  return (
    passagem.nome === undefined &&
    passagem.reconhecida?.por !== 'rosto' &&
    (passagem.temFoto || (passagem.amostras?.length ?? 0) > 0)
  )
}
