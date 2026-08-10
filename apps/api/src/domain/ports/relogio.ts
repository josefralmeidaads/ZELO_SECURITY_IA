/**
 * Fonte de tempo do domínio.
 *
 * D2 (docs/decisoes.md): "O domínio registra as etapas. A infraestrutura
 * fornece apenas um `Relogio` (port). Nenhum `Date.now()` fora dela."
 *
 * Sem isso, testar expiração de sessão exigiria esperar de verdade — e o
 * domínio passaria a depender do relógio do sistema, que é infraestrutura.
 */
export interface Relogio {
  agora(): Date
}
