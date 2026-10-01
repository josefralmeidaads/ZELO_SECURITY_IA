import type { FatoPessoal } from '@zelo/contracts'

import { cn } from './cn.js'

const ORIGEM: Record<FatoPessoal['origem'], string> = {
  dito: 'você disse',
  inferido: 'ele deduziu',
  importado: 'importado',
}

function data(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR')
}

/**
 * Os fatos guardados, com origem, data, sensibilidade e ação de esquecer.
 *
 * `apps/web/CLAUDE.md`: "ação de **esquecer**, direta e sem fricção — esquecer
 * é remover de verdade, não desativar" e "destaque visual para fatos de
 * sensibilidade alta".
 *
 * A origem aparece porque um fato **inferido** pode estar errado, e distinguir
 * "eu disse isso" de "ele deduziu isso" é o que faz a pessoa saber o que vale
 * a pena corrigir.
 */
export function ListaDeMemoria({
  fatos,
  aoEsquecer,
  className,
}: {
  fatos: readonly FatoPessoal[]
  aoEsquecer: (fato: FatoPessoal) => void
  className?: string
}): React.JSX.Element {
  if (fatos.length === 0) {
    return (
      <p className={cn('text-xs text-muted-foreground', className)}>
        Ele ainda não sabe nada sobre você.
      </p>
    )
  }

  return (
    <ul className={cn('flex flex-col gap-1.5', className)}>
      {fatos.map((fato) => {
        const alta = fato.sensibilidade === 'alta'
        return (
          <li
            key={fato.id}
            className={cn(
              'flex items-start gap-3 border border-l-2 bg-surface-muted/50 px-3 py-2 transition-colors duration-150 hover:border-border-strong',
              alta
                ? 'border-state-error/40 border-l-state-error'
                : 'border-border border-l-accent-dim',
            )}
          >
            <div className="flex-1">
              <p className="text-sm">{fato.texto}</p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-2xs text-muted-foreground">
                <span
                  className={cn(
                    'font-semibold tracking-wide',
                    alta ? 'text-state-error' : 'text-muted-foreground',
                  )}
                >
                  {fato.sensibilidade.toUpperCase()}
                </span>
                <span>{ORIGEM[fato.origem]}</span>
                <span data-numerico>{data(fato.registradoEm)}</span>
              </p>
            </div>

            {/* Sem confirmação em dois passos: "sem fricção" é requisito, e
                esquecer é a ação que o usuário tem menos motivo para lamentar. */}
            <button
              type="button"
              onClick={() => {
                aoEsquecer(fato)
              }}
              className="rotulo-hud cursor-pointer border border-border-strong px-2 py-1 transition-colors duration-150 hover:border-state-error hover:text-state-error"
              aria-label={`Esquecer: ${fato.texto}`}
            >
              esquecer
            </button>
          </li>
        )
      })}
    </ul>
  )
}
