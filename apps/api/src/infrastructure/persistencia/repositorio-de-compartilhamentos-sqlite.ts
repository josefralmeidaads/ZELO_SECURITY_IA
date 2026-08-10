import type { DatabaseSync } from 'node:sqlite'

import {
  Compartilhamento,
  type Veredito,
} from '../../domain/entities/compartilhamento.js'
import type { RepositorioDeCompartilhamentos } from '../../domain/ports/repositorio-de-compartilhamentos.js'
import type { DestinoLlm } from '../../domain/value-objects/destino-llm.js'

interface LinhaDeCompartilhamento {
  id: string
  interacao_id: string
  destino: string
  veredito: string
  em: string
  hash_do_payload: string
  payload: string | null
  expira_em: string | null
}

interface LinhaDeFato {
  fato_id: string
  texto: string
}

export class RepositorioDeCompartilhamentosSqlite implements RepositorioDeCompartilhamentos {
  constructor(private readonly banco: DatabaseSync) {}

  guardar(compartilhamento: Compartilhamento): Promise<void> {
    this.banco
      .prepare(
        `INSERT INTO compartilhamento
           (id, interacao_id, destino, veredito, em, hash_do_payload, payload, expira_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        compartilhamento.id,
        compartilhamento.interacaoId,
        compartilhamento.destino,
        compartilhamento.veredito,
        compartilhamento.em.toISOString(),
        compartilhamento.hashDoPayload,
        // A entidade já recusou guardar o payload em veredito que não seja
        // `concedida`; aqui só refletimos o que ela decidiu.
        compartilhamento.payload ?? null,
        compartilhamento.expiraEm?.toISOString() ?? null,
      )

    const inserirFato = this.banco.prepare(
      `INSERT OR REPLACE INTO compartilhamento_fato (compartilhamento_id, fato_id, texto)
       VALUES (?, ?, ?)`,
    )
    for (const fato of compartilhamento.fatos) {
      inserirFato.run(compartilhamento.id, fato.id, fato.texto)
    }

    return Promise.resolve()
  }

  listar(limite: number): Promise<readonly Compartilhamento[]> {
    const linhas = this.banco
      .prepare('SELECT * FROM compartilhamento ORDER BY em DESC LIMIT ?')
      .all(limite) as unknown as LinhaDeCompartilhamento[]

    const buscarFatos = this.banco.prepare(
      'SELECT fato_id, texto FROM compartilhamento_fato WHERE compartilhamento_id = ?',
    )

    return Promise.resolve(
      linhas.map((linha) => {
        const fatos = buscarFatos.all(linha.id) as unknown as LinhaDeFato[]
        return Compartilhamento.registrar({
          id: linha.id,
          interacaoId: linha.interacao_id,
          destino: linha.destino as DestinoLlm,
          veredito: linha.veredito as Veredito,
          em: new Date(linha.em),
          fatos: fatos.map((fato) => ({ id: fato.fato_id, texto: fato.texto })),
          hashDoPayload: linha.hash_do_payload,
          ...(linha.payload === null ? {} : { payload: linha.payload }),
        })
      }),
    )
  }

  /**
   * A cascata de D4: apaga o conteúdo dos registros que citam este fato e
   * **preserva o registro**.
   *
   * `UPDATE ... SET payload = NULL`, não `DELETE`: o evento "isto saiu, para
   * lá, autorizado em tal data" continua sendo verdade depois que o usuário
   * esquece o fato, e é ele que responde à auditoria.
   */
  descartarConteudoDoFato(fatoId: string): Promise<number> {
    const resultado = this.banco
      .prepare(
        `UPDATE compartilhamento
            SET payload = NULL, expira_em = NULL
          WHERE payload IS NOT NULL
            AND id IN (SELECT compartilhamento_id
                         FROM compartilhamento_fato
                        WHERE fato_id = ?)`,
      )
      .run(fatoId)

    return Promise.resolve(Number(resultado.changes))
  }

  descartarConteudoVencido(agora: Date): Promise<number> {
    const resultado = this.banco
      .prepare(
        `UPDATE compartilhamento
            SET payload = NULL, expira_em = NULL
          WHERE payload IS NOT NULL AND expira_em IS NOT NULL AND expira_em <= ?`,
      )
      .run(agora.toISOString())

    return Promise.resolve(Number(resultado.changes))
  }
}
