import type { EtapaMedida } from '@zelo/contracts'

import { cn } from './cn.js'

/**
 * Verde dentro do alvo, âmbar até o dobro, vermelho acima.
 *
 * A faixa do meio existe porque "estourou o alvo" e "estourou feio" pedem
 * reações diferentes: a primeira é para observar, a segunda é para agir.
 */
export function corDaLatencia(duracaoMs: number, alvoMs?: number): string {
  if (alvoMs === undefined) return 'text-muted-foreground'
  if (duracaoMs <= alvoMs) return 'text-state-ok'
  return duracaoMs > alvoMs * 2 ? 'text-state-error' : 'text-state-warn'
}

/**
 * As etapas de uma interação, em linha.
 *
 * Sem gráfico: a leitura que interessa é "qual etapa estourou o alvo", e para
 * isso o número colorido responde mais rápido que uma barra proporcional —
 * onde 40ms e 4ms viram o mesmo pixel.
 */
export function BarraDeEtapas({
  etapas,
  className,
}: {
  etapas: readonly EtapaMedida[]
  className?: string
}): React.JSX.Element | null {
  if (etapas.length === 0) return null

  return (
    <ul
      className={cn('flex flex-wrap items-center gap-x-4 gap-y-1', className)}
    >
      {etapas.map((etapa) => (
        <li key={etapa.nome} className="flex items-baseline gap-1.5">
          <span className="text-2xs text-muted-foreground">{etapa.nome}</span>
          <span
            className={cn(
              'text-2xs',
              corDaLatencia(etapa.duracaoMs, etapa.alvoMs),
            )}
            data-numerico
          >
            {etapa.duracaoMs}ms
          </span>
          {etapa.alvoMs !== undefined && (
            <span className="text-2xs text-muted-foreground/60" data-numerico>
              /{etapa.alvoMs}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
