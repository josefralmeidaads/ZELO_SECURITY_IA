import { numeroPorExtenso } from './conta-por-extenso.js'

/**
 * Quanto tempo alguém ficou na câmera, em duas formas.
 *
 * **Falada** vai para o Piper, por extenso, pelo mesmo motivo de
 * `horaPorExtenso`: número em algarismo sintetizado sai robótico ou errado.
 * **Escrita** vai para o celular, onde "2 minutos e 5 segundos" se lê mais
 * rápido que por extenso.
 *
 * Só as duas unidades maiores entram. "Uma hora, dois minutos e cinco
 * segundos" é precisão que ninguém pediu num aviso de portão, e deixa a frase
 * longa demais para ser dita.
 */

interface Partes {
  readonly horas: number
  readonly minutos: number
  readonly segundos: number
}

function partes(segundosTotais: number): Partes {
  // Menos de um segundo ainda foi alguém passando — "zero segundos" soaria
  // como se não tivesse havido ninguém.
  const total = Math.max(1, Math.round(segundosTotais))
  return {
    horas: Math.floor(total / 3600),
    minutos: Math.floor((total % 3600) / 60),
    segundos: total % 60,
  }
}

function duasMaiores(p: Partes): [number, 'hora' | 'minuto' | 'segundo'][] {
  const unidades: [number, 'hora' | 'minuto' | 'segundo'][] = [
    [p.horas, 'hora'],
    [p.minutos, 'minuto'],
    [p.segundos, 'segundo'],
  ]
  const primeira = unidades.findIndex(([valor]) => valor > 0)
  return unidades.slice(primeira, primeira + 2).filter(([valor]) => valor > 0)
}

function plural(valor: number, unidade: string): string {
  return valor === 1 ? unidade : `${unidade}s`
}

/** "Hora" é feminino: "uma hora", "duas horas". O resto é masculino. */
function extenso(valor: number, unidade: string): string {
  if (unidade === 'hora') {
    if (valor === 1) return 'uma'
    if (valor === 2) return 'duas'
  }
  return numeroPorExtenso(valor)
}

export function duracaoFalada(segundos: number): string {
  return duasMaiores(partes(segundos))
    .map(
      ([valor, unidade]) =>
        `${extenso(valor, unidade)} ${plural(valor, unidade)}`,
    )
    .join(' e ')
}

export function duracaoEscrita(segundos: number): string {
  return duasMaiores(partes(segundos))
    .map(([valor, unidade]) => `${String(valor)} ${plural(valor, unidade)}`)
    .join(' e ')
}
