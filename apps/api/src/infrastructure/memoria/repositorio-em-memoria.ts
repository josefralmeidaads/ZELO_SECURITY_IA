import type { FatoPessoal } from '../../domain/entities/fato-pessoal.js'
import { MemoriaPessoal } from '../../domain/entities/memoria-pessoal.js'
import type { RepositorioDeMemoria } from '../../domain/ports/repositorio-de-memoria.js'

/**
 * Memória sem disco.
 *
 * Existe para teste: uma suíte que grava `FatoPessoal` num arquivo precisa
 * apagá-lo entre execuções, e teste que depende de faxina vaza estado. O
 * adapter de verdade é o SQLite (D11).
 */
export class RepositorioDeMemoriaEmMemoria implements RepositorioDeMemoria {
  private readonly fatos: FatoPessoal[] = []

  constructor(iniciais: readonly FatoPessoal[] = []) {
    this.fatos.push(...iniciais)
  }

  carregar(): Promise<MemoriaPessoal> {
    return Promise.resolve(MemoriaPessoal.com(this.fatos))
  }

  registrar(fato: FatoPessoal): Promise<void> {
    this.fatos.push(fato)
    return Promise.resolve()
  }

  esquecer(id: string): Promise<boolean> {
    const posicao = this.fatos.findIndex((fato) => fato.id === id)
    if (posicao === -1) return Promise.resolve(false)
    this.fatos.splice(posicao, 1)
    return Promise.resolve(true)
  }
}
