import { createHash, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import type {
  NovaAmostra,
  RepositorioDeRostos,
} from '../../domain/ports/canal-de-aviso.js'
import {
  semelhanca,
  VALIDADE_DA_APARENCIA_MS,
  type AmostraDeRosto,
  type AparenciaDatada,
  type Genero,
  type OrigemDaAmostra,
  type PessoaConhecida,
} from '../../domain/services/reconhecer-rosto.js'
import type { Guardado } from '../notificacao/aviso-por-push.js'

const CHAVE = 'camera.rostos'

/**
 * Quantos rostos cada pessoa guarda. Cheio, sai primeiro o que o Zelo aprendeu
 * sozinho, depois o de passagem, e por último o do cadastro — o cadastro é o
 * dono olhando para a câmera de propósito, a melhor amostra que existe.
 */
const ROSTOS_POR_PESSOA = 40
const APARENCIAS_POR_PESSOA = 30

/**
 * Acima disto é a mesma foto de novo, não uma amostra nova. Os 14 rostos do
 * Bruno em 2026-10-01 eram 7 — a mesma assinatura guardada várias vezes.
 */
const REPETIDA = 0.97

const ID_VALIDO = /^[a-z0-9]{6,16}-[a-f0-9]{8}$/

const PRIORIDADE: Record<OrigemDaAmostra, number> = {
  aprendida: 0,
  passagem: 1,
  navegador: 2,
  camera: 3,
}

/** O formato de antes da biometria: só os vetores, sem id, origem ou foto. */
interface PessoaDoFormatoAntigo {
  readonly nome: string
  readonly assinaturas?: readonly (readonly number[])[]
  readonly rostos?: readonly AmostraDeRosto[]
  readonly aparencias?: readonly AparenciaDatada[]
  readonly genero?: Genero
}

/**
 * A biometria, no SQLite local (tabela de preferências), e as fotos de cada
 * amostra em `dados/camera/biometria/<id>.jpg`.
 *
 * Nunca sai da máquina: a comparação é feita aqui, e para o celular só vai o
 * nome já decidido. A aparência vencida é apagada ao gravar — roupa de ontem
 * não reconhece ninguém, e guardar o que não serve é só guardar.
 */
export class RostosConhecidos implements RepositorioDeRostos {
  constructor(
    private readonly guardado: Guardado,
    private readonly pastaDeFotos?: string,
  ) {
    if (pastaDeFotos !== undefined) mkdirSync(pastaDeFotos, { recursive: true })
  }

  listar(): PessoaConhecida[] {
    const salvo = this.guardado.ler(CHAVE)
    if (salvo === null) return []
    return (JSON.parse(salvo) as PessoaDoFormatoAntigo[]).map(migrar)
  }

  lembrar(nome: string, amostra: NovaAmostra, em: number): void {
    const todas = this.listar()
    const existente = todas.find(
      (pessoa) => pessoa.nome.toLowerCase() === nome.toLowerCase(),
    )
    const outras = todas.filter((pessoa) => pessoa !== existente)

    let rostos = [...(existente?.rostos ?? [])]
    const rosto = amostra.rosto
    if (
      rosto !== undefined &&
      !rostos.some((outro) => semelhanca(rosto, outro.vetor) >= REPETIDA)
    ) {
      const id = novoId()
      this.#guardarFoto(id, amostra.miniatura)
      rostos.push({
        id,
        vetor: rosto,
        em,
        origem: amostra.origem,
        qualidade: amostra.qualidade ?? null,
      })
      rostos = this.#podar(rostos, ROSTOS_POR_PESSOA)
    }

    let aparencias = (existente?.aparencias ?? []).filter(
      (vista) => em - vista.em <= VALIDADE_DA_APARENCIA_MS,
    )
    const aparencia = amostra.aparencia
    if (
      aparencia !== undefined &&
      !aparencias.some(
        (outra) => semelhanca(aparencia, outra.vetor) >= REPETIDA,
      )
    ) {
      const id = novoId()
      this.#guardarFoto(id, amostra.corpo)
      aparencias = [
        ...aparencias,
        { id, vetor: aparencia, em, origem: amostra.origem },
      ]
    }
    for (const vencida of (existente?.aparencias ?? []).filter(
      (vista) => !aparencias.includes(vista),
    )) {
      this.#apagarFoto(vencida.id)
    }
    aparencias = aparencias.slice(-APARENCIAS_POR_PESSOA)

    this.#gravar([
      ...outras,
      {
        nome: existente?.nome ?? nome,
        rostos,
        aparencias,
        ...(existente?.genero === undefined
          ? {}
          : { genero: existente.genero }),
      },
    ])
  }

  definirGenero(nome: string, genero: Genero | null): void {
    this.#gravar(
      this.listar().map((pessoa) => {
        if (pessoa.nome.toLowerCase() !== nome.toLowerCase()) return pessoa
        const { genero: _antigo, ...resto } = pessoa
        return genero === null ? resto : { ...resto, genero }
      }),
    )
  }

  esquecer(nome: string): void {
    const todas = this.listar()
    for (const pessoa of todas) {
      if (pessoa.nome.toLowerCase() !== nome.toLowerCase()) continue
      for (const amostra of [...pessoa.rostos, ...(pessoa.aparencias ?? [])]) {
        this.#apagarFoto(amostra.id)
      }
    }
    this.#gravar(
      todas.filter(
        (pessoa) => pessoa.nome.toLowerCase() !== nome.toLowerCase(),
      ),
    )
  }

  esquecerAmostra(id: string): void {
    this.#apagarFoto(id)
    this.#gravar(
      this.listar().map((pessoa) => ({
        ...pessoa,
        rostos: pessoa.rostos.filter((rosto) => rosto.id !== id),
        aparencias: (pessoa.aparencias ?? []).filter(
          (vista) => vista.id !== id,
        ),
      })),
    )
  }

  /** A foto de uma amostra — o `src` da tela Biometria. */
  foto(id: string): Buffer | undefined {
    if (this.pastaDeFotos === undefined || !ID_VALIDO.test(id)) return undefined
    const arquivo = join(this.pastaDeFotos, `${id}.jpg`)
    return existsSync(arquivo) ? readFileSync(arquivo) : undefined
  }

  temFoto(id: string | undefined): boolean {
    return id !== undefined && this.foto(id) !== undefined
  }

  /** Cheio: sai a de menor prioridade de origem e, entre iguais, a mais velha. */
  #podar(rostos: AmostraDeRosto[], limite: number): AmostraDeRosto[] {
    const sobra = [...rostos]
    while (sobra.length > limite) {
      const sai = sobra.reduce((pior, atual) =>
        PRIORIDADE[atual.origem] < PRIORIDADE[pior.origem] ||
        (PRIORIDADE[atual.origem] === PRIORIDADE[pior.origem] &&
          atual.em < pior.em)
          ? atual
          : pior,
      )
      sobra.splice(sobra.indexOf(sai), 1)
      this.#apagarFoto(sai.id)
    }
    return sobra
  }

  #guardarFoto(id: string, jpeg: Uint8Array | undefined): void {
    if (this.pastaDeFotos === undefined || jpeg === undefined) return
    writeFileSync(join(this.pastaDeFotos, `${id}.jpg`), jpeg)
  }

  #apagarFoto(id: string | undefined): void {
    if (this.pastaDeFotos === undefined || id === undefined) return
    if (!ID_VALIDO.test(id)) return
    rmSync(join(this.pastaDeFotos, `${id}.jpg`), { force: true })
  }

  #gravar(pessoas: PessoaConhecida[]): void {
    this.guardado.gravar(CHAVE, JSON.stringify(pessoas))
  }
}

