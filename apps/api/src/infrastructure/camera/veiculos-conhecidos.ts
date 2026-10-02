import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import type {
  RepositorioDeVeiculos,
  VeiculoConhecido,
} from '../../domain/ports/veiculos.js'
import type {
  DadosDaPlaca,
  TipoDeVeiculo,
} from '../../domain/services/veiculo.js'

/** Quantas passagens cada placa guarda — as fotos dela, as mais novas. */
const PASSAGENS_POR_PLACA = 20

/**
 * Os veículos que passaram, num JSON em `dados/camera/veiculos.json` (fora do
 * Git). A chave é a placa: é ela, e só ela, que diz quem é quem.
 *
 * Em arquivo, e não no SQLite das preferências: cresce a cada placa nova, e
 * as preferências são lidas inteiras a cada chave.
 */
export class VeiculosConhecidos implements RepositorioDeVeiculos {
  readonly #arquivo: string
  #cache: Map<string, VeiculoConhecido> | undefined
  readonly #ouvintes = new Set<() => void>()

  constructor(arquivo: string) {
    this.#arquivo = arquivo
    mkdirSync(dirname(arquivo), { recursive: true })
  }

  /** A tela de avisos lista os veículos: avisada a cada mudança. */
  aoMudar(ouvinte: () => void): void {
    this.#ouvintes.add(ouvinte)
  }

  ler(placa: string): VeiculoConhecido | undefined {
    return this.#todos().get(placa)
  }

  listar(): VeiculoConhecido[] {
    return [...this.#todos().values()].sort((a, b) => b.ultimaVez - a.ultimaVez)
  }

  avistar(
    placa: string,
    visto: {
      readonly tipo: TipoDeVeiculo
      readonly cor?: string
      readonly camera: string
      readonly passagemId: string
    },
    em: number,
  ): VeiculoConhecido {
    const antes = this.ler(placa)
    const passagens = [
      ...(antes?.passagens ?? []).filter((id) => id !== visto.passagemId),
      visto.passagemId,
    ].slice(-PASSAGENS_POR_PLACA)
    const repetida = antes?.passagens.includes(visto.passagemId) === true
    const novo: VeiculoConhecido = {
      placa,
      ...(antes?.nome === undefined ? {} : { nome: antes.nome }),
      // "Veículo" genérico não apaga um "carro" já visto de perto.
      tipo:
        visto.tipo === 'veiculo' && antes !== undefined
          ? antes.tipo
          : visto.tipo,
      ...(antes?.dados?.cor !== undefined
        ? { cor: antes.dados.cor.toLowerCase() }
        : visto.cor === undefined
          ? antes?.cor === undefined
            ? {}
            : { cor: antes.cor }
          : { cor: visto.cor }),
      ...(antes?.dados === undefined ? {} : { dados: antes.dados }),
      ...(antes?.consultadoEm === undefined
        ? {}
        : { consultadoEm: antes.consultadoEm }),
      avistamentos: (antes?.avistamentos ?? 0) + (repetida ? 0 : 1),
      confirmacoes: antes?.confirmacoes ?? 0,
      primeiraVez: antes?.primeiraVez ?? em,
      ultimaVez: em,
      ultimaCamera: visto.camera,
      passagens,
    }
    this.#gravar(novo)
    return novo
  }

  viuPorUltimo(placa: string, em: number): void {
    const antes = this.ler(placa)
    if (antes !== undefined) this.#gravar({ ...antes, ultimaVez: em })
  }

  guardarDados(placa: string, dados: DadosDaPlaca, em: number): void {
    const antes = this.ler(placa)
    if (antes === undefined) return
    this.#gravar({
      ...antes,
      dados,
      consultadoEm: em,
      ...(dados.cor === undefined ? {} : { cor: dados.cor.toLowerCase() }),
    })
  }

  nomear(placa: string, nome: string | null): VeiculoConhecido | undefined {
    const antes = this.ler(placa)
    if (antes === undefined) return undefined
    const { nome: _antigo, ...resto } = antes
    const novo: VeiculoConhecido =
      nome === null
        ? resto
        : {
            ...resto,
            nome,
            // Renomear não é confirmar: só o mesmo nome dito de novo soma.
            confirmacoes:
              antes.nome === undefined || antes.nome === nome
                ? antes.confirmacoes + 1
                : 1,
          }
    this.#gravar(novo)
    return novo
  }

  esquecer(placa: string): void {
    const todos = this.#todos()
    if (!todos.delete(placa)) return
    this.#salvar(todos)
  }

  #gravar(veiculo: VeiculoConhecido): void {
    const todos = this.#todos()
    todos.set(veiculo.placa, veiculo)
    this.#salvar(todos)
  }

  #salvar(todos: Map<string, VeiculoConhecido>): void {
    writeFileSync(
      this.#arquivo,
      JSON.stringify([...todos.values()], null, 1),
      'utf8',
    )
    for (const ouvinte of this.#ouvintes) ouvinte()
  }

  #todos(): Map<string, VeiculoConhecido> {
    if (this.#cache !== undefined) return this.#cache
    const lidos = existsSync(this.#arquivo)
      ? (JSON.parse(readFileSync(this.#arquivo, 'utf8')) as VeiculoConhecido[])
      : []
    this.#cache = new Map(lidos.map((veiculo) => [veiculo.placa, veiculo]))
    return this.#cache
  }
}
