import type { VozAtiva } from '@iron/contracts'

import { cn } from './cn.js'

/**
 * Qual voz está ativa — sempre visível, nunca colapsa em ícone.
 *
 * apps/web/CLAUDE.md: "O objetivo é tornar impossível gravar uma demo sem
 * perceber que a voz privada está ativa."
 *
 * D8: exibe também a variável e o valor lido, e **não** oferece troca. Trocar
 * a voz exige um ato deliberado fora da aplicação; um dropdown aqui destruiria
 * a salvaguarda inteira.
 */
export function BadgeDeVoz({
  voz,
  className,
}: {
  voz: VozAtiva | undefined
  className?: string
}): React.JSX.Element {
  const privada = voz?.declarada === 'privada'

  // Declarada `publica` mas o pipeline carregou outra coisa: alguém subiu o
  // processo de voz com configuração diferente. É o caso que não pode passar
  // despercebido, então grita mais que o estado normal.
  const divergente =
    voz?.ativa !== undefined &&
    !privada &&
    !voz.ativa.toLowerCase().includes('piper')

  return (
    <span
      className={cn(
        'font-medium tracking-wide flex items-center gap-2 rounded-md px-2 py-1 text-2xs',
        privada || divergente
          ? 'bg-state-error/15 text-state-error ring-1 ring-state-error'
          : 'bg-surface-muted text-muted-foreground',
        className,
      )}
      title={
        voz === undefined
          ? 'Aguardando o pipeline de voz.'
          : `${voz.variavel}=${voz.valorLido}` +
            (voz.ativa === undefined
              ? ' · pipeline ainda não reportou'
              : ` · ativa: ${voz.ativa}`)
      }
    >
      <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 3v18M7 8v8M17 8v8M3 11v2M21 11v2"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
      {/* Rótulo textual sempre presente: nada depende só de cor. */}
      {voz === undefined
        ? 'VOZ —'
        : privada
          ? 'VOZ PRIVADA'
          : divergente
            ? 'VOZ DIVERGENTE'
            : 'VOZ PÚBLICA'}
    </span>
  )
}
