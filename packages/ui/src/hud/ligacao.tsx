import { cn } from '../cn.js'
import type { EstadoDoReator } from './core.js'

/**
 * Os dois botões da conversa: o microfone e o de encerrar.
 *
 * Tirado do modo "ligação" do vídeo do Genos
 * (`docs/briefing-ui-instrumentos.md` §4). Só aparecem durante a volta —
 * botão de interromper com nada acontecendo é botão que não faz nada.
 *
 * **O vermelho cala ele de verdade.** Era a lacuna que eu tinha apontado no
 * briefing anterior e não construído: nada cancelava uma resposta em
 * andamento. Um agente de voz que não dá para interromper é irritante em uso
 * diário, e "espera ele terminar" não serve quando a resposta já saiu errada
 * na primeira frase.
 *
 * O de microfone é informativo por enquanto — ele mostra o nível entrando e
 * dá o par visual que a forma redonda pede. Mudo de verdade exige o pipeline
 * parar de capturar, e isso é outra conversa.
 */
export function BotoesDaLigacao({
  estado,
  nivel,
  aoCalar,
  className,
}: {
  estado: EstadoDoReator
  nivel: number
  aoCalar: () => void
  className?: string
}): React.JSX.Element | null {
  if (estado === 'parado') return null

  const falando = estado === 'falando'
  const forca = Math.min(Math.max(nivel, 0), 1)

  return (
    <div className={cn('flex items-center gap-5', className)}>
      {/* Microfone. O anel engorda com o que entra — é o mesmo dado do Core,
          na escala da mão. */}
      <span
        className="border-accent-dim bg-surface/60 relative flex h-12 w-12 items-center justify-center rounded-full border backdrop-blur-sm"
        aria-hidden="true"
      >
        <span
          className="border-accent absolute inset-0 rounded-full border"
          style={{
            opacity: 0.2 + forca * 0.8,
            transform: `scale(${String(1 + forca * 0.18)})`,
            transition: 'opacity 160ms ease-out, transform 160ms ease-out',
          }}
        />
        <svg width="18" height="18" viewBox="0 0 24 24" className="text-accent">
          <path
            d="M12 3v18M7 8v8M17 8v8M3 11v2M21 11v2"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            fill="none"
          />
        </svg>
      </span>

      <button
        type="button"
        onClick={aoCalar}
        disabled={!falando}
        title={
          falando
            ? 'Calar o agente agora'
            : 'Só dá para calar enquanto ele fala'
        }
        aria-label="Calar o agente"
        className={cn(
          'flex h-12 w-12 items-center justify-center rounded-full border transition-all duration-200',
          falando
            ? 'border-vermelho bg-vermelho/15 text-vermelho-claro hover:bg-vermelho/30 cursor-pointer hover:scale-105'
            : // Desabilitado com opacidade e cursor, e não escondido: um botão
              // que aparece e desaparece a cada frase seria pior que um
              // apagado no lugar certo.
              'border-border text-muted-foreground cursor-not-allowed opacity-40',
        )}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <rect
            x="6"
            y="6"
            width="12"
            height="12"
            rx="1.5"
            fill="currentColor"
          />
        </svg>
      </button>
    </div>
  )
}
