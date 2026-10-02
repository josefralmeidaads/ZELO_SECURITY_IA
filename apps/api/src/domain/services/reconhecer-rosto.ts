/**
 * Quem é a pessoa da foto, entre as que estão na biometria.
 *
 * Duas assinaturas, com pesos de confiança bem diferentes:
 *
 * - **Rosto** (SFace, 128 números): identidade, de frente. Vale para sempre.
 * - **Aparência** (re-identificação de pessoa, 768 números do corpo inteiro):
 *   roupa, forma, o que carrega — é o que reconhece **de costas**. Mas roupa
 *   muda de um dia para o outro, e medido nas passagens reais: dois
 *   motociclistas **diferentes** deram 0,66, contra 0,77–0,85 do mesmo corpo.
 *   Por isso limiar alto, validade de um dia, e quem fala diz "pela roupa".
 *
 * **A regra de 2026-10-01, depois de nomes errados.** Medido nos rostos
 * guardados: o mesmo Bruno dava 0,30 de semelhança mediana entre as fotos
 * dele, e José contra Bruno chegava a 0,40 — o limiar de então. Com rosto de
 * 24–47 px visto do alto, "o mesmo" e "outro" se sobrepõem, e nenhum limiar
 * sozinho separa. Três travas:
 *
 * 1. **Qualidade** (`qualidade_do_rosto` na ponte): rosto pequeno, de lado ou
 *    borrado não afirma nome nenhum — nem para dizer que é desconhecido;
 * 2. **Limiar** mais alto;
 * 3. **Margem**: o primeiro colocado tem de ficar longe do segundo. "Parece
 *    o José, mas quase tanto quanto o Bruno" é "pessoa", não "José".
 */

/** De onde veio uma amostra da biometria. */
export type OrigemDaAmostra =
  /** Cadastro na tela Biometria, por uma câmera da casa. */
  | 'camera'
  /** Cadastro na tela Biometria, pela câmera do navegador. */
  | 'navegador'
  /** O dono deu o nome numa passagem (WhatsApp ou tela da foto). */
  | 'passagem'
  /** O Zelo aprendeu sozinho, num reconhecimento com folga (`serveParaAprender`). */
  | 'aprendida'

export interface AmostraDeRosto {
  readonly id: string
  readonly vetor: readonly number[]
  /** Em ms desde a época; 0 nas amostras de antes da biometria. */
  readonly em: number
  readonly origem: OrigemDaAmostra
  /** De 0 a 1; `null` nas amostras de antes da biometria. */
  readonly qualidade: number | null
}

export interface AparenciaDatada {
  readonly id?: string
  readonly vetor: readonly number[]
  /** Quando foi vista — em ms desde a época. A roupa só vale por um dia. */
  readonly em: number
  readonly origem?: OrigemDaAmostra
}

/** Para a concordância das frases: "identificado" ou "identificada". */
export type Genero = 'masculino' | 'feminino'

export interface PessoaConhecida {
  readonly nome: string
  readonly rostos: readonly AmostraDeRosto[]
  readonly aparencias?: readonly AparenciaDatada[]
  /** Dito pelo dono na tela Biometria. Sem ele, a frase concorda com "pessoa". */
  readonly genero?: Genero
}

export interface Reconhecimento {
  readonly nome: string
  /** De 0 a 1. */
  readonly semelhanca: number
  /** `rosto` afirma; `aparencia` sugere. */
  readonly por: 'rosto' | 'aparencia'
  /** Quanto o primeiro ficou à frente do segundo colocado (1 se só há um). */
  readonly margem?: number
}

export interface Assinaturas {
  readonly rosto?: readonly number[] | undefined
  readonly aparencia?: readonly number[] | undefined
  /** A qualidade do rosto (`qualidade_do_rosto`). Ausente: rosto de antes dela. */
  readonly qualidade?: number | undefined
}

/** Abaixo disso o rosto não afirma nada — o perfil de 31 px do "Apelido (Preta)" deu 0. */
export const QUALIDADE_PARA_AFIRMAR = 0.3
export const LIMIAR_DE_SEMELHANCA = 0.45
export const MARGEM_DO_ROSTO = 0.08
export const LIMIAR_DE_APARENCIA = 0.8
export const MARGEM_DA_APARENCIA = 0.05
/** A roupa vale pelo dia: de manhã à noite, não de um dia para o outro. */
export const VALIDADE_DA_APARENCIA_MS = 14 * 60 * 60 * 1000

