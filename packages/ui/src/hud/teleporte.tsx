import { useEffect, useRef } from 'react'

import { cn } from '../cn.js'
import { useMovimentoReduzido } from './use-movimento.js'

/** Duração da materialização. A desmaterialização usa 60% disto. */
const DURACAO_MS = 620

/** Partículas por eixo. 14×14 = 196 por bloco, e há seis blocos por coluna. */
const GRADE = 14

interface Particula {
  /** Onde ela nasce e morre, em fração da caixa. */
  x: number
  y: number
  /** Para onde voa. */
  dx: number
  dy: number
  atraso: number
  raio: number
}

/**
 * Materializa e desmaterializa o conteúdo em partículas.
 *
 * Pedido do Jose: um efeito pesado, de teleporte, em vez do fade e escala que
 * havia. O conteúdo se desfaz numa nuvem de pontos que voa para fora, e se
 * remonta com os pontos vindo de fora para dentro.
 *
 * **Feito à mão, e não com biblioteca.** A `ui-ux-pro-max` não tem receita
 * disso — o banco de movimento dela é GSAP de rolagem. Trazer GSAP para um
 * efeito seria dependência de 60kB para uma coisa que cabe num canvas de cem
 * linhas, e troca de stack pede decisão explícita (`CLAUDE.md` da raiz).
 *
 * **Um canvas por bloco, desenhando só durante a transição.** Fora dela o
 * canvas fica limpo e o laço parado: seis blocos animando partículas o tempo
 * todo pesariam por nada.
 *
 * As partículas saem de uma grade sobre a caixa, com atraso proporcional à
 * distância do centro — é isso que faz a nuvem parecer explodir de dentro em
 * vez de piscar toda de uma vez.
 *
 * Com `prefers-reduced-motion` não há partícula nem transição: o conteúdo
 * simplesmente está ou não está.
 */
export function Teleporte({
  visivel,
  className,
  children,
}: {
  visivel: boolean
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const reduzido = useMovimentoReduzido()

  useEffect(() => {
    if (reduzido) return

    const canvas = canvasRef.current
    if (canvas === null) return
    const ctx = canvas.getContext('2d')
    if (ctx === null) return

    const caixa = canvas.getBoundingClientRect()
    if (caixa.width < 4 || caixa.height < 4) return

    const proporcao = Math.min(window.devicePixelRatio, 2)
    canvas.width = Math.floor(caixa.width * proporcao)
    canvas.height = Math.floor(caixa.height * proporcao)
    ctx.setTransform(proporcao, 0, 0, proporcao, 0, 0)

    const particulas: Particula[] = []
    for (let cx = 0; cx < GRADE; cx++) {
      for (let cy = 0; cy < GRADE; cy++) {
        const x = (cx + 0.5) / GRADE
        const y = (cy + 0.5) / GRADE
        // Direção a partir do centro, com um empurrão lateral: só radial
        // pareceria uma explosão de fogos, e o que se quer é dispersão.
        const anguloBase = Math.atan2(y - 0.5, x - 0.5)
        const angulo = anguloBase + (Math.random() - 0.5) * 1.2
        const distancia = 40 + Math.random() * 90
        particulas.push({
          x,
          y,
          dx: Math.cos(angulo) * distancia,
          dy: Math.sin(angulo) * distancia,
          // Quem está no meio parte primeiro.
          atraso: Math.hypot(x - 0.5, y - 0.5) * 0.55 + Math.random() * 0.12,
          raio: 0.7 + Math.random() * 1.3,
        })
      }
    }

    const duracao = visivel ? DURACAO_MS : DURACAO_MS * 0.6
    const inicio = performance.now()
    let quadro = 0

    const desenhar = (agora: number): void => {
      const decorrido = Math.min((agora - inicio) / duracao, 1)
      ctx.clearRect(0, 0, caixa.width, caixa.height)
      ctx.globalCompositeOperation = 'lighter'

      for (const p of particulas) {
        // Cada partícula tem a própria janela dentro da transição.
        const local = Math.min(
          Math.max((decorrido - p.atraso) / (1 - p.atraso), 0),
          1,
        )
        if (local <= 0) continue

        // Materializando, ela vem de fora e chega ao lugar; desmaterializando,
        // faz o contrário. `1 - local` invertido dá o mesmo caminho de volta.
        const avanco = visivel ? 1 - local : local
        const opacidade = visivel ? local : 1 - local
        if (opacidade <= 0.01) continue

        const px = p.x * caixa.width + p.dx * avanco
        const py = p.y * caixa.height + p.dy * avanco

        ctx.beginPath()
        ctx.arc(px, py, p.raio, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(255, 195, 0, ${String(opacidade * 0.55)})`
        ctx.fill()
      }

      ctx.globalCompositeOperation = 'source-over'

      if (decorrido < 1) quadro = requestAnimationFrame(desenhar)
      else ctx.clearRect(0, 0, caixa.width, caixa.height)
    }

    quadro = requestAnimationFrame(desenhar)
    return () => {
      cancelAnimationFrame(quadro)
      ctx.clearRect(0, 0, caixa.width, caixa.height)
    }
  }, [visivel, reduzido])

  return (
    <div className={cn('relative', className)}>
      <div
        className={cn(
          'transition-[opacity,filter,transform] duration-[420ms] ease-out',
          visivel
            ? 'scale-100 opacity-100 blur-0'
            : 'pointer-events-none scale-[0.97] opacity-0 blur-[3px]',
        )}
        aria-hidden={!visivel}
        inert={!visivel}
      >
        {children}
      </div>

      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />
    </div>
  )
}
