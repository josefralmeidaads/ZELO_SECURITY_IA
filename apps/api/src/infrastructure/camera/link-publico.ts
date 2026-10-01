import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import type { Guardado } from '../notificacao/aviso-por-push.js'

const SEGREDO = 'publico.segredo'

/** Uma semana: dá para abrir o aviso de ontem, e o link não vive para sempre. */
const VALIDADE_S = 7 * 24 * 60 * 60

/**
 * O link da foto que abre **fora de casa**, sem Tailscale no celular.
 *
 * Servido pelo Tailscale Funnel na porta 10000, que publica só o prefixo
 * `/publico` da API na internet — o painel, a memória e o controle da casa
 * continuam só no tailnet.
 *
 * Por isso a proteção é por link, e não por token da API: cada URL é assinada
 * (HMAC-SHA256, segredo gerado aqui e guardado no banco) para **uma passagem**
 * e vence em 7 dias. Quem tem o link vê aquela foto e pode dizer quem é —
 * exatamente o que o push entrega ao dono — e nada além disso.
 */
export class LinkPublico {
  readonly #segredo: Buffer

  constructor(
    guardado: Guardado,
    private readonly base: string | undefined,
  ) {
    const salvo = guardado.ler(SEGREDO)
    if (salvo === null) {
      this.#segredo = randomBytes(32)
      guardado.gravar(SEGREDO, this.#segredo.toString('hex'))
    } else {
      this.#segredo = Buffer.from(salvo, 'hex')
    }
  }

  /** `undefined` sem `PUBLICO_URL`: sem Funnel, não há link público a dar. */
  url(passagemId: string, agora = Date.now()): string | undefined {
    if (this.base === undefined) return undefined
    const vence = (Math.floor(agora / 1000) + VALIDADE_S).toString(36)
    const bilhete = `${vence}.${this.#assinar(passagemId, vence)}`
    return `${this.base.replace(/\/$/, '')}/publico/passagem/${passagemId}?t=${bilhete}`
  }

  valido(passagemId: string, bilhete: unknown, agora = Date.now()): boolean {
    if (typeof bilhete !== 'string') return false
    const [vence, assinatura] = bilhete.split('.')
    if (vence === undefined || assinatura === undefined) return false
    if (parseInt(vence, 36) * 1000 < agora) return false
    const esperada = Buffer.from(this.#assinar(passagemId, vence))
    const recebida = Buffer.from(assinatura)
    return (
      esperada.length === recebida.length && timingSafeEqual(esperada, recebida)
    )
  }

  #assinar(passagemId: string, vence: string): string {
    return createHmac('sha256', this.#segredo)
      .update(`${passagemId}.${vence}`)
      .digest('base64url')
      .slice(0, 32)
  }
}
