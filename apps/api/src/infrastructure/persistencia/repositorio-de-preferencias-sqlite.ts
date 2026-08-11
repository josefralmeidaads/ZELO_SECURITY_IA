import type { DatabaseSync } from 'node:sqlite'

/**
 * Escolhas do painel que precisam sobreviver ao reboot (D11).
 *
 * Chave-valor e não uma tabela por assunto: a primeira preferência é o
 * dispositivo de áudio, e criar esquema por preferência renderia uma tabela
 * de duas colunas por vez que alguém quiser lembrar de algo.
 *
 * **Ausente e vazio são estados diferentes.** Sem a chave, o painel nunca
 * escolheu e vale o `.env`; com a chave vazia, alguém escolheu "siga o padrão
 * do Windows". Colapsar os dois faria a escolha explícita ser esquecida a
 * cada boot.
 */
export class RepositorioDePreferenciasSqlite {
  constructor(private readonly banco: DatabaseSync) {}

  ler(chave: string): string | null {
    const linha = this.banco
      .prepare('SELECT valor FROM preferencia WHERE chave = ?')
      .get(chave) as { valor: string } | undefined

    return linha === undefined ? null : linha.valor
  }

  gravar(chave: string, valor: string): void {
    this.banco
      .prepare(
        `INSERT INTO preferencia (chave, valor) VALUES (?, ?)
         ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor`,
      )
      .run(chave, valor)
  }
}
