import { cn } from '../cn.js'
import type { EstadoDoReator } from './reator.js'
import { useMovimentoReduzido } from './use-movimento.js'

/**
 * O que está acontecendo agora, em uma frase.
 *
 * Frase, e não giro: um spinner diz "espere"; "falando com a luz da sala" diz
 * **o que** está acontecendo, e é a diferença entre esperar no escuro e ver
 * progresso (`docs/briefing-ui-reacao.md` §2.1).
 *
 * Cada frase sai de um evento real do pipeline. Nenhuma é temporizada — texto
 * de atividade que anda sozinho mente na primeira vez que algo demora.
 */
const ATIVIDADE: Record<EstadoDoReator, string | undefined> = {
  parado: undefined,
  ouvindo: 'ouvindo você',
  transcrevendo: 'transcrevendo',
  pensando: 'pensando',
  falando: 'respondendo',
}

export function PilulaDeAtividade({
  estado,
  className,
}: {
  estado: EstadoDoReator
  className?: string
}): React.JSX.Element | null {
  const rotulo = ATIVIDADE[estado]
  if (rotulo === undefined) return null

  return (
    <div
      className={cn(
        'backdrop-blur-sm flex items-center gap-2.5 border border-accent-dim bg-background/70 px-4 py-2',
        'transition-opacity duration-200',
        className,
      )}
      role="status"
      aria-live="polite"
    >
      <Reticencias />
      <span className="rotulo-hud text-accent">{rotulo}</span>
    </div>
  )
}

/** Três pontos pulsando em sequência — o `· · ·` do vídeo de referência. */
function Reticencias(): React.JSX.Element {
  return (
    <span aria-hidden="true" className="flex items-center gap-1">
      {[0, 1, 2].map((posicao) => (
        <span
          key={posicao}
          className="inline-block h-1 w-1 rounded-full bg-accent"
          style={{
            animation: 'hud-respirar 1.1s ease-in-out infinite',
            animationDelay: `${String(posicao * 0.16)}s`,
          }}
        />
      ))}
    </span>
  )
}

/**
 * O que ele ouviu e o que ele está dizendo, abaixo do Core.
 *
 * **A fala aparece frase a frase, entrando desfocada e ganhando nitidez** — o
 * efeito do vídeo. A sincronia é real: cada frase chega do pipeline no
 * instante em que ele a enfileira para o Piper, que é a mesma fronteira que
 * decide o que sai pelo alto-falante.
 *
 * A frase mais recente é a que está sendo dita: fica nítida e clara. As
 * anteriores recuam — permanecem legíveis, mas param de disputar atenção.
 *
 * Com `prefers-reduced-motion`, tudo aparece nítido de uma vez. O desfoque é o
 * efeito; o texto é a informação, e ela nunca esteve no efeito.
 */
export function Legenda({
  ouviu,
  frases,
  className,
}: {
  ouviu: string | undefined
  frases: readonly string[]
  className?: string
}): React.JSX.Element | null {
  const reduzido = useMovimentoReduzido()

  if (ouviu === undefined && frases.length === 0) return null

  return (
    <div className={cn('max-w-2xl text-center', className)}>
      {ouviu !== undefined && (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          “{ouviu}”
        </p>
      )}

      {frases.map((frase, posicao) => {
        const atual = posicao === frases.length - 1
        return (
          <p
            key={`${String(posicao)}-${frase.slice(0, 24)}`}
            className={cn(
              'ease-out mt-2 text-base transition-all duration-500',
              atual ? 'text-foreground' : 'text-muted-foreground',
            )}
            style={
              reduzido || atual
                ? undefined
                : // As anteriores recuam de leve; nunca somem. Texto que sai da
                  // tela enquanto ele fala tira o contexto de quem chegou agora.
                  { filter: 'blur(0.4px)', opacity: 0.75 }
            }
          >
            {frase}
          </p>
        )
      })}
    </div>
  )
}
