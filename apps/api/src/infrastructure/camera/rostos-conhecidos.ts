import type { RepositorioDeRostos } from '../../domain/ports/canal-de-aviso.js'
import {
  VALIDADE_DA_APARENCIA_MS,
  type Assinaturas,
  type PessoaConhecida,
} from '../../domain/services/reconhecer-rosto.js'
import type { Guardado } from '../notificacao/aviso-por-push.js'

const CHAVE = 'camera.rostos'

/**
 * Quantas assinaturas de rosto cada pessoa guarda. Cada nomeação soma uma — de
 * dia, de noite, de boné — e as mais velhas saem.
 */
const POR_PESSOA = 20

/**
 * As pessoas nomeadas pelo dono, no SQLite local (tabela de preferências).
 *
 * Nunca sai da máquina: a comparação é feita aqui, e para o celular só vai o
 * nome já decidido. A aparência vencida é apagada ao gravar — roupa de ontem
 * não reconhece ninguém, e guardar o que não serve é só guardar.
 */
export class RostosConhecidos implements RepositorioDeRostos {
  constructor(private readonly guardado: Guardado) {}

  listar(): PessoaConhecida[] {
    const salvo = this.guardado.ler(CHAVE)
    return salvo === null ? [] : (JSON.parse(salvo) as PessoaConhecida[])
  }

  lembrar(nome: string, assinaturas: Assinaturas, em: number): void {
    const todas = this.listar()
    const existente = todas.find(
      (pessoa) => pessoa.nome.toLowerCase() === nome.toLowerCase(),
    )
    const outras = todas.filter((pessoa) => pessoa !== existente)
    const rostos = [
      ...(existente?.assinaturas ?? []),
      ...(assinaturas.rosto === undefined ? [] : [assinaturas.rosto]),
    ].slice(-POR_PESSOA)
    const aparencias = [
      ...(existente?.aparencias ?? []),
      ...(assinaturas.aparencia === undefined
        ? []
        : [{ vetor: assinaturas.aparencia, em }]),
    ].filter((vista) => em - vista.em <= VALIDADE_DA_APARENCIA_MS)

    this.#gravar([
      ...outras,
      { nome: existente?.nome ?? nome, assinaturas: rostos, aparencias },
    ])
  }

  esquecer(nome: string): void {
    this.#gravar(
      this.listar().filter(
        (pessoa) => pessoa.nome.toLowerCase() !== nome.toLowerCase(),
      ),
    )
  }

  #gravar(pessoas: PessoaConhecida[]): void {
    this.guardado.gravar(CHAVE, JSON.stringify(pessoas))
  }
}
