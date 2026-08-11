/**
 * A hora como se diz em voz alta, não como se escreve num relógio.
 *
 * Tudo que sai daqui vai para o Piper. "15:09" sintetizado sai errado ou
 * robótico, e "quinze horas e zero nove minutos" é pior ainda — ninguém fala
 * assim. O modelo recebe a frase pronta em vez de instrução de formatação:
 * mandar um LLM de 8B formatar número é convite para ele inventar outro.
 *
 * As regras que o português impõe e um `toLocaleString` não conhece:
 *
 * - **Hora é feminino, minuto é masculino** — "uma hora", "um minuto".
 * - **Zero à esquerda não se fala** — 15:09 é "e nove minutos".
 * - **Meia-noite e meio-dia têm nome** — ninguém diz "zero horas".
 * - **Minuto zero também não se fala** — 15:00 é "quinze horas em ponto".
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

const DEZENAS: Record<number, string> = {
  2: 'vinte',
  3: 'trinta',
  4: 'quarenta',
  5: 'cinquenta',
}

/** `genero` porque "uma hora" e "um minuto" — o número concorda com o que conta. */
function porExtenso(numero: number, genero: 'feminino' | 'masculino'): string {
  const feminino = genero === 'feminino'

  if (numero < 20) {
    if (numero === 1) return feminino ? 'uma' : 'um'
    if (numero === 2) return feminino ? 'duas' : 'dois'
    return ATE_DEZENOVE[numero] ?? String(numero)
  }

  const dezena = DEZENAS[Math.floor(numero / 10)] ?? String(numero)
  const unidade = numero % 10
  if (unidade === 0) return dezena
  return `${dezena} e ${porExtenso(unidade, genero)}`
}

/**
 * Ex.: `quinze horas e nove minutos`, `meia-noite`, `meio-dia e um minuto`.
 */
export function horaPorExtenso(quando: Date, fuso: string): string {
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: fuso,
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(quando)

  const valor = (tipo: string): number =>
    Number(partes.find((parte) => parte.type === tipo)?.value ?? '0')

  const hora = valor('hour')
  const minuto = valor('minute')

  const nomeDaHora =
    hora === 0
      ? 'meia-noite'
      : hora === 12
        ? 'meio-dia'
        : `${porExtenso(hora, 'feminino')} ${hora === 1 ? 'hora' : 'horas'}`

  if (minuto === 0) {
    // "meia-noite em ponto" soa redundante; "quinze horas em ponto" não.
    return hora === 0 || hora === 12 ? nomeDaHora : `${nomeDaHora} em ponto`
  }

  const nomeDoMinuto = `${porExtenso(minuto, 'masculino')} ${
    minuto === 1 ? 'minuto' : 'minutos'
  }`

  return `${nomeDaHora} e ${nomeDoMinuto}`
}

/**
 * Onde o agente mora.
 *
 * Constante do domínio e não configuração: este agente é de uma casa só, e um
 * fuso vindo de variável de ambiente seria uma alavanca a mais para deixar
 * errada. Vira `port` no dia em que houver uma segunda casa.
 */
export const FUSO_DA_CASA = 'America/Sao_Paulo'

/** Data por extenso, sem a hora — o `dateStyle` do Intl já acerta o português. */
export function dataPorExtenso(quando: Date, fuso: string): string {
  return quando.toLocaleDateString('pt-BR', {
    timeZone: fuso,
    dateStyle: 'full',
  })
}
