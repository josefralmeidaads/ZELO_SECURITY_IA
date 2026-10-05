import { rostoServe, semelhanca } from './reconhecer-rosto.js'

/** Um rosto ou uma roupa guardados numa passagem, de uma das pessoas dela. */
export interface AmostraDaPessoa {
  /** O número da amostra na passagem; `0` é a da própria foto. */
  readonly i: number
  /** A trilha do rastreador em que foi vista. Ausente: a da foto. */
  readonly trilha?: number | undefined
  readonly rosto?: readonly number[] | undefined
  readonly aparencia?: readonly number[] | undefined
  readonly qualidade?: number | undefined
  readonly temMiniatura: boolean
  readonly temCorpo: boolean
}

/** Onde uma pessoa está na foto, de 0 a 1 a partir do canto de cima. */
export interface CaixaNaFoto {
  readonly trilha: number
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  /** A confiança que a foto escreve na caixa ("Pessoa 85%"). */
  readonly confianca?: number | undefined
}

/** Uma das pessoas de uma passagem — o que o dono escolhe para dar nome. */
export interface PessoaDaPassagem {
  /** Estável dentro da passagem: é por ela que o nome é dado. */
  readonly chave: string
  readonly trilhas: readonly number[]
  readonly amostras: readonly AmostraDaPessoa[]
  /** Onde ela está na foto — ausente nas passagens antigas, sem caixas. */
  readonly caixa?: Omit<CaixaNaFoto, 'trilha'>
  /** É a pessoa que a foto escolheu (a do recorte ampliado). */
  readonly daFoto: boolean
}

/**
 * Um rosto de outra trilha é desta pessoa: o limiar de reconhecer (0,45) e,
 * com mais gente na foto, folga de 0,08 sobre a segunda mais parecida — as
 * mesmas travas do `reconhecer-rosto`. Juntar errado ensinaria o rosto de um
 * com o nome do outro.
 */
const MESMO_ROSTO = 0.45
const FOLGA_DO_ROSTO = 0.08
/** A roupa só aponta quem é com outra pessoa na foto para comparar. */
const MESMA_ROUPA = 0.8
const FOLGA_DA_ROUPA = 0.05

export function chaveDaPessoa(trilha: number): string {
  return `p${String(trilha)}`
}

interface Grupo {
  readonly trilhas: number[]
  readonly amostras: AmostraDaPessoa[]
}

/**
 * As pessoas de uma passagem: **uma por pessoa da foto** — pedido do Jose em
 * 2026-10-05, com os prints dos cartões a mais.
 *
 * A passagem dura enquanto houver gente em cena, e nela o rastreador vê quem
 * chega depois, quem sai antes e a mesma pessoa com números novos (atrás do
 * balcão, de costas). Cada trilha virava um cartão: seis cartões para uma
 * foto com uma pessoa só. Agora:
 *
 * - **Os cartões são as caixas da foto**, da esquerda para a direita — o que
 *   o dono vê é o que ele nomeia.
 * - **As amostras das outras trilhas vão para a pessoa da foto com quem o
 *   rosto bate** (`MESMO_ROSTO`, com folga sobre a segunda). Pela roupa, só
 *   com duas ou mais pessoas na foto e com folga — roupa sozinha, numa foto
 *   de uma pessoa, poderia ser o uniforme de outro.
 * - **O que não bate com ninguém da foto fica de fora**: era alguém que não
 *   está nela.
 * - **Passagem antiga, sem caixas**: só a pessoa da foto, como era antes —
 *   não há como saber quem mais estava no quadro.
 */
