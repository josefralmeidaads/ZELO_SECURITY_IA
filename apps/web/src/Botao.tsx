/** O botão do painel — o mesmo em toda camada. */
export function Botao({
  children,
  aoClicar,
  desligado = false,
}: {
  children: React.ReactNode
  aoClicar: () => void
  desligado?: boolean
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={aoClicar}
      disabled={desligado}
      className="rotulo-hud cursor-pointer border border-accent-dim px-3 py-1.5 text-accent transition-colors duration-150 hover:border-accent disabled:cursor-wait disabled:opacity-60"
    >
      {children}
    </button>
  )
}
