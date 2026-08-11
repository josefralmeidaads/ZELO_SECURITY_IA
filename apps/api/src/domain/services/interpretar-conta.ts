import { palavras } from '../value-objects/texto.js'
import type { ContaPedida } from '../value-objects/intencao.js'

/**
 * "Quanto é doze vezes sete?" → a conta, pronta para fazer.
 *
 * Aceita algarismo e palavra na mesma frase porque o Whisper alterna entre os
 * dois sem critério: a mesma pergunta sai como "12 vezes 7" numa vez e "doze
 * vezes sete" na outra.
 */

const NUMEROS: Record<string, number> = {
  zero: 0,
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  quatorze: 14,
  catorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
  sessenta: 60,
  setenta: 70,
  oitenta: 80,
  noventa: 90,
  cem: 100,
  cento: 100,
  duzentos: 200,
  trezentos: 300,
  quatrocentos: 400,
  quinhentos: 500,
  seiscentos: 600,
  setecentos: 700,
  oitocentos: 800,
  novecentos: 900,
  mil: 1000,
}

const OPERADORES: Record<string, ContaPedida['operador']> = {
  mais: '+',
  somado: '+',
  soma: '+',
  some: '+',
  adicionado: '+',
  menos: '-',
  subtraido: '-',
  subtrai: '-',
  subtraia: '-',
  tira: '-',
  vezes: '*',
  multiplicado: '*',
  multiplica: '*',
  multiplique: '*',
  dividido: '/',
  divida: '/',
  divide: '/',
}

/**
 * Junta o que o português escreve separado: "vinte e três" são três palavras
 * e um número só. Soma quando o pedaço seguinte é menor (vinte + três) e
 * multiplica quando é maior (dois × mil).
 */
function juntar(pedacos: readonly number[]): number {
  let total = 0
  let atual = 0
  for (const pedaco of pedacos) {
    if (pedaco >= 1000) {
      atual = (atual === 0 ? 1 : atual) * pedaco
      total += atual
      atual = 0
    } else if (pedaco >= 100) {
      atual += pedaco
    } else {
      atual += pedaco
    }
  }
  return total + atual
}

export function interpretarConta(texto: string): ContaPedida | undefined {
  const fonte = palavras(texto)

  let operador: ContaPedida['operador'] | undefined
  let posicao = -1
  for (let i = 0; i < fonte.length; i++) {
    const encontrado = OPERADORES[fonte[i] ?? '']
    if (encontrado !== undefined) {
      operador = encontrado
      posicao = i
      break
    }
  }
  if (operador === undefined) return undefined

  const numerosDe = (trecho: readonly string[]): number[] => {
    const achados: number[] = []
    for (const palavra of trecho) {
      if (/^\d+$/.test(palavra)) {
        achados.push(Number(palavra))
        continue
      }
      const valor = NUMEROS[palavra]
      if (valor !== undefined) achados.push(valor)
    }
    return achados
  }

  const antes = numerosDe(fonte.slice(0, posicao))
  const depois = numerosDe(fonte.slice(posicao + 1))
  if (antes.length === 0 || depois.length === 0) return undefined

  const esquerda = juntar(antes)
  const direita = juntar(depois)

  // Divisão por zero não é conta, é pergunta filosófica. Devolver `undefined`
  // manda para o LLM, que ao menos sabe dizer que não dá.
  if (operador === '/' && direita === 0) return undefined

  return { tipo: 'conta', esquerda, operador, direita }
}

export function calcular(conta: ContaPedida): number {
  switch (conta.operador) {
    case '+':
      return conta.esquerda + conta.direita
    case '-':
      return conta.esquerda - conta.direita
    case '*':
      return conta.esquerda * conta.direita
    case '/':
      return conta.esquerda / conta.direita
  }
}
