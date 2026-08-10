import type { DestinoLlm } from '../value-objects/destino-llm.js'

export type Veredito =
  'concedida' | 'negada' | 'sem_superficie_de_consentimento'

/** Trinta dias — D4. Depois disso o conteúdo some e o registro fica. */
export const RETENCAO_DE_PAYLOAD_DIAS = 30

/**
 * O registro de uma saída de dado pessoal — D4 (docs/decisoes.md).
 *
 * O log existe para responder três perguntas: **o quê saiu, para onde,
 * autorizado?** Nenhuma delas exige guardar o texto integral para sempre.
 * Daí as três regras:
 *
 * 1. **Padrão** — destino, veredito, timestamp, os *nomes* dos fatos e um hash
 *    do payload. Não o payload.
 * 2. **Payload integral** — só quando a autorização foi concedida, e expira em
 *    30 dias.
 * 3. **Negado** — nunca guarda conteúdo. Guardar o texto de algo que o usuário
 *    recusou enviar é o pior resultado possível.
 *
 * **Ressalva de D4, repetida aqui de propósito:** hash de texto curto não é
 * anonimização. Para "meu aniversário é 3 de maio" o espaço de busca é
 * pequeno. O hash serve para correlação e integridade — "foi este conteúdo" —,
 * não como proteção. Por isso o registro continua sendo dado sensível.
 */
export class Compartilhamento {
  private _payload: string | undefined
  private _expiraEm: Date | undefined

  private constructor(
    readonly id: string,
    readonly interacaoId: string,
    readonly destino: DestinoLlm,
    readonly veredito: Veredito,
    readonly em: Date,
    readonly fatos: readonly { readonly id: string; readonly texto: string }[],
    readonly hashDoPayload: string,
  ) {}

  static registrar(dados: {
    id: string
    interacaoId: string
    destino: DestinoLlm
    veredito: Veredito
    em: Date
    fatos: readonly { id: string; texto: string }[]
    hashDoPayload: string
    /** Só é guardado se o veredito for `concedida`. */
    payload?: string
  }): Compartilhamento {
    const registro = new Compartilhamento(
      dados.id,
      dados.interacaoId,
      dados.destino,
      dados.veredito,
      new Date(dados.em),
      dados.fatos.map((fato) => ({ id: fato.id, texto: fato.texto })),
      dados.hashDoPayload,
    )

    if (dados.veredito === 'concedida' && dados.payload !== undefined) {
      registro._payload = dados.payload
      registro._expiraEm = new Date(
        dados.em.getTime() + RETENCAO_DE_PAYLOAD_DIAS * 24 * 60 * 60 * 1000,
      )
    }

    return registro
  }

  get payload(): string | undefined {
    return this._payload
  }

  get expiraEm(): Date | undefined {
    return this._expiraEm
  }

  /** Nomes dos fatos que saíram. Sobrevive ao apagamento do conteúdo. */
  get nomesDosFatos(): readonly string[] {
    return this.fatos.map((fato) => fato.texto)
  }

  /**
   * Apaga o conteúdo e preserva o evento.
   *
   * Usado por duas coisas: a expiração de 30 dias e a cascata de
   * `EsquecerFatoPessoal`. Em ambos os casos "a trilha de auditoria sobrevive;
   * o dado, não".
   */
  descartarConteudo(): void {
    this._payload = undefined
    this._expiraEm = undefined
  }

  contemFato(fatoId: string): boolean {
    return this.fatos.some((fato) => fato.id === fatoId)
  }

  venceuEm(agora: Date): boolean {
    return (
      this._expiraEm !== undefined &&
      this._expiraEm.getTime() <= agora.getTime()
    )
  }
}
