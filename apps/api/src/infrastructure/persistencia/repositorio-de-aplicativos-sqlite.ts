import type { DatabaseSync } from 'node:sqlite'

import type {
  ProgramaEncontrado,
  RepositorioDeAplicativos,
} from '../../domain/ports/localizador-de-programa.js'

interface LinhaDeAplicativo {
  nome: string
  executavel: string
}

/**
 * Os programas ensinados por voz, em disco (D11, D31).
 *
 * O nome é a chave primária, e não um id gerado: a lista de permissão de D20
 * casa por nome, então dois registros com o mesmo nome seriam ambiguidade sem
 * dono. Aprender de novo **sobrescreve o caminho** — é assim que o usuário
 * corrige um executável errado sem abrir o banco.
 */
export class RepositorioDeAplicativosSqlite implements RepositorioDeAplicativos {
  constructor(private readonly banco: DatabaseSync) {}

  listar(): Promise<readonly ProgramaEncontrado[]> {
    const linhas = this.banco
      .prepare(
        'SELECT nome, executavel FROM aplicativo_aprendido ORDER BY nome',
      )
      .all() as unknown as LinhaDeAplicativo[]

    return Promise.resolve(
      linhas.map((linha) => ({
        nome: linha.nome,
        executavel: linha.executavel,
      })),
    )
  }

  guardar(programa: ProgramaEncontrado): Promise<void> {
    this.banco
      .prepare(
        `INSERT OR REPLACE INTO aplicativo_aprendido
           (nome, executavel, aprendido_em)
         VALUES (?, ?, ?)`,
      )
      .run(programa.nome, programa.executavel, new Date().toISOString())
    return Promise.resolve()
  }

  esquecer(nome: string): Promise<boolean> {
    const resultado = this.banco
      .prepare('DELETE FROM aplicativo_aprendido WHERE nome = ?')
      .run(nome)
    return Promise.resolve(Number(resultado.changes) > 0)
  }
}
