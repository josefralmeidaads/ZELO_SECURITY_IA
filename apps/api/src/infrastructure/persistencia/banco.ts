import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/**
 * D11: **SQLite com WAL.** "Um usuário, uma máquina, escrita sem concorrência
 * real, leitura por período. SQLite atende com folga e remove um serviço do
 * boot — o que importa num sistema cujo requisito principal é latência e que
 * precisa subir junto com a máquina."
 *
 * Driver: `node:sqlite`, embutido no Node 22. É marcado como experimental, e
 * essa é a escolha consciente — a alternativa (`better-sqlite3`) é um módulo
 * nativo que precisa de toolchain de compilação no Windows. Se a API do
 * `node:sqlite` mudar, o estrago fica neste arquivo: quem fala com o banco são
 * os adapters, e quem os conhece é só a composition root.
 *
 * O arquivo `.db` está no `.gitignore` desde o commit 1 — ele contém
 * `FatoPessoal` e o histórico de `Interacao`.
 */
export function abrirBanco(caminho: string): DatabaseSync {
  if (caminho !== ':memory:') {
    mkdirSync(dirname(caminho), { recursive: true })
  }

  const banco = new DatabaseSync(caminho)

  // WAL: leitura não bloqueia escrita. Importa porque o painel lê o histórico
  // enquanto uma interação está sendo gravada.
  banco.exec('PRAGMA journal_mode = WAL')
  banco.exec('PRAGMA foreign_keys = ON')
  // NORMAL em vez de FULL: um fsync por transação custa milissegundos que o
  // orçamento de D6 não tem sobrando, e o pior caso de uma queda de energia
  // aqui é perder a última interação — não corromper o banco.
  banco.exec('PRAGMA synchronous = NORMAL')

  // Espera pelo cadeado em vez de falhar na hora.
  //
  // Sem isto, o `tsx watch` derruba a API: ao salvar um arquivo ele sobe o
  // processo novo antes de o antigo soltar o banco, os dois disputam o
  // cadeado de escrita da migração e o novo morre com "database is locked".
  // Aconteceu de verdade aqui. Cinco segundos cobrem a janela de troca com
  // folga, e o mesmo pragma protege a rotina de retenção que roda no boot
  // enquanto o painel já está lendo.
  banco.exec('PRAGMA busy_timeout = 5000')

  migrar(banco)
  return banco
}

/**
 * Esquema.
 *
 * `IF NOT EXISTS` em vez de um sistema de migração: o projeto tem um usuário e
 * uma máquina, e um framework de migração aqui seria cerimônia sem consumidor.
 * Quando a primeira mudança destrutiva de esquema aparecer, ela justifica a
 * ferramenta — não antes.
 */
