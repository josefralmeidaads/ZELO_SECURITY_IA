import { cn } from '../cn.js'

export type EstadoDoReator =
  'parado' | 'ouvindo' | 'transcrevendo' | 'pensando' | 'falando'

/**
 * O que cada estado faz no reator.
 *
 * A cor **é** o estado, e o rótulo repete a mesma informação em texto — nada
 * aqui depende só de cor (packages/ui/CLAUDE.md).
 */
const ESTADOS: Record<
  EstadoDoReator,
  {
    rotulo: string
    cor: string
    /** Período da respiração do núcleo. Mais curto = mais urgente. */
    pulso: string
    /** Volta completa da varredura. */
    varredura: string
    /** Densidade do campo de brasas que o pai deve usar. */
    brasas: number
  }
> = {
  parado: {
    rotulo: 'EM ESPERA',
    cor: 'var(--color-accent-dim)',
    pulso: '4s',
    varredura: '14s',
    brasas: 0.18,
  },
  ouvindo: {
    rotulo: 'ESCUTANDO',
    cor: 'var(--color-core)',
    pulso: '1.1s',
    varredura: '2.4s',
    brasas: 0.85,
  },
  transcrevendo: {
    rotulo: 'TRANSCREVENDO',
    cor: 'var(--color-accent)',
    pulso: '1.8s',
    varredura: '1.2s',
    brasas: 0.6,
  },
  pensando: {
    rotulo: 'PROCESSANDO',
    cor: 'var(--color-vermelho)',
    pulso: '0.9s',
    varredura: '0.8s',
    brasas: 0.7,
  },
  falando: {
    rotulo: 'RESPONDENDO',
    cor: 'var(--color-ember)',
    pulso: '1.4s',
    varredura: '5s',
    brasas: 1,
  },
}

export function brasasDoEstado(estado: EstadoDoReator): number {
  return ESTADOS[estado].brasas
}

export function rotuloDoEstado(estado: EstadoDoReator): string {
  return ESTADOS[estado].rotulo
}

const CENTRO = 200
const RAIO_CONFIANCA = 150

/** Marcações radiais de um anel: `quantidade` traços em volta do centro. */
function Graduacao({
  raio,
  quantidade,
  comprimento,
  largura,
  cor,
  opacidade,
  destacarCada,
}: {
  raio: number
  quantidade: number
  comprimento: number
  largura: number
  cor: string
  opacidade: number
  destacarCada?: number
}): React.JSX.Element {
  const tracos = Array.from({ length: quantidade }, (_, i) => {
    const angulo = (i / quantidade) * Math.PI * 2 - Math.PI / 2
    const destacado = destacarCada !== undefined && i % destacarCada === 0
    const tamanho = destacado ? comprimento * 2 : comprimento
    return {
      chave: i,
      x1: CENTRO + Math.cos(angulo) * raio,
      y1: CENTRO + Math.sin(angulo) * raio,
      x2: CENTRO + Math.cos(angulo) * (raio + tamanho),
      y2: CENTRO + Math.sin(angulo) * (raio + tamanho),
      destacado,
    }
  })

  return (
    <g>
      {tracos.map((traco) => (
        <line
          key={traco.chave}
          x1={traco.x1}
          y1={traco.y1}
          x2={traco.x2}
          y2={traco.y2}
          stroke={cor}
          strokeWidth={traco.destacado ? largura * 1.6 : largura}
          opacity={traco.destacado ? opacidade * 1.6 : opacidade}
        />
      ))}
    </g>
  )
}

/** Arco em coordenadas polares. `fracao` de 0 a 1 a partir do topo. */
function arco(raio: number, fracao: number): string {
  const limite = Math.min(Math.max(fracao, 0), 0.9999)
  const angulo = limite * Math.PI * 2 - Math.PI / 2
  const x = CENTRO + Math.cos(angulo) * raio
  const y = CENTRO + Math.sin(angulo) * raio
  const maior = limite > 0.5 ? 1 : 0
  return `M ${String(CENTRO)} ${String(CENTRO - raio)} A ${String(raio)} ${String(raio)} 0 ${String(maior)} 1 ${String(x)} ${String(y)}`
}

/**
 * O reator — o centro do painel e a resposta a "ele está me ouvindo?".
 *
 * Direção visual em `docs/briefing-ui-jarvis.md`: anéis concêntricos com
 * graduação radial, arco de confiança, varredura de radar e núcleo quente,
 * tudo derivado do vídeo em `UI/UX/`.
 *
 * **Por que ele é o maior elemento da tela.** Num agente de voz, o estado da
 * escuta é a informação mais importante que existe — e no painel anterior ela
 * era uma pílula de 11px no canto. Aqui dá para ler do outro lado da sala.
 *
 * **O arco preenchido é a confiança do STT.** Hoje ela é um `0.42` cinza que
 * ninguém lê; como arco, "veio fraca" é percepção, não leitura.
 *
 * Todo o movimento vem de classes de animação em `tokens.css`, que
 * `prefers-reduced-motion` desliga em bloco. O que sobra — cor, rótulo e o
 * tamanho do arco — carrega a informação inteira.
 */
