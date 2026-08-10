/** Quem falou. O prompt da persona não é turno — é infraestrutura de LLM. */
export type Papel = 'usuario' | 'agente'

/**
 * Uma fala dentro da `Sessao`. Imutável: um turno registrado não muda mais.
 *
 * Deliberadamente sem `id` — turno não é entidade, é o conteúdo da janela de
 * contexto. Quem precisa de identidade é a `Interacao`, que nasce na fase 4.
 */
export class Turno {
  private constructor(
    readonly papel: Papel,
    readonly texto: string,
    readonly em: Date,
  ) {}

  static de(papel: Papel, texto: string, em: Date): Turno {
    return new Turno(papel, texto, new Date(em))
  }
}
