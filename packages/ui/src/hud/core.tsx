import { useEffect, useRef } from 'react'

import { cn } from '../cn.js'
import { useAbaVisivel, useMovimentoReduzido } from './use-movimento.js'

export type EstadoDoReator =
  'parado' | 'ouvindo' | 'transcrevendo' | 'pensando' | 'falando'

/**
 * O que cada estado faz no Core.
 *
 * `cor` é o nome de um token, não um hexadecimal: os valores vivem em
 * `tokens.css`, com os contrastes medidos, e duplicá-los aqui garantiria que
 * um dia divergissem. O canvas lê o token na montagem.
 *
 * A cor **é** o estado, e o rótulo repete a mesma informação em texto — nada
 * aqui depende só de cor (packages/ui/CLAUDE.md).
 */
const ESTADOS: Record<
  EstadoDoReator,
  {
    rotulo: string
    token: string
    /** Velocidade da rotação da esfera. */
    giro: number
    /** Quanto os raios se esticam sozinhos, de 0 a 1. */
    energia: number
    /** Densidade do campo de brasas que o pai deve usar. */
    brasas: number
  }
> = {
  parado: {
    rotulo: 'EM ESPERA',
    token: '--color-accent-dim',
    giro: 0.06,
    energia: 0.18,
    brasas: 0.18,
  },
  ouvindo: {
    rotulo: 'ESCUTANDO',
    token: '--color-core',
    giro: 0.16,
    energia: 0.5,
    brasas: 0.85,
  },
  transcrevendo: {
    rotulo: 'TRANSCREVENDO',
    token: '--color-accent',
    giro: 0.34,
    energia: 0.6,
    brasas: 0.6,
  },
  pensando: {
    rotulo: 'PROCESSANDO',
    token: '--color-vermelho',
    giro: 0.5,
    energia: 0.85,
    brasas: 0.7,
  },
  falando: {
    rotulo: 'RESPONDENDO',
    token: '--color-ember',
    giro: 0.22,
    energia: 1,
    brasas: 1,
  },
}

export function brasasDoEstado(estado: EstadoDoReator): number {
  return ESTADOS[estado].brasas
}

export function rotuloDoEstado(estado: EstadoDoReator): string {
  return ESTADOS[estado].rotulo
}

/** `#ff7a18` → `[255, 122, 24]`. Cinza neutro se o token não existir. */
function paraRgb(hex: string): [number, number, number] {
  const limpo = hex.trim().replace('#', '')
  if (limpo.length < 6) return [200, 200, 200]
  return [
    parseInt(limpo.slice(0, 2), 16),
    parseInt(limpo.slice(2, 4), 16),
    parseInt(limpo.slice(4, 6), 16),
  ]
}

interface Ponto {
  x: number
  y: number
  z: number
}

/**
 * Distribui `quantidade` pontos por uma esfera, sem aglomerar nos polos.
 *
 * Espiral de Fibonacci, e não dois laços de latitude e longitude: o laço duplo
 * amontoa pontos nos polos e rarefaz no equador, e a esfera fica com dois
 * caroços visíveis exatamente onde o olho procura a forma.
 */
function esfera(quantidade: number): Ponto[] {
  const dourado = Math.PI * (3 - Math.sqrt(5))
  const pontos: Ponto[] = []
  for (let i = 0; i < quantidade; i++) {
    const y = 1 - (i / (quantidade - 1)) * 2
    const raio = Math.sqrt(Math.max(0, 1 - y * y))
    const teta = dourado * i
    pontos.push({ x: Math.cos(teta) * raio, y, z: Math.sin(teta) * raio })
  }
  return pontos
}

/** Direções fixas para os raios. Assimétricas de propósito. */
function direcoes(quantidade: number): Ponto[] {
  const pontos = esfera(quantidade * 3)
  // Pega um a cada três: a espiral é regular demais, e raios igualmente
  // espaçados leem como um pompom em vez de explosão.
  return pontos.filter((_, i) => i % 3 === 0).slice(0, quantidade)
}

const QUANTIDADE_DE_PONTOS = 520
const QUANTIDADE_DE_RAIOS = 16
const AMOSTRAS_POR_ANEL = 96

