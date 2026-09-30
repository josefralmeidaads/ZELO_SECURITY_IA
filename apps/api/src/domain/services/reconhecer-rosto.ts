/**
 * Quem é a pessoa da foto, entre as que o dono já nomeou.
 *
 * A assinatura é o vetor de 128 números do SFace, já normalizado pela ponte —
 * então a semelhança é só o produto escalar (cosseno). O limiar publicado do
 * modelo é 0,363 no LFW; aqui fica um pouco acima, porque errar para "é o
 * José" quando não é custa mais caro num portão do que dizer "pessoa".
 *
 * Cada pessoa guarda várias assinaturas (uma por vez que foi nomeada), e vale
 * a mais parecida: de dia, de noite, de boné — quanto mais fotos, mais ela é
 * reconhecida em condições diferentes.
 */

export interface PessoaConhecida {
  readonly nome: string
  readonly assinaturas: readonly (readonly number[])[]
}

export interface Reconhecimento {
  readonly nome: string
  /** De 0 a 1. */
  readonly semelhanca: number
}

export const LIMIAR_DE_SEMELHANCA = 0.4

export function semelhanca(a: readonly number[], b: readonly number[]): number {
  let soma = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    soma += (a[i] ?? 0) * (b[i] ?? 0)
  }
  return soma
}

export function reconhecer(
  assinatura: readonly number[],
  conhecidas: readonly PessoaConhecida[],
  limiar = LIMIAR_DE_SEMELHANCA,
): Reconhecimento | undefined {
  let melhor: Reconhecimento | undefined
  for (const pessoa of conhecidas) {
    for (const outra of pessoa.assinaturas) {
      const valor = semelhanca(assinatura, outra)
      if (
        valor >= limiar &&
        (melhor === undefined || valor > melhor.semelhanca)
      ) {
        melhor = { nome: pessoa.nome, semelhanca: valor }
      }
    }
  }
  return melhor
}

/**
 * O nome que o dono respondeu — ou `null` para "deixe anônimo".
 *
 * `undefined` quando a resposta não serve de nome: vazia, longa demais, ou
 * com símbolo. Melhor não guardar do que batizar alguém de "kkkk ok".
 */
export function nomeRespondido(texto: string): string | null | undefined {
  const limpo = texto.trim().replace(/\s+/g, ' ')
  if (/^an[oô]nim[oa]$/i.test(limpo)) return null
  if (limpo.length === 0 || limpo.length > 40) return undefined
  if (!/^[\p{L}][\p{L} '.-]*$/u.test(limpo)) return undefined
  return limpo
}
