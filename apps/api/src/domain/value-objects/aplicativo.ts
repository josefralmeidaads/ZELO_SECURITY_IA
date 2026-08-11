import { normalizar } from './texto.js'

/**
 * Um programa que o agente **tem permissão** para abrir.
 *
 * D20: a lista é dado, não código — mora em configuração, no mesmo lugar
 * conceitual de `VOICE_PROFILE`. Nada fora dela roda: nem com o nome certo,
 * nem com o LLM insistindo, nem com o usuário mandando.
 *
 * O `Aplicativo` guarda só o **nome falado**. O executável é detalhe de
 * infraestrutura e vive no adapter — o domínio não sabe o que é um `.exe`, e
 * carregar isso aqui inverteria a seta que o dependency-cruiser protege.
 */
export interface Aplicativo {
  /** Como o usuário chama: "bloco de notas", "calculadora". */
  readonly nome: string
  /** O mesmo nome sem acento nem maiúscula, para casar com a fala. */
  readonly chave: string
}

export class NomeDeAplicativoInvalido extends Error {
  constructor(nome: string) {
    super(
      `"${nome}" não serve como nome de aplicativo: precisa de ao menos duas letras.`,
    )
    this.name = 'NomeDeAplicativoInvalido'
  }
}

export function aplicativo(nome: string): Aplicativo {
  const limpo = nome.trim()
  const chave = normalizar(limpo)

  // Duas letras é o piso: um nome de uma letra casaria com quase qualquer
  // frase, e a lista de permissão vira ruído se o casamento for frouxo.
  if (chave.replace(/\s/g, '').length < 2) {
    throw new NomeDeAplicativoInvalido(nome)
  }

  return { nome: limpo, chave }
}