function novoId(): string {
  return `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
}

/**
 * Do formato de antes da biometria: cada vetor vira uma amostra de passagem,
 * sem foto e sem qualidade, com id tirado do próprio vetor (estável entre
 * leituras) — e as repetidas saem.
 */
function migrar(pessoa: PessoaDoFormatoAntigo): PessoaConhecida {
  const aparencias = (pessoa.aparencias ?? []).map((vista) =>
    vista.id === undefined ? { ...vista, id: idDoVetor(vista.vetor) } : vista,
  )
  const genero = pessoa.genero === undefined ? {} : { genero: pessoa.genero }
  if (pessoa.rostos !== undefined) {
    return { nome: pessoa.nome, rostos: pessoa.rostos, aparencias, ...genero }
  }
  const rostos: AmostraDeRosto[] = []
  for (const vetor of pessoa.assinaturas ?? []) {
    if (rostos.some((outro) => semelhanca(vetor, outro.vetor) >= REPETIDA)) {
      continue
    }
    rostos.push({
      id: idDoVetor(vetor),
      vetor,
      em: 0,
      origem: 'passagem',
      qualidade: null,
    })
  }
  return { nome: pessoa.nome, rostos, aparencias, ...genero }
}

function idDoVetor(vetor: readonly number[]): string {
  const hash = createHash('sha256').update(vetor.join(',')).digest('hex')
  return `antiga-${hash.slice(0, 8)}`
}
