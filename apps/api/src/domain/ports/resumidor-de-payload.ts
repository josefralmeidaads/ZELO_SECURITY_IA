/**
 * Hash do payload para o registro de compartilhamento (D4).
 *
 * É port, e não uma função no domínio, por causa da regra de arquitetura: o
 * domínio não fala com o mundo, e `node:crypto` é o mundo. A regra de ESLint
 * em `apps/api/eslint.config.js` reprova `crypto` dentro de `domain/` — esta
 * port é a inversão que ela força.
 *
 * Lembrete de D4: **hash de texto curto não é anonimização.** Serve para
 * correlação e integridade, não para proteger o conteúdo.
 */
export interface ResumidorDePayload {
  resumir(payload: string): string
}
