/**
 * Número como se diz em voz alta.
 *
 * Existe pelo mesmo motivo de `hora-por-extenso.ts`: tudo que sai daqui vai
 * para o Piper, e número em algarismo sintetiza mal ou robótico. A diferença é
 * a faixa — hora vai até 59, conta vai até onde a conta for.
 *
 * Acima de um milhão devolve o algarismo. Não é preguiça: é o ponto em que a
 * fala deixa de ajudar. Ninguém pede "quanto é dois bilhões e trezentos" por
 * voz, e sintetizar a frase inteira levaria mais tempo que ler o número.
 */

const ATE_DEZENOVE: readonly string[] = [
  'zero',
  'um',
  'dois',
  'três',
  'quatro',
  'cinco',
  'seis',
  'sete',
  'oito',
  'nove',
  'dez',
  'onze',
  'doze',
  'treze',
  'quatorze',
  'quinze',
  'dezesseis',
  'dezessete',
  'dezoito',
  'dezenove',
]

const DEZENAS: readonly string[] = [
  '',
  '',
  'vinte',
  'trinta',
  'quarenta',
  'cinquenta',
  'sessenta',
  'setenta',
  'oitenta',
  'noventa',
]

/** "cem" sozinho, "cento e" acompanhado — a regra que o português impõe. */
const CENTENAS: readonly string[] = [
  '',
  'cento',
  'duzentos',
  'trezentos',
  'quatrocentos',
  'quinhentos',
  'seiscentos',
  'setecentos',
  'oitocentos',
  'novecentos',
]

const LIMITE = 1_000_000

function ateNovecentos(numero: number): string {
  if (numero < 20) return ATE_DEZENOVE[numero] ?? String(numero)

  if (numero < 100) {
    const dezena = DEZENAS[Math.floor(numero / 10)] ?? ''
    const unidade = numero % 10
    return unidade === 0 ? dezena : `${dezena} e ${ateNovecentos(unidade)}`
  }

  if (numero === 100) return 'cem'

  const centena = CENTENAS[Math.floor(numero / 100)] ?? ''
  const resto = numero % 100
  return resto === 0 ? centena : `${centena} e ${ateNovecentos(resto)}`
}

/**
 * O número inteiro por extenso. Negativo vira "menos ...".
 *
 * Não trata gênero: conta não conta coisa nenhuma, é resultado. "Dá duas" seria
 * errado onde "dá dois" é certo.
 */
export function numeroPorExtenso(numero: number): string {
  if (!Number.isFinite(numero)) return String(numero)
  if (numero < 0) return `menos ${numeroPorExtenso(-numero)}`

  if (!Number.isInteger(numero)) {
    const [inteira, decimal] = numero.toFixed(2).split('.')
    const centavos = Number(decimal)
    const parteInteira = numeroPorExtenso(Number(inteira))
    if (centavos === 0) return parteInteira
    // "vírgula cinco" e não "e meio": a conta pode dar qualquer decimal, e
    // meio/um terço só cobrem os casos bonitos.
    return `${parteInteira} vírgula ${ateNovecentos(centavos)}`
  }

  if (numero >= LIMITE) return String(numero)

  if (numero < 1_000) return ateNovecentos(numero)

  const milhares = Math.floor(numero / 1_000)
  const resto = numero % 1_000
  // "mil" e não "um mil" — o um some antes de mil, e só antes de mil.
  const prefixo = milhares === 1 ? 'mil' : `${ateNovecentos(milhares)} mil`
  if (resto === 0) return prefixo
  // "mil e cinco", mas "mil duzentos e cinco": o "e" só entra quando o resto é
  // menor que cem ou redondo.
  const juntar = resto < 100 || resto % 100 === 0 ? ' e ' : ' '
  return `${prefixo}${juntar}${ateNovecentos(resto)}`
}
