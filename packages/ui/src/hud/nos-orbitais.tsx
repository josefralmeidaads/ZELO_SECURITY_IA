import { cn } from '../cn.js'

export interface NoOrbital {
  id: string
  rotulo: string
  /** Tecla que abre a camada. `1` a `9`. */
  atalho: string
  /** Contagem ou leitura curta, mostrada ao lado do rótulo. */
  leitura?: string | undefined
}

/**
 * Os pontos que orbitam o Core e abrem as camadas.
 *
 * Em círculo, e não numa barra ao lado: a hierarquia deste painel é radial
 * (`docs/briefing-ui-jarvis.md` §2), e uma barra de botões recriaria o layout
 * de colunas que este redesenho veio desfazer.
 *
 * Cada nó é um `<button>` de verdade, com rótulo textual e atalho anunciado —
 * um anel de alvos sem nome seria bonito e inoperável por teclado ou leitor de
 * tela. O ponto luminoso é reforço, nunca o portador da informação.
 *
 * Posicionar em círculo exige um contêiner quadrado e posicionado; use
 * `BarraOrbital` quando não houver espaço para o anel.
 */
export function AnelOrbital({
  nos,
  aoAbrir,
  raio = 47,
  className,
}: {
  nos: readonly NoOrbital[]
  aoAbrir: (id: string, origem?: { x: number; y: number }) => void
  /** Distância do centro, em porcentagem do contêiner. */
  raio?: number
  className?: string
}): React.JSX.Element {
  // `z-10`: o Core vem depois no DOM e é um quadrado posicionado maior que o
  // círculo que se vê. Sem isto, o canto dele cobria o nó que caísse ali — e
  // com sete nós, o da câmera caiu, e o clique não chegava ao botão.
  return (
    <div
      className={cn('pointer-events-none absolute inset-0 z-10', className)}
    >
      {nos.map((no, posicao) => {
        // Começa no topo e distribui. O `-90°` põe o primeiro nó às 12h em vez
        // de às 3h, que é onde o olho procura o começo de um mostrador.
        const angulo = (posicao / nos.length) * Math.PI * 2 - Math.PI / 2
        const x = 50 + Math.cos(angulo) * raio
        const y = 50 + Math.sin(angulo) * raio

        return (
          <div
            key={no.id}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${String(x)}%`, top: `${String(y)}%` }}
          >
            <BotaoOrbital no={no} aoAbrir={aoAbrir} />
          </div>
        )
      })}
    </div>
  )
}

/** Os mesmos nós em linha, para janela estreita. */
export function BarraOrbital({
  nos,
  aoAbrir,
  className,
}: {
  nos: readonly NoOrbital[]
  aoAbrir: (id: string, origem?: { x: number; y: number }) => void
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('flex flex-wrap justify-center gap-2', className)}>
      {nos.map((no) => (
        <BotaoOrbital key={no.id} no={no} aoAbrir={aoAbrir} />
      ))}
    </div>
  )
}

function BotaoOrbital({
  no,
  aoAbrir,
}: {
  no: NoOrbital
  aoAbrir: (id: string, origem?: { x: number; y: number }) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={(evento) => {
        // De onde a janela vai crescer. O centro do botão, e não a posição do
        // ponteiro: clicar na quina abriria a camada torta, e o que se quer é
        // que ela nasça do objeto, não do dedo.
        const caixa = evento.currentTarget.getBoundingClientRect()
        aoAbrir(no.id, {
          x: caixa.left + caixa.width / 2,
          y: caixa.top + caixa.height / 2,
        })
      }}
      title={`${no.rotulo} — tecla ${no.atalho}`}
      className={cn(
        'group border-accent-dim bg-background/70 hover:border-accent hover:bg-surface',
        'backdrop-blur-sm flex cursor-pointer items-center gap-2 border px-3 py-2',
        'transition-all duration-200 hover:-translate-y-0.5',
      )}
    >
      <span
        aria-hidden="true"
        className="inline-block h-1.5 w-1.5 rounded-full bg-accent-dim transition-colors duration-200 group-hover:bg-accent group-focus-visible:bg-accent"
      />
      <span className="rotulo-hud transition-colors duration-200 group-hover:text-accent">
        {no.rotulo}
      </span>
      {no.leitura !== undefined && (
        <span className="text-2xs text-accent" data-numerico>
          {no.leitura}
        </span>
      )}
      <kbd className="ml-1 border border-border px-1 text-2xs text-muted-foreground">
        {no.atalho}
      </kbd>
    </button>
  )
}
