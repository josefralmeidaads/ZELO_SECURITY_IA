import type { RepositorioDeRostos } from '../../domain/ports/canal-de-aviso.js'
import type { PessoaConhecida } from '../../domain/services/reconhecer-rosto.js'
import type { Guardado } from '../notificacao/aviso-por-push.js'

const CHAVE = 'camera.rostos'

/**
 * Quantas assinaturas cada pessoa guarda. Cada nomeação soma uma — de dia, de
 * noite, de boné — e as mais velhas saem: o rosto de hoje importa mais que o
 * de um ano atrás, e a comparação cresce com a lista.
 */
const POR_PESSOA = 20

/**
 * As pessoas nomeadas pelo dono, no SQLite local (tabela de preferências).
 *
 * Nunca sai da máquina: a comparação é feita aqui, e para o celular só vai o
 * nome já decidido.
 */
export class RostosConhecidos implements RepositorioDeRostos {
  constructor(private readonly guardado: Guardado) {}

  listar(): PessoaConhecida[] {
    const salvo = this.guardado.ler(CHAVE)
    return salvo === null ? [] : (JSON.parse(salvo) as PessoaConhecida[])
  }

  lembrar(nome: string, assinatura: readonly number[]): void {
    const todas = this.listar()
    const existente = todas.find(
      (pessoa) => pessoa.nome.toLowerCase() === nome.toLowerCase(),
    )
    const outras = todas.filter((pessoa) => pessoa !== existente)
    const assinaturas = [...(existente?.assinaturas ?? []), assinatura].slice(
      -POR_PESSOA,
    )
    this.#gravar([...outras, { nome: existente?.nome ?? nome, assinaturas }])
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
