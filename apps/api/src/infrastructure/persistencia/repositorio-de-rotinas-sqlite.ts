import type { DatabaseSync } from 'node:sqlite'

import {
  Rotina,
  type AcaoDaRotina,
  type CapacidadeDaRotina,
} from '../../domain/entities/rotina.js'
import type { RepositorioDeRotinas } from '../../domain/ports/repositorio-de-rotinas.js'

interface LinhaDeRotina {
  id: string
  nome: string
  frases: string
  acoes: string
  resposta: string | null
  /** Anulável na leitura: a coluna nasceu depois das rotinas que já existem. */
  capacidades: string | null
}

/**
 * As rotinas em disco (D11).
 *
 * `frases` e `acoes` vão como JSON numa coluna, pelo mesmo motivo do
 * histórico de `Interacao`: ninguém consulta por frase no banco — o
 * casamento acontece no `ResolvedorDeIntencao`, em memória, contra a lista
 * inteira. Normalizar em três tabelas pagaria complexidade por uma consulta
 * que não existe.
 */
export class RepositorioDeRotinasSqlite implements RepositorioDeRotinas {
  constructor(private readonly banco: DatabaseSync) {}

  listar(): Promise<readonly Rotina[]> {
    const linhas = this.banco
      .prepare('SELECT * FROM rotina ORDER BY nome')
      .all() as unknown as LinhaDeRotina[]

    return Promise.resolve(
      linhas.map((linha) =>
        Rotina.de({
          id: linha.id,
          nome: linha.nome,
          frases: JSON.parse(linha.frases) as string[],
          acoes: JSON.parse(linha.acoes) as AcaoDaRotina[],
          capacidades: JSON.parse(
            linha.capacidades ?? '[]',
          ) as CapacidadeDaRotina[],
          ...(linha.resposta === null ? {} : { resposta: linha.resposta }),
        }),
      ),
    )
  }

  guardar(rotina: Rotina): Promise<void> {
    this.banco
      .prepare(
        `INSERT OR REPLACE INTO rotina
           (id, nome, frases, acoes, resposta, capacidades)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        rotina.id,
        rotina.nome,
        JSON.stringify(rotina.frases),
        JSON.stringify(rotina.acoes),
        rotina.resposta ?? null,
        JSON.stringify(rotina.capacidades),
      )
    return Promise.resolve()
  }

  esquecer(id: string): Promise<boolean> {
    const resultado = this.banco
      .prepare('DELETE FROM rotina WHERE id = ?')
      .run(id)
    return Promise.resolve(Number(resultado.changes) > 0)
  }

  /**
   * Rotinas de partida, uma vez na vida do banco.
   *
   * Marca em vez de "tabela vazia": apagar todas as rotinas pelo painel
   * deixaria a tabela vazia, e a semente voltaria no boot seguinte —
   * exatamente o oposto do que "esquecer é remover de verdade" promete. A
   * primeira versão disto tinha esse defeito e ele apareceu no teste.
   */
  semear(iniciais: readonly Rotina[], agora: Date): number {
    const jaFoi = this.banco
      .prepare("SELECT 1 FROM marca WHERE nome = 'rotinas_semeadas'")
      .get()
    if (jaFoi !== undefined) return 0

    for (const rotina of iniciais) void this.guardar(rotina)
    this.banco
      .prepare('INSERT INTO marca (nome, criada_em) VALUES (?, ?)')
      .run('rotinas_semeadas', agora.toISOString())

    return iniciais.length
  }
}
