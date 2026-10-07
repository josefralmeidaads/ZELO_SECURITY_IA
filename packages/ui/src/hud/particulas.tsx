import { useEffect, useRef } from 'react'

import { cn } from '../cn.js'
import { useAbaVisivel, useMovimentoReduzido } from './use-movimento.js'

interface Brasa {
  x: number
  y: number
  raio: number
  velocidade: number
  deriva: number
  brilho: number
  fase: number
}

/**
 * Campo de brasas subindo, como no vídeo de referência.
 *
 * Canvas e não DOM: cem elementos animados por transform fazem o compositor
 * trabalhar em cem camadas, e o painel fica aberto o dia todo. Um canvas é uma
 * camada só.
 *
 * **Densidade acompanha a atividade.** Em espera o campo é quase vazio; com o
 * agente escutando ou falando ele adensa. Isso é informação periférica — dá
 * para perceber que ele acordou sem olhar para o centro da tela.
 *
 * Não desenha nada com `prefers-reduced-motion`, e suspende o laço quando a
 * aba perde foco. Partícula em aba escondida é bateria queimada sem plateia.
 */
export function CampoDeBrasas({
  intensidade = 0.3,
  className,
  pausado = false,
}: {
  /** 0 a 1. Quantas brasas vivem ao mesmo tempo. */
  intensidade?: number
  className?: string
  /**
   * Congela no último quadro — com uma camada aberta por cima. É um canvas
   * de tela inteira a 60 quadros por segundo; no notebook com Iris Xe
   * (2026-10-07) a placa é a mesma do YOLO.
   */
  pausado?: boolean
}): React.JSX.Element | null {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const intensidadeRef = useRef(intensidade)
  const reduzido = useMovimentoReduzido()
  const visivel = useAbaVisivel()

  // A intensidade muda a cada estado do agente; relê-la por ref evita
  // reiniciar o laço (e a população inteira de brasas) a cada mudança. A
  // escrita vai num efeito, e não no corpo: mexer em ref durante o render é o
  // que o `react-hooks/refs` reprova, porque quebra com render concorrente.
  useEffect(() => {
    intensidadeRef.current = intensidade
  }, [intensidade])

  useEffect(() => {
    if (reduzido || !visivel || pausado) return

    const canvas = canvasRef.current
    if (canvas === null) return
    const contexto = canvas.getContext('2d')
    if (contexto === null) return

    let largura = 0
    let altura = 0
    let brasas: Brasa[] = []

    const nova = (dentro: boolean): Brasa => ({
      x: Math.random() * largura,
      // `dentro` semeia a primeira leva espalhada pela tela; sem isso o campo
      // nasce vazio e sobe uma cortina de brasas da borda de baixo.
      y: dentro ? Math.random() * altura : altura + Math.random() * 40,
      raio: 0.6 + Math.random() * 1.6,
      velocidade: 4 + Math.random() * 14,
      deriva: (Math.random() - 0.5) * 6,
      brilho: 0.25 + Math.random() * 0.55,
      fase: Math.random() * Math.PI * 2,
    })

    const TETO = 90

    const redimensionar = (): void => {
      const proporcao = Math.min(window.devicePixelRatio, 2)
      const caixa = canvas.getBoundingClientRect()
      largura = caixa.width
      altura = caixa.height
      canvas.width = Math.floor(largura * proporcao)
      canvas.height = Math.floor(altura * proporcao)
      contexto.setTransform(proporcao, 0, 0, proporcao, 0, 0)
      brasas = Array.from({ length: TETO }, () => nova(true))
    }

    redimensionar()
    const observador = new ResizeObserver(redimensionar)
    observador.observe(canvas)

    let quadro = 0
    let anterior = performance.now()

    const desenhar = (agora: number): void => {
      // Delta em segundos, com teto: voltar de uma aba parada por um minuto
      // com `dt` gigante teleportaria todas as brasas para fora da tela.
      const dt = Math.min((agora - anterior) / 1000, 0.05)
      anterior = agora

      contexto.clearRect(0, 0, largura, altura)

      const vivas = Math.round(
        TETO * Math.min(Math.max(intensidadeRef.current, 0), 1),
      )

      for (let i = 0; i < vivas; i++) {
        const brasa = brasas[i]
        if (brasa === undefined) continue

        brasa.y -= brasa.velocidade * dt
        brasa.fase += dt * 1.6
        brasa.x += Math.sin(brasa.fase) * brasa.deriva * dt

        if (brasa.y < -8) Object.assign(brasa, nova(false))

        // Some ao subir: brasa que atravessa a tela inteira com o mesmo
        // brilho parece poeira, não fogo.
        const subida = 1 - brasa.y / altura
        const opacidade = brasa.brilho * (1 - subida * 0.85)

        contexto.beginPath()
        contexto.arc(brasa.x, brasa.y, brasa.raio, 0, Math.PI * 2)
        contexto.fillStyle = `rgba(255, 138, 30, ${String(Math.max(opacidade, 0))})`
        contexto.fill()
      }

      quadro = requestAnimationFrame(desenhar)
    }

    quadro = requestAnimationFrame(desenhar)

    return () => {
      cancelAnimationFrame(quadro)
      observador.disconnect()
    }
  }, [reduzido, visivel, pausado])

  if (reduzido) return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 h-full w-full',
        className,
      )}
    />
  )
}
