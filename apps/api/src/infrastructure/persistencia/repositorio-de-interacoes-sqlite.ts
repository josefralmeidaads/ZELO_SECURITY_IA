import type { DatabaseSync } from 'node:sqlite'

import type { Interacao as InteracaoDTO } from '@iron/contracts'

import type { Interacao } from '../../domain/entities/interacao.js'
import type { RepositorioDeInteracoes } from '../../domain/ports/repositorio-de-interacoes.js'
import type { ConsultaDeInteracoes } from '../painel/consulta-de-interacoes.js'
import { paraDTO } from '../painel/mapeador.js'

/**
 * Histórico em disco — D11, e o fim do "some ao reiniciar" da fase 5.
 *
 * Guarda o **DTO serializado**, não colunas por campo. É a escolha certa aqui
 * porque a `Interacao` é lida apenas para exibição: o painel a mostra e ninguém
 * consulta por intenção ou por comando. Normalizar isso em cinco tabelas
 * pagaria complexidade por uma consulta que não existe — e quando existir, o
 * JSON continua sendo a fonte para preencher as colunas novas.
 *
 * Implementa as duas pontas: a port de escrita do domínio e a consulta de
 * leitura da infraestrutura.
 */
export class RepositorioDeInteracoesSqlite
  implements RepositorioDeInteracoes, ConsultaDeInteracoes
{
  constructor(
    private readonly banco: DatabaseSync,
    /** D4: retenção do histórico de `Interacao`. */
    private readonly retencaoDias = 90,
  ) {}

  guardar(interacao: Interacao): void {
    const dto = paraDTO(interacao)
    this.banco
      .prepare(
        `INSERT OR REPLACE INTO interacao (id, sessao_id, iniciada_em, dados)
         VALUES (?, ?, ?, ?)`,
      )
      .run(dto.id, dto.sessaoId, dto.iniciadaEm, JSON.stringify(dto))
  }

  listar(limite: number): readonly InteracaoDTO[] {
    const linhas = this.banco
      .prepare('SELECT dados FROM interacao ORDER BY iniciada_em DESC LIMIT ?')
      .all(limite) as unknown as { dados: string }[]

    return linhas.map((linha) => JSON.parse(linha.dados) as InteracaoDTO)
  }

  contar(): number {
    const linha = this.banco
      .prepare('SELECT COUNT(*) AS total FROM interacao')
      .get() as unknown as { total: number }
    return linha.total
  }

  /** D4: retenção de 90 dias, configurável. Devolve quantas saíram. */
  descartarVencidas(agora: Date): number {
    const limite = new Date(
      agora.getTime() - this.retencaoDias * 24 * 60 * 60 * 1000,
    )
    const resultado = this.banco
      .prepare('DELETE FROM interacao WHERE iniciada_em < ?')
      .run(limite.toISOString())
    return Number(resultado.changes)
  }
}
