import { useEffect } from 'react'

/**
 * Uma janela por cima do console — a foto da passagem que o push abre.
 *
 * A `Camada` do painel de sempre é do HUD (véu borrado, entrada animada); a
 * do console é opaca e parada (spec E5: nada de `backdrop-filter`, nada
 * animando). Fecha no botão e no Esc.
 */
export function Janela({
  titulo,
  aoFechar,
  children,
}: {
  titulo: string
  aoFechar: () => void
  children: React.ReactNode
}): React.JSX.Element {
  useEffect(() => {
    const aoTeclar = (evento: KeyboardEvent): void => {
      if (evento.key === 'Escape') aoFechar()
    }
    window.addEventListener('keydown', aoTeclar)
    return () => {
      window.removeEventListener('keydown', aoTeclar)
    }
  }, [aoFechar])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titulo}
      className="fixed inset-0 z-40 flex flex-col overflow-y-auto bg-background"
    >
      <header className="sticky top-0 flex items-center gap-3 border-b border-border bg-background px-4 py-3">
        <h2 className="font-semibold text-sm text-foreground">{titulo}</h2>
        <button
          type="button"
          onClick={aoFechar}
          className="rotulo-hud ml-auto cursor-pointer border border-border px-3 py-1.5 transition-colors duration-150 hover:border-accent"
        >
          fechar
        </button>
      </header>
      <div className="flex-1 p-4">{children}</div>
    </div>
  )
}
