import { cn } from '../cn.js'

/**
 * A moldura de um bloco do HUD.
 *
 * Cantoneiras nos quatro cantos em vez de borda inteira: é o que distingue um
 * painel de instrumento de um cartão de site. A borda existe, mas fraca — quem
 * desenha o retângulo na percepção são os cantos.
 *
 * As cantoneiras acendem no `hover` e no `focus-within`. Não é decoração: com
 * seis blocos na tela, saber qual deles vai receber o teclado importa, e o
 * anel de foco sozinho fica pequeno demais para ler de relance.
 */
export function PainelHud({
  titulo,
  descricao,
  acao,
  atraso = 0,
  className,
  children,
}: {
  titulo: string
  descricao?: string
  /** Canto superior direito: contagem, estado, botão pequeno. */
  acao?: React.ReactNode
  /** Escalona a entrada. A skill pede 30–50ms entre itens. */
  atraso?: number
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section
      className={cn(
        'anima-entrar group backdrop-blur-sm relative border border-border bg-surface/70 p-4',
        'transition-colors duration-200 focus-within:border-border-strong hover:border-border-strong',
        className,
      )}
      style={{ ['--atraso' as string]: `${String(atraso)}ms` }}
    >
      <Cantoneiras />

      <header className="mb-3 flex items-baseline gap-3">
        <h2 className="rotulo-hud text-accent">{titulo}</h2>
        {acao !== undefined && <div className="ml-auto">{acao}</div>}
      </header>

      {descricao !== undefined && (
        <p className="mb-3 text-xs text-muted-foreground">{descricao}</p>
      )}

      {children}
    </section>
  )
}

/** Os quatro cantos em L. Puramente visual — fora da árvore de acessibilidade. */
function Cantoneiras(): React.JSX.Element {
  const comum =
    'pointer-events-none absolute h-3 w-3 border-accent-dim transition-all duration-200 group-hover:border-accent group-focus-within:border-accent'

  return (
    <span aria-hidden="true">
      <span className={cn(comum, '-top-px -left-px border-t border-l')} />
      <span className={cn(comum, '-top-px -right-px border-t border-r')} />
      <span className={cn(comum, '-bottom-px -left-px border-b border-l')} />
      <span className={cn(comum, '-right-px -bottom-px border-r border-b')} />
    </span>
  )
}

/**
 * Rótulo e valor numa linha, como leitura de instrumento.
 *
 * Valor sempre em mono com `tabular-nums`: latência e percentual mudam ao
 * vivo, e em fonte proporcional a linha inteira dança a cada atualização.
 */
export function LeituraHud({
  rotulo,
  valor,
  destaque,
  className,
}: {
  rotulo: string
  valor: string
  destaque?: string | undefined
  className?: string
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex items-baseline justify-between gap-3 border-b border-border/60 py-1 last:border-b-0',
        className,
      )}
    >
      <dt className="rotulo-hud">{rotulo}</dt>
      <dd
        className={cn('text-xs', destaque ?? 'text-foreground')}
        data-numerico
      >
        {valor}
      </dd>
    </div>
  )
}
