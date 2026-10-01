/**
 * Quem é a pessoa da foto, entre as que o dono já nomeou.
 *
 * Duas assinaturas, com pesos de confiança bem diferentes:
 *
 * - **Rosto** (SFace, 128 números): identidade. O limiar publicado do modelo
 *   é 0,363 no LFW; aqui fica um pouco acima, porque errar para "é o José"
 *   quando não é custa mais caro num portão do que dizer "pessoa". Vale para
 *   sempre.
 * - **Aparência** (re-identificação de pessoa, 768 números do corpo inteiro):
 *   roupa, forma, o que carrega. Existe porque a câmera da Entrada fica no alto
 *   e quase nunca vê rosto de frente — na primeira tarde de uso, nenhuma
 *   passagem trouxe rosto. Mas roupa muda de um dia para o outro, e medido nas
 *   passagens reais: dois motociclistas **diferentes** deram 0,66 (a moto domina
 *   o recorte), contra 0,77–0,85 do mesmo corpo. Por isso limiar alto, validade
 *   de poucas horas, e quem fala diz "parece ser", não "é".
 *
 * Cada pessoa guarda várias assinaturas (uma por vez que foi nomeada), e vale
 * a mais parecida.
 */

export interface AparenciaDatada {
  readonly vetor: readonly number[]
  /** Quando foi vista — em ms desde a época. A roupa só vale por algumas horas. */
  readonly em: number
}

export interface PessoaConhecida {
  readonly nome: string
  /** Assinaturas de rosto. */
  readonly assinaturas: readonly (readonly number[])[]
  readonly aparencias?: readonly AparenciaDatada[]
}

export interface Reconhecimento {
  readonly nome: string
  /** De 0 a 1. */
  readonly semelhanca: number
  /** `rosto` afirma; `aparencia` sugere. */
  readonly por: 'rosto' | 'aparencia'
}

export interface Assinaturas {
  readonly rosto?: readonly number[] | undefined
  readonly aparencia?: readonly number[] | undefined
}

export const LIMIAR_DE_SEMELHANCA = 0.4
export const LIMIAR_DE_APARENCIA = 0.78
export const VALIDADE_DA_APARENCIA_MS = 4 * 60 * 60 * 1000

export function semelhanca(a: readonly number[], b: readonly number[]): number {
  let soma = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    soma += (a[i] ?? 0) * (b[i] ?? 0)
  }
  return soma
}

/**
 * O rosto, se houver, decide. A aparência só entra quando não há rosto que
 * responda — nunca contra um rosto: se o rosto está visível e não bate com
 * ninguém, a roupa parecida não o transforma em conhecido.
 */
export function reconhecer(
  { rosto, aparencia }: Assinaturas,
  conhecidas: readonly PessoaConhecida[],
  agora: number,
): Reconhecimento | undefined {
  if (rosto !== undefined) {
    return melhor(conhecidas, LIMIAR_DE_SEMELHANCA, 'rosto', (pessoa) =>
      pessoa.assinaturas.map((outra) => semelhanca(rosto, outra)),
    )
  }
  if (aparencia === undefined) return undefined
  return melhor(conhecidas, LIMIAR_DE_APARENCIA, 'aparencia', (pessoa) =>
    (pessoa.aparencias ?? [])
      .filter((vista) => agora - vista.em <= VALIDADE_DA_APARENCIA_MS)
      .map((vista) => semelhanca(aparencia, vista.vetor)),
  )
}

function melhor(
  conhecidas: readonly PessoaConhecida[],
  limiar: number,
  por: Reconhecimento['por'],
  medir: (pessoa: PessoaConhecida) => number[],
): Reconhecimento | undefined {
  let achado: Reconhecimento | undefined
  for (const pessoa of conhecidas) {
    for (const valor of medir(pessoa)) {
      if (
        valor >= limiar &&
        (achado === undefined || valor > achado.semelhanca)
      ) {
        achado = { nome: pessoa.nome, semelhanca: valor, por }
      }
    }
  }
  return achado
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
  if (simOuNao(limpo) !== undefined) return undefined
  return limpo
}

/** "SIM"/"NÃO" do chatbot, tolerante ao que o teclado do celular escreve. */
export function simOuNao(texto: string): 'sim' | 'nao' | undefined {
  const limpo = texto
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[.!]+$/, '')
  if (['sim', 's', 'conheco', 'sim conheco', 'yes'].includes(limpo))
    return 'sim'
  if (['nao', 'n', 'nao conheco', 'no'].includes(limpo)) return 'nao'
  return undefined
}
