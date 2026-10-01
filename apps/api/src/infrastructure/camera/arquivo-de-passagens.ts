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

import type { RegistroDePassagens } from '../../domain/ports/canal-de-aviso.js'
import type {
  Assinaturas,
  Reconhecimento,
} from '../../domain/services/reconhecer-rosto.js'

export interface Passagem {
  readonly id: string
  readonly em: string
  readonly confianca: number
  readonly quantidade: number
  /** A foto sai depois da detecção, quando a pessoa entra inteira no quadro. */
  readonly temFoto: boolean
  readonly temRecorte: boolean
  readonly assinatura: readonly number[] | null
  readonly aparencia: readonly number[] | null
  /** A qualidade do rosto da foto (`qualidade_do_rosto`), se havia rosto. */
  readonly qualidade?: number | null
  /** O CodeFormer refez o rosto ampliado (`rosto-ia.jpg`) — só para ver. */
  readonly temRostoIA?: boolean
  /** Quem o reconhecimento achou que era, na hora. */
  readonly reconhecida: Reconhecimento | null
  /** O que o dono respondeu: um nome, `null` para desconhecida, ausente se não respondeu. */
  readonly nome?: string | null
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
  abrir(dados: { confianca: number; quantidade: number }): Passagem {
    const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
    mkdirSync(join(this.pasta, id), { recursive: true })
    const passagem: Passagem = {
      id,
      em: new Date().toISOString(),
      confianca: dados.confianca,
      quantidade: dados.quantidade,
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
    }
    this.#gravar(atualizada)
    return atualizada
  }

  /** O rosto ampliado refeito pelo CodeFormer — chega ~2s depois da foto. */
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
    const ids = this.#ids()
    for (const velho of ids.slice(0, Math.max(0, ids.length - this.limite))) {
      rmSync(join(this.pasta, velho), { recursive: true, force: true })
    }
  }
}