export function Reator({
  estado,
  confianca,
  nivel = 0,
  tamanho = 'min(74vh, 720px)',
  className,
}: {
  estado: EstadoDoReator
  /** 0 a 1. Preenche o arco externo — só depois que a transcrição existe. */
  confianca?: number | undefined
  /** 0 a 1. Nível do microfone agora. Move o anel enquanto ele escuta. */
  nivel?: number
  /** Qualquer comprimento CSS. O Core acompanha a viewport, não um número fixo. */
  tamanho?: string
  className?: string
}): React.JSX.Element {
  const config = ESTADOS[estado]
  const ativo = estado !== 'parado'
  const fracao = confianca ?? 0

  // **Enquanto ele escuta, confiança ainda não existe.** Mostrar a da volta
  // anterior era a interface mentindo: um arco branco parado em 43% enquanto o
  // usuário fala. Escutando, o anel passa a refletir o único dado real desse
  // instante — o quanto o microfone está captando.
  const escutando = estado === 'ouvindo'
  const forca = Math.min(Math.max(nivel, 0), 1)

  return (
    <div
      className={cn('relative select-none', className)}
      style={{ width: tamanho, height: tamanho }}
      role="img"
      aria-label={`Estado do agente: ${config.rotulo.toLowerCase()}${
        confianca === undefined
          ? ''
          : `, confiança da transcrição ${(fracao * 100).toFixed(0)}%`
      }`}
    >
      <svg
        viewBox="0 0 400 400"
        className="h-full w-full overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="reator-nucleo">
            <stop offset="0%" stopColor={config.cor} stopOpacity="1" />
            <stop
              offset="32%"
              stopColor="var(--color-ember)"
              stopOpacity="0.75"
            />
            <stop
              offset="62%"
              stopColor="var(--color-vermelho)"
              stopOpacity="0.45"
            />
            <stop
              offset="100%"
              stopColor="var(--color-vermelho)"
              stopOpacity="0"
            />
          </radialGradient>

          {/* A varredura é um gradiente que some ao longo do próprio arco —
              é isso que dá a leitura de "rastro" em vez de "ponteiro". */}
          <linearGradient id="reator-varredura" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0" />
            <stop
              offset="100%"
              stopColor="var(--color-accent)"
              stopOpacity="0.55"
            />
          </linearGradient>

          <filter
            id="reator-brilho"
            x="-60%"
            y="-60%"
            width="220%"
            height="220%"
          >
            <feGaussianBlur stdDeviation="7" result="borrado" />
            <feMerge>
              <feMergeNode in="borrado" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Retícula de fundo: as linhas em perspectiva do vídeo. */}
        <g
          opacity="0.16"
          className="anima-girar giro-centro"
          style={{ ['--giro' as string]: '240s' }}
        >
          {[0, 30, 60, 90, 120, 150].map((grau) => (
            <line
              key={grau}
              x1={CENTRO - 190}
              y1={CENTRO}
              x2={CENTRO + 190}
              y2={CENTRO}
              stroke="var(--color-border-strong)"
              strokeWidth="0.5"
              transform={`rotate(${String(grau)} ${String(CENTRO)} ${String(CENTRO)})`}
            />
          ))}
          {[60, 110, 160].map((raio) => (
            <circle
              key={raio}
              cx={CENTRO}
              cy={CENTRO}
              r={raio}
              fill="none"
              stroke="var(--color-border-strong)"
              strokeWidth="0.5"
            />
          ))}
        </g>

        {/* Anel externo de graduação — o mais lento. */}
        <g
          className="anima-girar giro-centro"
          style={{ ['--giro' as string]: '120s' }}
        >
          <Graduacao
            raio={178}
            quantidade={90}
            comprimento={5}
            largura={1}
            cor="var(--color-accent)"
            opacidade={0.28}
            destacarCada={9}
          />
        </g>

        {/* Anel segmentado, girando ao contrário: é a contrarrotação que faz
            o conjunto parecer maquinário e não um só disco. */}
        <circle
          cx={CENTRO}
          cy={CENTRO}
          r={166}
          fill="none"
          stroke="var(--color-accent)"
          strokeOpacity="0.45"
          strokeWidth="3"
          strokeDasharray="26 12"
          strokeLinecap="butt"
          className="anima-girar-inverso giro-centro"
          style={{ ['--giro' as string]: '80s' }}
        />

        {/* Trilho do arco. Sempre visível: é ele que diz que existe uma
            escala ali, mesmo quando o valor ainda não chegou. */}
        <circle
          cx={CENTRO}
          cy={CENTRO}
          r={RAIO_CONFIANCA}
          fill="none"
          stroke="var(--color-surface-muted)"
          strokeWidth="7"
        />

        {/* Medidor de voz: o anel engorda e acende com o que entra pelo
            microfone. `stroke-width` e `opacity` transicionam de verdade em
            SVG, então os 150ms entre uma leitura e outra viram movimento
            contínuo em vez de degraus. */}
        {escutando && (
          <>
            <circle
              cx={CENTRO}
              cy={CENTRO}
              r={RAIO_CONFIANCA}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth={2 + forca * 13}
              opacity={0.3 + forca * 0.7}
              filter="url(#reator-brilho)"
              style={{
                transition:
                  'stroke-width 160ms ease-out, opacity 160ms ease-out',
              }}
            />
            {/* Graduação que respira junto: o anel sozinho fica liso demais
                para se ler como medidor. */}
            <g
              className="giro-centro"
              style={{
                transform: `scale(${String(1 + forca * 0.05)})`,
                transition: 'transform 160ms ease-out',
              }}
            >
              <Graduacao
                raio={132}
                quantidade={72}
                comprimento={4 + forca * 9}
                largura={1.5}
                cor="var(--color-core)"
                opacidade={0.2 + forca * 0.6}
              />
            </g>
          </>
        )}

        {/* O arco de confiança. Transição no `d` não existe em SVG, então a
            animação vem do dasharray — que interpola. */}
        {!escutando && confianca !== undefined && (
          <circle
            cx={CENTRO}
            cy={CENTRO}
            r={RAIO_CONFIANCA}
            fill="none"
            stroke={config.cor}
            strokeWidth="7"
            strokeLinecap="round"
            pathLength={1}
            strokeDasharray={`${String(fracao)} 1`}
            transform={`rotate(-90 ${String(CENTRO)} ${String(CENTRO)})`}
            filter="url(#reator-brilho)"
            style={{
              transition:
                'stroke-dasharray var(--duracao-estado) var(--curva-saida), stroke var(--duracao-estado) linear',
            }}
          />
        )}

        {/* Varredura de radar. */}
        <g
          className="anima-varrer giro-centro"
          style={{ ['--varredura' as string]: config.varredura }}
        >
          <path
            d={arco(132, 0.22)}
            fill="none"
            stroke="url(#reator-varredura)"
            strokeWidth="10"
            strokeLinecap="round"
          />
        </g>

        {/* Anel médio com quebras. */}
        <circle
          cx={CENTRO}
          cy={CENTRO}
          r={118}
          fill="none"
          stroke="var(--color-accent-dim)"
          strokeWidth="1.5"
          strokeDasharray="60 30 14 30"
          className="anima-girar giro-centro"
          style={{ ['--giro' as string]: '45s' }}
        />

        {/* Graduação interna, contrária e mais rápida. */}
        <g
          className="anima-girar-inverso giro-centro"
          style={{ ['--giro' as string]: '30s' }}
        >
          <Graduacao
            raio={96}
            quantidade={48}
            comprimento={4}
            largura={1}
            cor="var(--color-vermelho)"
            opacidade={0.4}
            destacarCada={12}
          />
        </g>

        {/* Ondas saindo do centro — só quando ele fala. */}
        {estado === 'falando' &&
          [0, 0.8, 1.6].map((atraso) => (
            <circle
              key={atraso}
              cx={CENTRO}
              cy={CENTRO}
              r={70}
              fill="none"
              stroke="var(--color-vermelho)"
              strokeWidth="2"
              className="anima-onda giro-centro"
              style={{ animationDelay: `${String(atraso)}s` }}
            />
          ))}

        {/* Halo pulsante: o que anuncia atividade de longe. */}
        {ativo && (
          <circle
            cx={CENTRO}
            cy={CENTRO}
            r={62}
            fill="none"
            stroke={config.cor}
            strokeWidth="1.5"
            opacity="0.5"
            className="anima-pulsar giro-centro"
            style={{ ['--pulso' as string]: config.pulso }}
          />
        )}

        {/* Núcleo. */}
        <g
          className="anima-respirar giro-centro"
          style={{ animationDuration: config.pulso }}
        >
          <circle
            cx={CENTRO}
            cy={CENTRO}
            r={58}
            fill="url(#reator-nucleo)"
            style={{ transition: 'fill var(--duracao-estado) linear' }}
          />
          <circle
            cx={CENTRO}
            cy={CENTRO}
            r={13}
            fill={config.cor}
            filter="url(#reator-brilho)"
            style={{ transition: 'fill var(--duracao-estado) linear' }}
          />
        </g>

        {/* Satélites: três pontos em órbitas independentes. */}
        {[
          { raio: 150, giro: '18s', inverso: false },
          { raio: 118, giro: '26s', inverso: true },
          { raio: 178, giro: '34s', inverso: false },
        ].map((orbita) => (
          <g
            key={orbita.raio}
            className={cn(
              'giro-centro',
              orbita.inverso ? 'anima-girar-inverso' : 'anima-girar',
            )}
            style={{ ['--giro' as string]: orbita.giro }}
          >
            <circle
              cx={CENTRO}
              cy={CENTRO - orbita.raio}
              r={2.5}
              fill="var(--color-accent)"
              filter="url(#reator-brilho)"
            />
          </g>
        ))}
      </svg>
    </div>
  )
}