/**
 * Aprender sozinho só com folga larga: um rosto aprendido errado vira, dali
 * em diante, um nome errado garantido. Mais rígido que reconhecer.
 */
export const QUALIDADE_PARA_APRENDER = 0.5
export const SEMELHANCA_PARA_APRENDER = 0.55
export const MARGEM_PARA_APRENDER = 0.15

export function semelhanca(a: readonly number[], b: readonly number[]): number {
  let soma = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    soma += (a[i] ?? 0) * (b[i] ?? 0)
  }
  return soma
}

/** O rosto serve para afirmar? Sem qualidade medida (rosto antigo), serve. */
export function rostoServe({ rosto, qualidade }: Assinaturas): boolean {
  return (
    rosto !== undefined &&
    (qualidade === undefined || qualidade >= QUALIDADE_PARA_AFIRMAR)
  )
}

/**
 * O rosto, se servir, decide. Se não servir (pequeno, de lado, borrado), não
 * decide nada — nem contra — e a roupa pode falar. A aparência nunca vence um
 * rosto bom: rosto nítido que não bate com ninguém continua desconhecido,
 * mesmo de roupa parecida.
 */
export function reconhecer(
  assinaturas: Assinaturas,
  conhecidas: readonly PessoaConhecida[],
  agora: number,
): Reconhecimento | undefined {
  const { rosto, aparencia } = assinaturas
  if (rosto !== undefined && rostoServe(assinaturas)) {
    return melhor(
      conhecidas,
      LIMIAR_DE_SEMELHANCA,
      MARGEM_DO_ROSTO,
      'rosto',
      (pessoa) => pessoa.rostos.map((outra) => semelhanca(rosto, outra.vetor)),
    )
  }
  if (aparencia === undefined) return undefined
  return melhor(
    conhecidas,
    LIMIAR_DE_APARENCIA,
    MARGEM_DA_APARENCIA,
    'aparencia',
    (pessoa) =>
      (pessoa.aparencias ?? [])
        .filter((vista) => agora - vista.em <= VALIDADE_DA_APARENCIA_MS)
        .map((vista) => semelhanca(aparencia, vista.vetor)),
  )
}

/**
 * O reconhecimento é firme o bastante para virar biometria sozinho?
 *
 * Só pelo rosto, e com folga em tudo. Pela roupa, nunca: seria a roupa
 * ensinando quem é quem, e um engano viraria regra.
 */
export function serveParaAprender(
  reconhecida: Reconhecimento | undefined,
  qualidade: number | undefined,
): boolean {
  return (
    reconhecida?.por === 'rosto' &&
    reconhecida.semelhanca >= SEMELHANCA_PARA_APRENDER &&
    (reconhecida.margem ?? 0) >= MARGEM_PARA_APRENDER &&
    (qualidade ?? 0) >= QUALIDADE_PARA_APRENDER
  )
}

function melhor(
  conhecidas: readonly PessoaConhecida[],
  limiar: number,
  margem: number,
  por: Reconhecimento['por'],
  medir: (pessoa: PessoaConhecida) => number[],
): Reconhecimento | undefined {
  const notas = conhecidas
    .map((pessoa) => ({
      nome: pessoa.nome,
      valor: Math.max(-1, ...medir(pessoa)),
    }))
    .sort((a, b) => b.valor - a.valor)
  const primeiro = notas[0]
  if (primeiro === undefined || primeiro.valor < limiar) return undefined
  const folga = primeiro.valor - (notas[1]?.valor ?? -1)
  if (folga < margem) return undefined
  return {
    nome: primeiro.nome,
    semelhanca: primeiro.valor,
    por,
    margem: Math.min(1, folga),
  }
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
  // Número depois da primeira letra: "Gol 2015" é nome de veículo (2026-10-02).
  if (!/^[\p{L}][\p{L}\d '.-]*$/u.test(limpo)) return undefined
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