/** Os três anéis, cada um num eixo diferente — é a inclinação que dá esfera. */
const ANEIS = [
  { inclinacao: 0.35, rotacao: 0.2, raio: 1.34, giro: 0.22, largura: 1.6 },
  { inclinacao: -1.05, rotacao: 0.9, raio: 1.16, giro: -0.34, largura: 1.1 },
  { inclinacao: 1.35, rotacao: -0.5, raio: 1.5, giro: 0.14, largura: 0.9 },
]

/**
 * O Core — esfera de partículas com raios e anéis inclinados.
 *
 * Direção visual: `docs/briefing-ui-instrumentos.md` §2, tirada do vídeo do
 * ZELO controlando o celular.
 *
 * **Por que canvas e não SVG.** A versão anterior desenhava circunferências
 * concêntricas no mesmo plano, e o resultado lia como mostrador, não como
 * núcleo. Volume exige profundidade de verdade: centenas de pontos projetados
 * com perspectiva, anéis em eixos diferentes passando à frente e atrás, e
 * mistura aditiva onde as luzes se cruzam. SVG não faz nada disso barato.
 *
 * **Aditivo (`lighter`)** é o que produz o branco quente no centro sem que ele
 * seja desenhado: onde muitos pontos e raios se somam, a cor satura sozinha.
 * É assim que fogo se comporta, e é o que faltava para o objeto parecer aceso
 * em vez de pintado.
 *
 * **Reage ao que está acontecendo.** O giro, o alcance dos raios e o brilho do
 * núcleo saem do estado; `nivel` — o quanto o microfone está captando agora —
 * estica os raios em tempo real enquanto ele escuta.
 *
 * Com `prefers-reduced-motion` desenha **um quadro e para**: a forma inteira
 * continua lá, sem nada se mexendo. E suspende quando a aba perde foco.
 */
