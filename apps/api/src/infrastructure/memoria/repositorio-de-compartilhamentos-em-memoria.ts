import type { Compartilhamento } from '../../domain/entities/compartilhamento.js'
import type { RepositorioDeCompartilhamentos } from '../../domain/ports/repositorio-de-compartilhamentos.js'

/** Trilha de auditoria sem disco. Mesmo motivo do repositório de memória. */
export class RepositorioDeCompartilhamentosEmMemoria implements RepositorioDeCompartilhamentos {
  private readonly registros: Compartilhamento[] = []

  guardar(compartilhamento: Compartilhamento): Promise<void> {
    this.registros.unshift(compartilhamento)
    return Promise.resolve()
  }

  listar(limite: number): Promise<readonly Compartilhamento[]> {
    return Promise.resolve(this.registros.slice(0, Math.max(0, limite)))
  }

  descartarConteudoDoFato(fatoId: string): Promise<number> {
    let apagados = 0
    for (const registro of this.registros) {
      if (registro.contemFato(fatoId) && registro.payload !== undefined) {
        registro.descartarConteudo()
        apagados += 1
      }
    }
    return Promise.resolve(apagados)
  }

  descartarConteudoVencido(agora: Date): Promise<number> {
    let apagados = 0
    for (const registro of this.registros) {
      if (registro.venceuEm(agora) && registro.payload !== undefined) {
        registro.descartarConteudo()
        apagados += 1
      }
    }
    return Promise.resolve(apagados)
  }
}
