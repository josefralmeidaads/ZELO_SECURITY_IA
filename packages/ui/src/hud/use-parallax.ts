import { useEffect, useState } from 'react'

import { useMovimentoReduzido, usePonteiroPreciso } from './use-movimento.js'

const PARADO = { x: 0, y: 0 } as const

/**
 * Posição do ponteiro normalizada em -1..1, com o centro da janela em zero.
 *
 * Um ouvinte só, no `window`, compartilhado por todas as camadas — em vez de
 * um por camada. Cada camada aplica o próprio fator de profundidade sobre o
 * mesmo par de números.
 *
 * **Atualiza dentro do `requestAnimationFrame`.** `mousemove` dispara mais
 * vezes que a tela redesenha; um `setState` por evento faz o React renderizar
 * duas ou três vezes por quadro e o parallax engasga justamente quando o mouse
 * anda rápido.
 *
 * Quando o movimento está reduzido ou o ponteiro é grosso, devolve zero fixo
 * **na leitura** em vez de zerar o estado dentro do efeito: escrever estado no
 * corpo de um efeito provoca render em cascata, e o
 * `react-hooks/set-state-in-effect` reprova — com razão.
 */
export function useParallax(): { x: number; y: number } {
  const reduzido = useMovimentoReduzido()
  const preciso = usePonteiroPreciso()
  const [rastreada, setRastreada] = useState<{ x: number; y: number }>(PARADO)

  const ligado = !reduzido && preciso

  useEffect(() => {
    if (!ligado) return

    let quadro = 0
    let pendente: { x: number; y: number } | undefined

    const aplicar = (): void => {
      quadro = 0
      if (pendente !== undefined) setRastreada(pendente)
    }

    const aoMover = (evento: MouseEvent): void => {
      pendente = {
        x: (evento.clientX / window.innerWidth) * 2 - 1,
        y: (evento.clientY / window.innerHeight) * 2 - 1,
      }
      if (quadro === 0) quadro = requestAnimationFrame(aplicar)
    }

    window.addEventListener('mousemove', aoMover, { passive: true })
    return () => {
      window.removeEventListener('mousemove', aoMover)
      if (quadro !== 0) cancelAnimationFrame(quadro)
    }
  }, [ligado])

  return ligado ? rastreada : PARADO
}

/**
 * O deslocamento de uma camada, em pixels.
 *
 * `profundidade` é quanto a camada reage: 0 é fundo imóvel, 1 é a camada mais
 * à frente. O sinal é invertido de propósito — o conteúdo anda contra o mouse,
 * que é o que produz a leitura de profundidade em vez de a de arrasto.
 */
export function deslocamento(
  parallax: { x: number; y: number },
  profundidade: number,
  alcance = 14,
): { transform: string } {
  const x = -parallax.x * profundidade * alcance
  const y = -parallax.y * profundidade * alcance
  return { transform: `translate3d(${String(x)}px, ${String(y)}px, 0)` }
}
