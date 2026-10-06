import { cn } from '../cn.js'

/**
 * Um bloco da moldura de instrumentos.
 *
 * Sem parágrafo por dentro, e a regra é dura: **ao redor do Core só entra o
 * que se lê sem ler** (`docs/briefing-ui-instrumentos.md` §3). Gráfico, barra e
 * número se leem de relance e não disputam o centro; texto corrido obriga a
 * parar, e foi por isso que a primeira tentativa de colunas laterais falhou.
 *
 * Histórico, memória e frases continuam em camada — eles são texto.
 */
export function Instrumento({
  rotulo,
  className,
  children,
}: {
  rotulo: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section
      className={cn(
        'border-border bg-surface/40 border px-3 py-2 backdrop-blur-sm',
        className,
      )}
    >
      <h3 className="rotulo-hud mb-1.5">{rotulo}</h3>
      {children}
    </section>
  )
}

/** O traço que substitui um número que não existe. Nunca zero. */
const AUSENTE = '—'

/**
 * Um medidor circular, como os do vídeo de referência.
 *
 * `valor` ausente desenha o anel vazio e mostra `—`. Zero seria uma medição, e
 * uma medição falsa é pior que a ausência dela — a máquina sem NVIDIA não tem
 * GPU em 0%, ela não tem GPU.
 */
export function Mostrador({
  rotulo,
  valor,
  alerta = 85,
}: {
  rotulo: string
  valor: number | undefined
  /** Acima disto o anel vira aviso. */
  alerta?: number
}): React.JSX.Element {
  const fracao = valor === undefined ? 0 : Math.min(Math.max(valor, 0), 100) / 100
  const perto = valor !== undefined && valor >= alerta
  const circunferencia = 2 * Math.PI * 15

  return (
    <div className="flex flex-col items-center gap-1">
      <svg viewBox="0 0 36 36" className="h-11 w-11 -rotate-90">
        <circle
          cx="18"
          cy="18"
          r="15"
          fill="none"
          stroke="var(--color-surface-muted)"
          strokeWidth="3"
        />
        <circle
          cx="18"
          cy="18"
          r="15"
          fill="none"
          stroke={perto ? 'var(--color-state-warn)' : 'var(--color-accent)'}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={`${String(fracao * circunferencia)} ${String(circunferencia)}`}
          style={{ transition: 'stroke-dasharray 400ms ease-out' }}
        />
      </svg>
      <span
        className={cn('text-2xs', perto ? 'text-state-warn' : 'text-foreground')}
        data-numerico
      >
        {valor === undefined ? AUSENTE : `${valor.toFixed(0)}%`}
      </span>
      <span className="rotulo-hud">{rotulo}</span>
    </div>
  )
}

/** Barra horizontal com o valor à direita. */
export function Barra({
  rotulo,
  fracao,
  texto,
}: {
  rotulo: string
  /** 0 a 1. Ausente desenha o trilho vazio. */
  fracao: number | undefined
  texto?: string
}): React.JSX.Element {
  const cheio = Math.min(Math.max(fracao ?? 0, 0), 1)

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="rotulo-hud">{rotulo}</span>
        <span className="text-accent text-2xs" data-numerico>
          {texto ?? (fracao === undefined ? AUSENTE : `${(cheio * 100).toFixed(0)}%`)}
        </span>
      </div>
      <div className="bg-surface-muted h-1.5 w-full">
        <div
          className="bg-accent h-full"
          style={{
            width: `${String(cheio * 100)}%`,
            transition: 'width 400ms ease-out',
          }}
        />
      </div>
    </div>
  )
}

/**
 * Histórico curto do nível de voz, como forma de onda.
 *
 * Barras espelhadas em torno do meio: é assim que se lê áudio, e um gráfico de
 * área para cima leria como "quantidade", não como som.
 */
export function FormaDeOnda({
  amostras,
  ativo,
}: {
  amostras: readonly number[]
  ativo: boolean
}): React.JSX.Element {
  return (
    <div
      className="flex h-10 items-center justify-between gap-px"
      aria-hidden="true"
    >
      {amostras.map((amostra, posicao) => (
        <span
          key={posicao}
          className={cn(
            'w-full',
            ativo ? 'bg-accent' : 'bg-border-strong',
            'transition-[height,background-color] duration-150 ease-out',
          )}
          // Piso de 2px: barra de altura zero some, e a onda vira um traço
          // interrompido em vez de silêncio.
          style={{ height: `${String(Math.max(2, amostra * 40))}px` }}
        />
      ))}
    </div>
  )
}

/** Uma linha de estado: ponto colorido, nome e valor. */
export function LinhaDeEstado({
  nome,
  valor,
  estado = 'ok',
}: {
  nome: string
  valor: string
  estado?: 'ok' | 'aviso' | 'ausente'
}): React.JSX.Element {
  const cor =
    estado === 'ok'
      ? 'bg-state-ok'
      : estado === 'aviso'
        ? 'bg-state-warn'
        : 'bg-border-strong'

  return (
    <div className="flex items-center gap-2 py-0.5">
      {/* O ponto é reforço; quem carrega a informação é o texto ao lado. */}
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', cor)} />
      <span className="rotulo-hud truncate">{nome}</span>
      <span
        className="text-muted-foreground ml-auto shrink-0 text-2xs"
        data-numerico
      >
        {valor}
      </span>
    </div>
  )
}
