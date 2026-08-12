import type { DatabaseSync } from 'node:sqlite'

import type {
  ProgramaEncontrado,
  RepositorioDeAplicativos,
} from '../../domain/ports/localizador-de-programa.js'

interface LinhaDeAplicativo {
  nome: string
  executavel: string
  apelidos: string | null
}

/**
 * Linha gravada antes da coluna existir devolve `null` aqui.
 *
 * Vira lista vazia em vez de derrubar a leitura: quem aprendeu um programa na
 * versão anterior continua com ele funcionando pelo nome instalado, e ganha o
 * apelido na próxima vez que ensinar. JSON quebrado tem o mesmo desfecho — um
 * apelido perdido não vale uma exceção no boot.
 */
function interpretarApelidos(bruto: string | null): readonly string[] {
  if (bruto === null || bruto.trim() === '') return []
  try {
    const lido: unknown = JSON.parse(bruto)
    return Array.isArray(lido)
      ? lido.filter((item): item is string => typeof item === 'string')
      : []
  } catch {
    return []
  }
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
        `SELECT nome, executavel, apelidos
           FROM aplicativo_aprendido ORDER BY nome`,
      )
      .all() as unknown as LinhaDeAplicativo[]

    return Promise.resolve(
      linhas.map((linha) => ({
        nome: linha.nome,
        executavel: linha.executavel,
        apelidos: interpretarApelidos(linha.apelidos),
      })),
    )
  }

  guardar(programa: ProgramaEncontrado): Promise<void> {
    this.banco
      .prepare(
        `INSERT OR REPLACE INTO aplicativo_aprendido
           (nome, executavel, aprendido_em, apelidos)
         VALUES (?, ?, ?, ?)`,
      )
      .run(
        programa.nome,
        programa.executavel,
        new Date().toISOString(),
        JSON.stringify(programa.apelidos ?? []),
      )
    return Promise.resolve()
  }

  esquecer(nome: string): Promise<boolean> {
    const resultado = this.banco
      .prepare('DELETE FROM aplicativo_aprendido WHERE nome = ?')
      .run(nome)
    return Promise.resolve(Number(resultado.changes) > 0)
  }
}
