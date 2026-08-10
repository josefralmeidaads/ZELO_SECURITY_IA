import type { DatabaseSync } from 'node:sqlite'

import { FatoPessoal } from '../../domain/entities/fato-pessoal.js'
import { MemoriaPessoal } from '../../domain/entities/memoria-pessoal.js'
import type { RepositorioDeMemoria } from '../../domain/ports/repositorio-de-memoria.js'
import type {
  OrigemDoFato,
  Sensibilidade,
} from '../../domain/value-objects/sensibilidade.js'

interface LinhaDeFato {
  id: string
  texto: string
  origem: string
  sensibilidade: string
  registrado_em: string
}

export class RepositorioDeMemoriaSqlite implements RepositorioDeMemoria {
  constructor(private readonly banco: DatabaseSync) {}

  carregar(): Promise<MemoriaPessoal> {
    const linhas = this.banco
      .prepare('SELECT * FROM fato_pessoal ORDER BY registrado_em DESC')
      .all() as unknown as LinhaDeFato[]

    return Promise.resolve(MemoriaPessoal.com(linhas.map(paraFato)))
  }

  registrar(fato: FatoPessoal): Promise<void> {
    this.banco
      .prepare(
        `INSERT INTO fato_pessoal (id, texto, origem, sensibilidade, registrado_em)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        fato.id,
        fato.texto,
        fato.origem,
        fato.sensibilidade,
        fato.registradoEm.toISOString(),
      )
    return Promise.resolve()
  }

  /**
   * Invariante 3: `DELETE`, nunca `UPDATE ... ativo = 0`.
   *
   * apps/web/CLAUDE.md: "esquecer é remover de verdade, não desativar". Linha
   * marcada como inativa continua no disco, continua num backup e continua
   * recuperável — e a tela prometeu o contrário.
   */
  esquecer(id: string): Promise<boolean> {
    const resultado = this.banco
      .prepare('DELETE FROM fato_pessoal WHERE id = ?')
      .run(id)
    return Promise.resolve(Number(resultado.changes) > 0)
  }
}

function paraFato(linha: LinhaDeFato): FatoPessoal {
  return FatoPessoal.de({
    id: linha.id,
    texto: linha.texto,
    origem: linha.origem as OrigemDoFato,
    sensibilidade: linha.sensibilidade as Sensibilidade,
    registradoEm: new Date(linha.registrado_em),
  })
}
