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

export interface Passagem {
  readonly id: string
  readonly em: string
  readonly confianca: number
  readonly quantidade: number
  readonly temRosto: boolean
  readonly assinatura: readonly number[] | null
  /** Quem o reconhecimento achou que era, na hora. */
  readonly reconhecida: { nome: string; semelhanca: number } | null
  /** O que o dono respondeu: um nome, `null` para anônima, ausente se não respondeu. */
  readonly nome?: string | null
}

export type QualFoto = 'original' | 'rosto'

/** Ids gerados aqui: tempo em base 36 e acaso. Nada de caminho vindo de fora. */
const ID_VALIDO = /^[a-z0-9]{8,12}-[a-f0-9]{8}$/

/**
 * As últimas passagens pela câmera, em disco, em `dados/camera/<id>/`.
 *
 * Em disco e não em memória, e isso foi o defeito: o push abre a foto pelo id,
 * e a API reinicia a cada arquivo salvo (`tsx watch`) e a cada `pnpm dev` — a
 * foto sumia entre o aviso chegar e o dono tocar nele. Era metade do "às vezes
 * funciona".
 *
 * **Com teto, de propósito.** São fotos de quem passou pelo portão: guardar
 * para sempre seria montar um arquivo de vigilância que ninguém pediu. Ficam as
 * 50 últimas; a cópia que dura é a do WhatsApp do dono. `dados/` está fora do
 * Git.
 */
export class ArquivoDePassagens implements RegistroDePassagens {
  constructor(
    private readonly pasta: string,
    private readonly limite = 50,
  ) {
    mkdirSync(pasta, { recursive: true })
  }

  guardar(dados: {
    confianca: number
    quantidade: number
    original?: Uint8Array
    rosto?: Uint8Array
    assinatura?: readonly number[]
    reconhecida?: { nome: string; semelhanca: number }
  }): Passagem {
    const id = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
    const pasta = join(this.pasta, id)
    mkdirSync(pasta, { recursive: true })
    if (dados.original !== undefined) {
      writeFileSync(join(pasta, 'original.jpg'), dados.original)
    }
    if (dados.rosto !== undefined) {
      writeFileSync(join(pasta, 'rosto.jpg'), dados.rosto)
    }
    const passagem: Passagem = {
      id,
      em: new Date().toISOString(),
      confianca: dados.confianca,
      quantidade: dados.quantidade,
      temRosto: dados.rosto !== undefined,
      assinatura: dados.assinatura ?? null,
      reconhecida: dados.reconhecida ?? null,
    }
    this.#gravar(passagem)
    this.#podar()
    return passagem
  }

  ler(id: string): Passagem | undefined {
    if (!ID_VALIDO.test(id)) return undefined
    const arquivo = join(this.pasta, id, 'passagem.json')
    if (!existsSync(arquivo)) return undefined
    return JSON.parse(readFileSync(arquivo, 'utf8')) as Passagem
  }

  foto(id: string, qual: QualFoto): Buffer | undefined {
    if (!ID_VALIDO.test(id)) return undefined
    const arquivo = join(this.pasta, id, `${qual}.jpg`)
    return existsSync(arquivo) ? readFileSync(arquivo) : undefined
  }

  /** A mais recente — é o que o "enviar teste" manda, para testar com foto de verdade. */
  ultima(): Passagem | undefined {
    const ids = this.#ids()
    const id = ids[ids.length - 1]
    return id === undefined ? undefined : this.ler(id)
  }

  anotarReconhecimento(
    id: string,
    reconhecida: { nome: string; semelhanca: number } | undefined,
  ): void {
    const passagem = this.ler(id)
    if (passagem === undefined) return
    this.#gravar({ ...passagem, reconhecida: reconhecida ?? null })
  }

  assinaturaDe(id: string): readonly number[] | undefined {
    return this.ler(id)?.assinatura ?? undefined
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