function migrar(banco: DatabaseSync): void {
  banco.exec(`
    CREATE TABLE IF NOT EXISTS fato_pessoal (
      id            TEXT PRIMARY KEY,
      texto         TEXT NOT NULL,
      origem        TEXT NOT NULL,
      sensibilidade TEXT NOT NULL,
      registrado_em TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS interacao (
      id          TEXT PRIMARY KEY,
      sessao_id   TEXT NOT NULL,
      iniciada_em TEXT NOT NULL,
      dados       TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_interacao_em
      ON interacao (iniciada_em DESC);

    -- Marcas de coisas que acontecem uma vez na vida do banco, como semear
    -- as rotinas de partida. Sem isto, apagar todas as rotinas as faria
    -- ressuscitar no boot seguinte -- o oposto do que "esquecer" promete.
    CREATE TABLE IF NOT EXISTS marca (
      nome      TEXT PRIMARY KEY,
      criada_em TEXT NOT NULL
    );

    -- Frases que o usuário ensinou. A resposta é anulável: rotina que só
    -- acende a luz não diz nada de especial, e a frase padrão do comando
    -- serve. (Sem crase no comentário: isto vive num template literal.)
    -- capacidades e o que a rotina faz fora da casa (D31, passo 5): abrir
    -- programa, buscar na web. Coluna separada de acoes porque as duas sao
    -- executadas por caminhos diferentes, e porque mudar o formato de acoes
    -- calaria as rotinas que ja estao em disco.
    CREATE TABLE IF NOT EXISTS rotina (
      id           TEXT PRIMARY KEY,
      nome         TEXT NOT NULL,
      frases       TEXT NOT NULL,
      acoes        TEXT NOT NULL,
      resposta     TEXT,
      capacidades  TEXT NOT NULL DEFAULT '[]'
    );

    -- D31: os programas que o usuário ensinou o agente a abrir, falando. O
    -- nome e a chave da lista de permissão de D20 -- por isso ele e a chave
    -- primaria, e aprender de novo sobrescreve o caminho. E assim que se
    -- corrige um executavel errado sem mexer no banco a mao.
    CREATE TABLE IF NOT EXISTS aplicativo_aprendido (
      nome         TEXT PRIMARY KEY,
      executavel   TEXT NOT NULL,
      aprendido_em TEXT NOT NULL,
      apelidos     TEXT NOT NULL DEFAULT '[]'
    );

    -- Escolhas que o painel faz e precisam sobreviver ao reboot, como o
    -- dispositivo de áudio. Ausência da chave e valor vazio são coisas
    -- diferentes: sem a chave vale o .env; com a chave vazia vale o padrão
    -- do Windows, que foi uma escolha.
    CREATE TABLE IF NOT EXISTS preferencia (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );

    -- D4: payload é anulável de propósito. Nulo é o estado normal; texto é a
    -- exceção autorizada, e ela expira.
    CREATE TABLE IF NOT EXISTS compartilhamento (
      id              TEXT PRIMARY KEY,
      interacao_id    TEXT NOT NULL,
      destino         TEXT NOT NULL,
      veredito        TEXT NOT NULL,
      em              TEXT NOT NULL,
      hash_do_payload TEXT NOT NULL,
      payload         TEXT,
      expira_em       TEXT
    );

    -- Os nomes dos fatos sobrevivem ao apagamento do conteúdo: é o que
    -- responde "o quê saiu" depois que o payload some.
    CREATE TABLE IF NOT EXISTS compartilhamento_fato (
      compartilhamento_id TEXT NOT NULL,
      fato_id             TEXT NOT NULL,
      texto               TEXT NOT NULL,
      PRIMARY KEY (compartilhamento_id, fato_id),
      FOREIGN KEY (compartilhamento_id)
        REFERENCES compartilhamento (id) ON DELETE CASCADE
    );
  `)

  /*
   * As colunas acrescentadas a tabelas que já existem em disco.
   *
   * `IF NOT EXISTS` cobre tabela nova e não cobre coluna nova: quem já rodou a
   * versão anterior tem `aplicativo_aprendido` sem `apelidos`, e o `CREATE`
   * acima passa direto por ela. O `ALTER` fecha essa lacuna.
   *
   * Em try/catch porque o SQLite não tem `ADD COLUMN IF NOT EXISTS`, e a única
   * forma de perguntar "já tem?" seria ler o esquema para depois decidir —
   * duas idas ao banco onde uma exceção esperada resolve.
   *
   * A segunda coluna chegou, e a lista continua sendo a resposta certa: uma
   * ferramenta de migração cobra versionamento, ordem e histórico para o que
   * aqui são duas linhas idempotentes. Ela passa a valer quando alguma
   * migração precisar **reescrever dado**, e não só acrescentar coluna com
   * padrão.
   */
  const colunasNovas = [
    `ALTER TABLE aplicativo_aprendido
       ADD COLUMN apelidos TEXT NOT NULL DEFAULT '[]'`,
    `ALTER TABLE rotina
       ADD COLUMN capacidades TEXT NOT NULL DEFAULT '[]'`,
  ]

  for (const alteracao of colunasNovas) {
    try {
      banco.exec(alteracao)
    } catch {
      // Já existe. É o caso normal em toda execução depois da primeira.
    }
  }
}
