/**
 * Base de todo erro de domínio.
 *
 * CLAUDE.md: "Erros de domínio são classes em `domain/errors/`, nunca strings soltas."
 * Um erro de domínio descreve uma regra de negócio violada — nunca uma falha de
 * infraestrutura. Timeout de rede, disco cheio e HTTP 500 não moram aqui.
 */
export abstract class ErroDeDominio extends Error {
  /** Código estável para a UI e para o histórico. Não muda com o texto da mensagem. */
  abstract readonly codigo: string

  constructor(mensagem: string, options?: { cause?: unknown }) {
    super(mensagem, options)
    this.name = new.target.name
  }
}
