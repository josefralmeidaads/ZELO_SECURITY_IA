import type { Resposta } from './use-notificacoes.js'

/**
 * O que aconteceu com o clique, **no próprio cartão**: "salvando…", a
 * confirmação da API ou o erro. Antes a resposta ia para o alto da lista, e
 * com a lista rolada parecia que o botão não fazia nada.
 */
export function SituacaoDoEnvio({
  estado,
}: {
  estado: 'salvando' | Resposta | undefined
}): React.JSX.Element | null {
  if (estado === undefined) return null
  if (estado === 'salvando') {
    return (
      <p
        role="status"
        aria-live="polite"
        className="flex items-center gap-2 text-xs text-muted-foreground"
      >
        <span
          aria-hidden
          className="animate-spin h-3 w-3 shrink-0 rounded-full border-2 border-accent-dim border-t-accent"
        />
        salvando…
      </p>
    )
  }
  return (
    <p
      role="status"
      aria-live="polite"
      className={`text-xs ${estado.ok ? 'text-state-ok' : 'text-state-warn'}`}
    >
      {estado.ok ? '✓ ' : ''}
      {estado.mensagem}
    </p>
  )
}
