import { useEffect, useState } from 'react'

import { useMovimentoReduzido } from './use-movimento.js'

/**
 * Aproximadamente o ritmo da voz do Piper em português.
 *
 * A voz sai perto de 15 caracteres por segundo. Digitar um pouco à frente dela
 * — 45ms por caractere, ~22/s — é melhor do que atrás: texto que chega depois
 * do som parece atraso do sistema; texto que chega um instante antes parece
 * que ele está lendo o que vai dizer.
 */
const MS_POR_CARACTERE = 45

/**
 * Revela um texto caractere a caractere.
 *
 * Serve à transcrição do que você disse e à resposta dele: nos dois casos o
 * texto **aparece sendo escrito**, e não pronto de uma vez, porque é isso que
 * comunica que a volta está em andamento.
 *
 * O tempo é por caractere e não fixo por frase: uma frase de cinco palavras e
 * outra de trinta levariam o mesmo tempo, e a curta ficaria arrastada enquanto
 * a longa correria.
 *
 * O texto acompanha o contador **no mesmo estado**. Guardá-los separados
 * deixaria, no quadro em que o texto troca, o contador antigo aplicado à frase
 * nova — um pedaço da frase seguinte aparecendo pronto antes de ser digitado.
 *
 * Com `prefers-reduced-motion` devolve o texto inteiro na hora. Ninguém deve
 * esperar uma animação para conseguir ler.
 */
export function useDigitacao(texto: string): string {
  const reduzido = useMovimentoReduzido()
  const [escrito, setEscrito] = useState({ texto: '', quantidade: 0 })

  useEffect(() => {
    if (reduzido) return

    let quantidade = 0
    const relogio = setInterval(() => {
      quantidade += 1
      setEscrito({ texto, quantidade })
      if (quantidade >= texto.length) clearInterval(relogio)
    }, MS_POR_CARACTERE)

    return () => {
      clearInterval(relogio)
    }
  }, [texto, reduzido])

  if (reduzido) return texto
  // Enquanto o relógio não deu o primeiro tique da frase nova, não há nada
  // escrito dela — e não o resto da anterior.
  return escrito.texto === texto ? texto.slice(0, escrito.quantidade) : ''
}
