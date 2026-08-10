import { cn } from './cn.js'

export type EstadoDeEscuta = 'parado' | 'ouvindo' | 'transcrevendo'

const ROTULO: Record<EstadoDeEscuta, string> = {
  parado: 'em espera',
  ouvindo: 'ESCUTANDO',
  transcrevendo: 'transcrevendo',
}

/**
 * Feedback de que o wake word disparou.
 *
 * packages/ui/CLAUDE.md: `prefers-reduced-motion` é respeitado, mas **o
 * indicador permanece visível** — a pulsação é enfeite, a presença é
 * informação funcional. Por isso o estado também tem rótulo e mudança de cor,
 * e não só animação.
 */
export function IndicadorDeEscuta({
  estado,
  confianca,
  className,
}: {
  estado: EstadoDeEscuta
  confianca?: number
  className?: string
}): React.JSX.Element {
  const ativo = estado !== 'parado'

  return (
    <span
      className={cn(
        'font-medium tracking-wide flex items-center gap-2 text-2xs',
        ativo ? 'text-accent' : 'text-muted-foreground',
        className,
      )}
      aria-live="polite"
    >
      <span className="relative flex h-2 w-2">
        {estado === 'ouvindo' && (
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent opacity-75" />
        )}
        <span
          className={cn(
            'relative inline-flex h-2 w-2 rounded-full',
            ativo ? 'bg-accent' : 'bg-border-strong',
          )}
        />
      </span>
      {ROTULO[estado]}
      {confianca !== undefined && estado === 'ouvindo' && (
        <span className="text-muted-foreground" data-numerico>
          {confianca.toFixed(2)}
        </span>
      )}
    </span>
  )
}
