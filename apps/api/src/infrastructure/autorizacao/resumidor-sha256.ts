import { createHash } from 'node:crypto'

import type { ResumidorDePayload } from '../../domain/ports/resumidor-de-payload.js'

/**
 * SHA-256 do payload, para o registro de D4.
 *
 * Mora na infraestrutura porque `node:crypto` é I/O do ponto de vista da regra
 * de arquitetura — e a regra de ESLint reprova `crypto` dentro de `domain/`.
 *
 * **Não é anonimização**, e D4 diz isso com todas as letras: para um fato como
 * "meu aniversário é 3 de maio" o espaço de busca é pequeno o bastante para
 * quebrar por força bruta. Serve para correlação e integridade — "foi este
 * conteúdo" — e é por isso que o registro continua sendo dado sensível.
 */
export class ResumidorSha256 implements ResumidorDePayload {
  resumir(payload: string): string {
    return createHash('sha256').update(payload, 'utf8').digest('hex')
  }
}