export function agruparPessoas(passagem: {
  readonly trilhaDaFoto?: number | undefined
  readonly amostras: readonly AmostraDaPessoa[]
  readonly caixas: readonly CaixaNaFoto[]
}): PessoaDaPassagem[] {
  const porTrilha = new Map<number, Grupo>()
  const grupoDe = (trilha: number): Grupo => {
    let grupo = porTrilha.get(trilha)
    if (grupo === undefined) {
      grupo = { trilhas: [trilha], amostras: [] }
      porTrilha.set(trilha, grupo)
    }
    return grupo
  }
  // Amostra sem trilha é da foto (ou de antes de a ponte mandar a trilha).
  const semTrilha = passagem.trilhaDaFoto ?? -1
  for (const amostra of passagem.amostras) {
    grupoDe(amostra.trilha ?? semTrilha).amostras.push(amostra)
  }

  // Os cartões: as pessoas da foto — ou, sem caixas, só a fotografada.
  const caixas =
    passagem.caixas.length > 0
      ? passagem.caixas.toSorted((a, b) => a.x - b.x)
      : []
  const cartoes: Grupo[] =
    caixas.length > 0
      ? caixas.map((caixa) => grupoDe(caixa.trilha))
      : porTrilha.has(semTrilha)
        ? [grupoDe(semTrilha)]
        : []

  // As trilhas de fora da foto: cada uma vai inteira para o cartão com quem
  // bate, ou fica de fora.
  for (const [trilha, grupo] of porTrilha) {
    if (cartoes.includes(grupo)) continue
    const dono = donoDe(grupo, cartoes)
    if (dono === undefined) continue
    dono.trilhas.push(trilha)
    dono.amostras.push(...grupo.amostras)
  }

  return cartoes.map((grupo, indice): PessoaDaPassagem => {
    const caixa = caixas[indice]
    const principal = grupo.trilhas[0] ?? semTrilha
    return {
      chave: chaveDaPessoa(principal),
      trilhas: grupo.trilhas.toSorted((a, b) => a - b),
      amostras: grupo.amostras.toSorted((a, b) => a.i - b.i),
      ...(caixa === undefined
        ? {}
        : {
            caixa: {
              x: caixa.x,
              y: caixa.y,
              w: caixa.w,
              h: caixa.h,
              ...(caixa.confianca === undefined
                ? {}
                : { confianca: caixa.confianca }),
            },
          }),
      daFoto:
        principal === semTrilha ||
        (passagem.trilhaDaFoto !== undefined &&
          grupo.trilhas.includes(passagem.trilhaDaFoto)),
    }
  })
}

/** O cartão de quem é este grupo — pelo rosto; pela roupa só havendo escolha. */
function donoDe(grupo: Grupo, cartoes: readonly Grupo[]): Grupo | undefined {
  const melhores = (
    nota: (cartao: Grupo) => number,
  ): { cartao: Grupo; nota: number; segunda: number } | undefined => {
    const notas = cartoes
      .map((cartao) => ({ cartao, nota: nota(cartao) }))
      .toSorted((a, b) => b.nota - a.nota)
    const primeira = notas[0]
    if (primeira === undefined) return undefined
    return { ...primeira, segunda: notas[1]?.nota ?? 0 }
  }
  const maior = (
    deles: readonly AmostraDaPessoa[],
    nossos: readonly AmostraDaPessoa[],
    campo: 'rosto' | 'aparencia',
  ): number => {
    let melhor = 0
    for (const a of nossos) {
      const va = a[campo]
      if (va === undefined || (campo === 'rosto' && !rostoServe(a))) continue
      for (const b of deles) {
        const vb = b[campo]
        if (vb === undefined || (campo === 'rosto' && !rostoServe(b))) continue
        melhor = Math.max(melhor, semelhanca(va, vb))
      }
    }
    return melhor
  }

  const peloRosto = melhores((cartao) =>
    maior(cartao.amostras, grupo.amostras, 'rosto'),
  )
  if (peloRosto !== undefined && peloRosto.nota > 0) {
    // Tendo rosto, o rosto decide: não bater é ser outra pessoa.
    return peloRosto.nota >= MESMO_ROSTO &&
      peloRosto.nota - peloRosto.segunda >= FOLGA_DO_ROSTO
      ? peloRosto.cartao
      : undefined
  }
  if (cartoes.length < 2) return undefined
  const pelaRoupa = melhores((cartao) =>
    maior(cartao.amostras, grupo.amostras, 'aparencia'),
  )
  return pelaRoupa !== undefined &&
    pelaRoupa.nota >= MESMA_ROUPA &&
    pelaRoupa.nota - pelaRoupa.segunda >= FOLGA_DA_ROUPA
    ? pelaRoupa.cartao
    : undefined
}
