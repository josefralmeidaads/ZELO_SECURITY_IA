import { cn } from '../cn.js'
import { CampoDeBrasas } from './particulas.js'
import { useMovimentoReduzido } from './use-movimento.js'
import { deslocamento, useParallax } from './use-parallax.js'

/**
 * O fundo vivo do painel: grade, brasas, varredura e vinheta.
 *
 * Tudo aqui é `aria-hidden` e `pointer-events-none`. É atmosfera — se um leitor
 * de tela anunciasse qualquer coisa daqui, seria ruído puro entre o conteúdo.
 *
 * As camadas se movem em velocidades diferentes com o mouse. É o mesmo efeito
 * que o vídeo produz com desfoque entre os anéis: profundidade sem 3D de
 * verdade, e sem custo de GPU além de dois `translate3d`.
 */
export function AmbienteHud({
  intensidade = 0.3,
  className,
}: {
  /** 0 a 1 — quantas brasas. O estado do agente decide. */
  intensidade?: number
  className?: string
}): React.JSX.Element {
  const parallax = useParallax()
  const reduzido = useMovimentoReduzido()

  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none fixed inset-0 overflow-hidden',
        className,
      )}
    >
      {/* Grade em perspectiva, a camada mais funda: mal se vê, e é ela que
          impede o preto de parecer um vazio chapado. */}
      <div
        className="ease-out absolute -inset-24 opacity-[0.35] transition-transform duration-500"
        style={{
          ...deslocamento(parallax, 0.25),
          backgroundImage:
            'linear-gradient(var(--color-border) 1px, transparent 1px), linear-gradient(90deg, var(--color-border) 1px, transparent 1px)',
          backgroundSize: '72px 72px',
          maskImage:
            'radial-gradient(ellipse 70% 55% at 50% 45%, black 10%, transparent 75%)',
        }}
      />

      {/* Brasas: camada do meio. */}
      <div
        className="ease-out absolute inset-0 transition-transform duration-500"
        style={deslocamento(parallax, 0.55)}
      >
        <CampoDeBrasas intensidade={intensidade} />
      </div>

      {/* Vinheta quente. Fixa: vinheta que anda com o mouse denuncia o truque. */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 60% at 50% 45%, transparent 35%, rgb(10 8 6 / 0.85) 100%)',
        }}
      />

      {/* Varredura descendo pela tela. Lenta e quase invisível — a 5% ela
          registra como cintilação de tubo, não como faixa passando. */}
      {!reduzido && (
        <div
          className="anima-scanline absolute inset-x-0 h-32 opacity-[0.05]"
          style={{
            background:
              'linear-gradient(to bottom, transparent, var(--color-ember), transparent)',
            animation: 'hud-scanline 9s linear infinite',
          }}
        />
      )}

      {/* Linhas horizontais finíssimas, o "tubo" do HUD. */}
      <div
        className="absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage:
            'repeating-linear-gradient(to bottom, rgb(255 138 30 / 0.035) 0px, rgb(255 138 30 / 0.035) 1px, transparent 1px, transparent 3px)',
        }}
      />
    </div>
  )
}