export function Core({
  estado,
  nivel = 0,
  confianca,
  tamanho = 'min(56vh, 560px)',
  className,
  pausado = false,
  fpsMaximo,
}: {
  estado: EstadoDoReator
  /**
   * 0 a 1. O quanto de som existe **agora** — a sua voz enquanto ele escuta,
   * a dele enquanto responde. É o mesmo número porque é a mesma pergunta: o
   * quanto de energia sonora está passando neste instante.
   */
  nivel?: number
  /** 0 a 1. Preenche o arco externo, depois que a transcrição existe. */
  confianca?: number | undefined
  /** Qualquer comprimento CSS. O Core acompanha a viewport. */
  tamanho?: string
  className?: string
  /**
   * Congela no último quadro — com uma camada aberta por cima, o Core fica
   * atrás do véu e redesenhá-lo a 60 quadros por segundo é placa jogada fora.
   * Medido em 2026-10-07 no notebook com Iris Xe: o painel tomava 55–86% da
   * placa, que é a mesma do YOLO e divide os 15 W com o processador.
   */
  pausado?: boolean
  /**
   * Teto de quadros por segundo. Ausente: o do monitor. O perfil `essencial`
   * usa 12 — o Core continua reagindo, a placa fica para o YOLO.
   */
  fpsMaximo?: number | undefined
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const estadoRef = useRef(estado)
  const nivelRef = useRef(nivel)
  const reduzido = useMovimentoReduzido()
  const visivel = useAbaVisivel()

  // Lidos por ref para que trocar de estado não reinicie o laço e a geometria.
  // Escrita em efeito, não no corpo: mexer em ref durante o render quebra com
  // render concorrente (`react-hooks/refs`).
  useEffect(() => {
    estadoRef.current = estado
  }, [estado])
  useEffect(() => {
    nivelRef.current = nivel
  }, [nivel])

  useEffect(() => {
    if (!visivel || pausado) return

    const canvas = canvasRef.current
    if (canvas === null) return
    const ctx = canvas.getContext('2d')
    if (ctx === null) return

    const estilo = getComputedStyle(canvas)
    const cores = new Map<string, [number, number, number]>()
    for (const config of Object.values(ESTADOS)) {
      cores.set(config.token, paraRgb(estilo.getPropertyValue(config.token)))
    }
    const brasa = paraRgb(estilo.getPropertyValue('--color-ember'))
    const carmim = paraRgb(estilo.getPropertyValue('--color-vermelho'))

    const pontos = esfera(QUANTIDADE_DE_PONTOS)
    const raios = direcoes(QUANTIDADE_DE_RAIOS)
    // Fase própria por raio: sem isso todos pulsam juntos e o objeto respira
    // como um balão em vez de crepitar.
    const fases = raios.map(() => Math.random() * Math.PI * 2)

    let largura = 0
    let altura = 0
    // O estado do último quadro desenhado **parado**. Parado e no mesmo
    // estado, o próximo quadro seria idêntico — e não é desenhado
    // (2026-10-07: em repouso o Core era redesenhado igual 60 vezes por
    // segundo, e no notebook com Iris Xe a placa é a mesma do YOLO).
    let desenhadoParado: string | undefined

    const redimensionar = (): void => {
      const proporcao = Math.min(window.devicePixelRatio, 2)
      const caixa = canvas.getBoundingClientRect()
      largura = caixa.width
      altura = caixa.height
      canvas.width = Math.max(1, Math.floor(largura * proporcao))
      canvas.height = Math.max(1, Math.floor(altura * proporcao))
      ctx.setTransform(proporcao, 0, 0, proporcao, 0, 0)
      // Redimensionar apaga o canvas: o próximo quadro tem de sair.
      desenhadoParado = undefined
    }

    redimensionar()
    const observador = new ResizeObserver(redimensionar)
    observador.observe(canvas)

    let quadro = 0
    let tempo = 0
    let anterior = performance.now()
    // O nível chega a cerca de sete por segundo e o quadro roda a sessenta.
    // Sem suavizar, a esfera pula em degraus; perseguindo o alvo por quadro,
    // ela **respira**. Sobe rápido e desce devagar, como envelope de áudio —
    // é o que faz a bolha parecer reagir à voz em vez de piscar com ela.
    let suave = 0
    // Quanto o Core está vivo agora, de 0 a 1.
    //
    // **Em repouso ele fica parado.** O relógio interno só anda multiplicado
    // por isto, então com atividade zero nada gira, nada pulsa e nada se
    // estica: o objeto congela onde está, e volta a andar de onde parou. Um
    // Core que se mexe sozinho o dia todo não reflete nada — só chama atenção
    // para si num momento em que não há o que ver.
    let atividade = 0

    const intervaloMinimoMs = fpsMaximo === undefined ? 0 : 1000 / fpsMaximo

    const desenhar = (agora: number): void => {
      // O teto de quadros (`fpsMaximo`): o laço continua, mas só desenha
      // quando passou o intervalo — e o passo do relógio cresce junto.
      if (agora - anterior < intervaloMinimoMs) {
        quadro = requestAnimationFrame(desenhar)
        return
      }
      const dt = Math.min(
        (agora - anterior) / 1000,
        Math.max(0.05, (intervaloMinimoMs * 1.5) / 1000),
      )
      anterior = agora
      // O relógio anda com a atividade, não com o mundo.
      if (!reduzido) tempo += dt * atividade

      const config = ESTADOS[estadoRef.current]
      const cor = cores.get(config.token) ?? [255, 195, 0]
      const alvo = Math.min(Math.max(nivelRef.current, 0), 1)
      const subindo = alvo > suave
      suave += (alvo - suave) * Math.min(1, dt * (subindo ? 18 : 5))
      const forca = suave

      // Durante a volta há sempre um mínimo de vida, mesmo em silêncio: entre
      // transcrever e pensar ninguém fala, e congelar ali pareceria travamento.
      // Fora dela, zero.
      const alvoDeAtividade =
        estadoRef.current === 'parado' ? 0 : Math.max(0.3, forca)
      atividade +=
        (alvoDeAtividade - atividade) *
        Math.min(1, dt * (alvoDeAtividade > atividade ? 6 : 2.2))

      // Parado de verdade e no mesmo estado: o quadro sairia igual ao último.
      const parado = atividade < 0.002 && forca < 0.002
      if (parado && desenhadoParado === estadoRef.current) {
        if (!reduzido) quadro = requestAnimationFrame(desenhar)
        return
      }
      desenhadoParado = parado ? estadoRef.current : undefined

      const cx = largura / 2
      const cy = altura / 2
      // O objeto ocupa pouco mais da metade do quadrado: os anéis chegam a
      // 1,5 do raio da esfera, e sem essa folga eles saem cortados.
      const R = Math.min(largura, altura) * 0.3
      const fov = 3.2

      // A esfera inteira gira em torno de um eixo inclinado, não do vertical:
      // eixo vertical dá pião; inclinado dá planeta.
      const giro = tempo * config.giro
      const inclinacao = 0.42

      const projetar = (p: Ponto): { x: number; y: number; f: number } => {
        // Rotação em Y (o giro), depois em X (a inclinação fixa).
        const cosG = Math.cos(giro)
        const senG = Math.sin(giro)
        const x1 = p.x * cosG + p.z * senG
        const z1 = -p.x * senG + p.z * cosG

        const cosI = Math.cos(inclinacao)
        const senI = Math.sin(inclinacao)
        const y2 = p.y * cosI - z1 * senI
        const z2 = p.y * senI + z1 * cosI

        const f = fov / (fov + z2)
        return { x: cx + x1 * R * f, y: cy + y2 * R * f, f }
      }

      ctx.clearRect(0, 0, largura, altura)
      // Aditivo: onde as luzes se cruzam a cor satura sozinha, e é daí que sai
      // o branco quente do centro sem ninguém desenhá-lo.
      ctx.globalCompositeOperation = 'lighter'

      // --- anéis inclinados -------------------------------------------------
      for (const anel of ANEIS) {
        ctx.beginPath()
        ctx.lineWidth = anel.largura
        let profundidade = 0

        for (let i = 0; i <= AMOSTRAS_POR_ANEL; i++) {
          const a = (i / AMOSTRAS_POR_ANEL) * Math.PI * 2
          const bruto = { x: Math.cos(a), y: Math.sin(a), z: 0 }

          // Orientação própria do anel: primeiro inclina, depois roda.
          const cosR = Math.cos(anel.rotacao + tempo * anel.giro)
          const senR = Math.sin(anel.rotacao + tempo * anel.giro)
          const cosT = Math.cos(anel.inclinacao)
          const senT = Math.sin(anel.inclinacao)

          const y1 = bruto.y * cosT - bruto.z * senT
          const z1 = bruto.y * senT + bruto.z * cosT
          const x2 = bruto.x * cosR + z1 * senR
          const z2 = -bruto.x * senR + z1 * cosR

          const p = projetar({
            x: x2 * anel.raio,
            y: y1 * anel.raio,
            z: z2 * anel.raio,
          })
          profundidade = p.f
          if (i === 0) ctx.moveTo(p.x, p.y)
          else ctx.lineTo(p.x, p.y)
        }

        ctx.strokeStyle = `rgba(${String(cor[0])}, ${String(cor[1])}, ${String(cor[2])}, ${String(0.1 + profundidade * 0.16)})`
        ctx.stroke()
      }

      // --- raios ------------------------------------------------------------
      // A energia é quase toda do som. A parcela do estado é o piso que
      // impede o objeto de parecer morto no meio de uma volta silenciosa.
      const energia = (config.energia * 0.35 + forca * 1.5) * atividade
      for (const [i, dir] of raios.entries()) {
        const fase = (fases[i] ?? 0) + tempo * (1.1 + (i % 5) * 0.23)
        // Nunca some por completo: raio que zera pisca, e piscar num objeto
        // que fica na tela o dia todo cansa.
        const alcance = 1.05 + (0.35 + Math.sin(fase) * 0.35) * energia * 1.5

        const dentro = projetar({
          x: dir.x * 0.55,
          y: dir.y * 0.55,
          z: dir.z * 0.55,
        })
        const fora = projetar({
          x: dir.x * alcance,
          y: dir.y * alcance,
          z: dir.z * alcance,
        })

        const gradiente = ctx.createLinearGradient(
          dentro.x,
          dentro.y,
          fora.x,
          fora.y,
        )
        const opacidade = (0.16 + energia * 0.4) * fora.f
        gradiente.addColorStop(
          0,
          `rgba(${String(cor[0])}, ${String(cor[1])}, ${String(cor[2])}, ${String(opacidade)})`,
        )
        gradiente.addColorStop(
          0.55,
          `rgba(${String(brasa[0])}, ${String(brasa[1])}, ${String(brasa[2])}, ${String(opacidade * 0.6)})`,
        )
        gradiente.addColorStop(
          1,
          `rgba(${String(carmim[0])}, ${String(carmim[1])}, ${String(carmim[2])}, 0)`,
        )

        ctx.beginPath()
        ctx.lineCap = 'round'
        ctx.lineWidth = 1 + fora.f * 2.2
        ctx.strokeStyle = gradiente
        ctx.moveTo(dentro.x, dentro.y)
        ctx.lineTo(fora.x, fora.y)
        ctx.stroke()
      }

      // --- partículas -------------------------------------------------------
      // A esfera não só brilha mais: ela **infla e se contrai**, com uma onda
      // percorrendo-a de polo a polo. É o que transforma "bolha luminosa" em
      // "coisa que responde ao som" — o Jose pediu que refletisse a onda, e
      // uma onda que atravessa o corpo é o que se vê num alto-falante.
      const inflado = 1 + forca * 0.34
      for (const ponto of pontos) {
        const onda =
          1 + Math.sin(ponto.y * 5.2 - tempo * 6) * 0.07 * (0.25 + forca)
        const escala = inflado * onda
        const p = projetar({
          x: ponto.x * escala,
          y: ponto.y * escala,
          z: ponto.z * escala,
        })
        // O que está atrás fica menor e mais fraco. É esse degradê que o olho
        // lê como volume — sem ele a esfera vira um disco pontilhado.
        const brilho = Math.pow(p.f, 3) * 0.5
        const tamanhoPonto = 0.5 + p.f * 1.5

        ctx.beginPath()
        ctx.arc(p.x, p.y, tamanhoPonto, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(${String(cor[0])}, ${String(cor[1])}, ${String(cor[2])}, ${String(brilho)})`
        ctx.fill()
      }

      // --- núcleo -----------------------------------------------------------
      // O pulso do núcleo também nasce da atividade: parado, ele fica firme.
      const pulso = 1 + Math.sin(tempo * 4) * 0.08 * atividade
      const raioNucleo = R * (0.38 + forca * 0.32) * pulso
      const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, raioNucleo)
      halo.addColorStop(0, 'rgba(255, 248, 232, 0.95)')
      halo.addColorStop(
        0.18,
        `rgba(${String(cor[0])}, ${String(cor[1])}, ${String(cor[2])}, 0.75)`,
      )
      halo.addColorStop(
        0.45,
        `rgba(${String(brasa[0])}, ${String(brasa[1])}, ${String(brasa[2])}, 0.3)`,
      )
      halo.addColorStop(
        1,
        `rgba(${String(carmim[0])}, ${String(carmim[1])}, ${String(carmim[2])}, 0)`,
      )
      ctx.beginPath()
      ctx.arc(cx, cy, raioNucleo, 0, Math.PI * 2)
      ctx.fillStyle = halo
      ctx.fill()

      ctx.globalCompositeOperation = 'source-over'

      // Com movimento reduzido, um quadro basta — a forma inteira está nele.
      if (!reduzido) quadro = requestAnimationFrame(desenhar)
    }

    quadro = requestAnimationFrame(desenhar)

    return () => {
      cancelAnimationFrame(quadro)
      observador.disconnect()
    }
  }, [reduzido, visivel, pausado, fpsMaximo])

  return (
    <div
      className={cn('relative select-none', className)}
      style={{ width: tamanho, height: tamanho }}
      role="img"
      aria-label={`Estado do agente: ${ESTADOS[estado].rotulo.toLowerCase()}`}
    >
      <canvas ref={canvasRef} className="h-full w-full" aria-hidden="true" />
      <AnelDeHud estado={estado} nivel={nivel} confianca={confianca} />
    </div>
  )
}

const CENTRO = 200
const RAIO_ARCO = 186

/**
 * A instrumentação em volta do Core.
 *
 * O canvas dá o volume; isto dá a **escala**. Foi o que o Jose pediu ao dizer
 * para combinar o efeito novo com o antigo, e a divisão faz sentido: o núcleo
 * é o objeto, o anel é o mostrador. Um sozinho vira enfeite bonito sem
 * informação; o outro sozinho vira painel sem alma.
 *
 * Fica em SVG mesmo estando sobre canvas: texto e traço fino em SVG saem
 * nítidos em qualquer densidade de tela, e aqui não há profundidade a simular.
 */
function AnelDeHud({
  estado,
  nivel,
  confianca,
}: {
  estado: EstadoDoReator
  nivel: number
  confianca: number | undefined
}): React.JSX.Element {
  const escutando = estado === 'ouvindo'
  const parado = estado === 'parado'
  const forca = Math.min(Math.max(nivel, 0), 1)
  const cor = `var(${ESTADOS[estado].token})`

  const tracos = Array.from({ length: 90 }, (_, i) => {
    const angulo = (i / 90) * Math.PI * 2 - Math.PI / 2
    const marcado = i % 9 === 0
    const comprimento = marcado ? 11 : 5
    return {
      chave: i,
      x1: CENTRO + Math.cos(angulo) * 168,
      y1: CENTRO + Math.sin(angulo) * 168,
      x2: CENTRO + Math.cos(angulo) * (168 + comprimento),
      y2: CENTRO + Math.sin(angulo) * (168 + comprimento),
      marcado,
    }
  })

  return (
    <svg
      viewBox="0 0 400 400"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      {/* Graduação externa, girando devagar. */}
      <g
        className="anima-girar giro-centro"
        style={{ ['--giro' as string]: '150s' }}
      >
        {tracos.map((traco) => (
          <line
            key={traco.chave}
            x1={traco.x1}
            y1={traco.y1}
            x2={traco.x2}
            y2={traco.y2}
            stroke="var(--color-accent)"
            strokeWidth={traco.marcado ? 1.4 : 0.8}
            opacity={traco.marcado ? 0.4 : 0.18}
          />
        ))}
      </g>

      {/* Anel segmentado, ao contrário. A contrarrotação é o que faz o
          conjunto parecer maquinário e não um disco só. */}
      <circle
        cx={CENTRO}
        cy={CENTRO}
        r={158}
        fill="none"
        stroke="var(--color-accent-dim)"
        strokeWidth="2"
        strokeDasharray="22 14"
        className="anima-girar-inverso giro-centro"
        style={{
          ['--giro' as string]: '95s',
          animationPlayState: parado ? 'paused' : 'running',
        }}
      />

      {/* Trilho do arco. Diz que existe uma escala ali mesmo sem valor. */}
      <circle
        cx={CENTRO}
        cy={CENTRO}
        r={RAIO_ARCO}
        fill="none"
        stroke="var(--color-surface-muted)"
        strokeWidth="5"
      />

      {/* Escutando, o arco vira medidor de voz: engorda e acende com o que
          entra pelo microfone. Confiança não existe ainda nesse instante, e
          mostrar a da volta anterior seria a interface mentindo. */}
      {escutando ? (
        <circle
          cx={CENTRO}
          cy={CENTRO}
          r={RAIO_ARCO}
          fill="none"
          stroke={cor}
          strokeWidth={2 + forca * 11}
          opacity={0.3 + forca * 0.7}
          style={{
            transition: 'stroke-width 160ms ease-out, opacity 160ms ease-out',
          }}
        />
      ) : (
        confianca !== undefined && (
          <circle
            cx={CENTRO}
            cy={CENTRO}
            r={RAIO_ARCO}
            fill="none"
            stroke={cor}
            strokeWidth="5"
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray={`${String(confianca)} 1`}
            transform={`rotate(-90 ${String(CENTRO)} ${String(CENTRO)})`}
            style={{
              transition:
                'stroke-dasharray var(--duracao-estado) var(--curva-saida), stroke var(--duracao-estado) linear',
            }}
          />
        )
      )}
    </svg>
  )
}
