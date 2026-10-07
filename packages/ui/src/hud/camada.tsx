import { useEffect, useRef } from 'react'

import { cn } from '../cn.js'
import { Teleporte } from './teleporte.js'

/**
 * Uma camada sobreposta ao Core.
 *
 * O painel em repouso é cabeçalho + Core e mais nada; linha do tempo,
 * diagnóstico, áudio, frases e memória vivem aqui, abertos sob demanda
 * (`docs/briefing-ui-zelo.md` §2).
 *
 * **O Core não some atrás dela.** O véu escurece e desfoca, mas deixa passar —
 * esconder o Core enquanto se lê o histórico tiraria justamente a resposta a
 * "ele ainda está me ouvindo?".
 *
 * **Fica montada o tempo todo**, e é o que permite animar a saída. Desmontar
 * no clique corta a animação de fechamento pela raiz; segurar a desmontagem
 * com estado até o `animationend` exigiria escrever estado dentro de um
 * efeito, que o `react-hooks/set-state-in-effect` reprova por causar render em
 * cascata.
 *
 * **Transição, e não `@keyframes`.** Uma animação de saída aplicada já na
 * primeira renderização tocaria sozinha no carregamento da página — seis
 * camadas piscando de uma vez. Transição só corre quando o valor muda, então o
 * repouso é simplesmente invisível.
 *
 * **A materialização em partículas é a mesma da moldura** (`Teleporte`). Ela
 * cuida do fade, do desfoque e da nuvem; a profundidade — vir de trás,
 * inclinada, e endireitar ao chegar — fica com o painel. São perguntas
 * diferentes: uma é "de onde vem", a outra é "como se materializa".
 *
 * `inert` é o que importa para acessibilidade: sem ele, uma camada invisível
 * continuaria no tab order e no leitor de tela, e o teclado cairia dentro de
 * seis diálogos fantasmas.
 */
export function Camada({
  aberta,
  titulo,
  descricao,
  aoFechar,
  largura = 'ampla',
  origem,
  children,
}: {
  aberta: boolean
  titulo: string
  descricao?: string
  aoFechar: () => void
  /**
   * `tela` é para o que é visto, e não lido — a câmera. Ocupa quase a janela
   * inteira, limitada pela altura para o 16:9 caber sem rolar.
   */
  largura?: 'ampla' | 'media' | 'tela'
  /**
   * De onde a janela cresce, em coordenadas da viewport.
   *
   * É o que dá a leitura de "o workspace nasceu daquele botão" em vez de "uma
   * janela apareceu no meio da tela". Ausente — teclado, voz — ela cresce do
   * centro, que é onde o Core está.
   */
  origem?: { x: number; y: number } | undefined
  children: React.ReactNode
}): React.JSX.Element {
  const fechar = useRef<HTMLButtonElement>(null)

  // O quanto a janela precisa andar, fechada, para o ponto de origem cair em
  // cima do botão clicado. A janela é centrada na viewport, então a conta é a
  // distância do centro — e sem `window` disponível no primeiro render de um
  // ambiente sem DOM, cai em zero, que é o centro.
  const meioX = typeof window === 'undefined' ? 0 : window.innerWidth / 2
  const meioY = typeof window === 'undefined' ? 0 : window.innerHeight / 2
  const deslocamentoX = origem === undefined ? 0 : origem.x - meioX
  const deslocamentoY = origem === undefined ? 0 : origem.y - meioY

  // Foco para dentro ao abrir: é o comportamento acessível esperado de um
  // diálogo, e sem ele o teclado continua navegando a página de trás.
  useEffect(() => {
    if (aberta) fechar.current?.focus()
  }, [aberta])

  // `Esc` fecha. Um HUD que só responde a mouse não é um HUD.
  useEffect(() => {
    if (!aberta) return
    const aoTeclar = (evento: KeyboardEvent): void => {
      if (evento.key === 'Escape') {
        evento.stopPropagation()
        aoFechar()
      }
    }
    window.addEventListener('keydown', aoTeclar)
    return () => {
      window.removeEventListener('keydown', aoTeclar)
    }
  }, [aberta, aoFechar])

  return (
    <div
      className={cn(
        'sm:p-8 fixed inset-0 z-40 flex items-start justify-center overflow-y-auto p-4',
        // A perspectiva vive no pai: é ela que faz o filho girar em
        // profundidade de verdade, em vez de só encolher.
        '[perspective-origin:50%_35%] [perspective:1600px]',
        !aberta && 'pointer-events-none',
      )}
      role="dialog"
      aria-modal={aberta}
      aria-label={titulo}
      inert={!aberta}
    >
      {/* Véu. Clicar fora fecha — a rota de escape que a skill pede.
          Escurece sem desfocar: o `backdrop-blur` da tela inteira era o
          efeito mais caro do painel para a placa, refeito a cada quadro com
          a câmera aberta (2026-10-07, notebook com Iris Xe). Mais opaco no
          lugar do desfoque, e o Core atrás fica congelado (`pausado`). */}
      <button
        type="button"
        aria-label={`Fechar ${titulo}`}
        tabIndex={-1}
        onClick={aoFechar}
        className={cn(
          'absolute inset-0 cursor-default bg-background/90',
          'transition-opacity',
          aberta
            ? 'opacity-100 duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)]'
            : 'opacity-0 duration-[140ms] ease-[cubic-bezier(0.4,0,1,1)]',
        )}
      />

      {/* O teleporte cuida do fade, do desfoque e da nuvem de partículas; o
          painel cuida da profundidade e do escâner. São perguntas diferentes:
          uma é "como se materializa", a outra é "de onde vem". */}
      <Teleporte
        visivel={aberta}
        className={cn(
          'my-auto w-full',
          largura === 'tela'
            ? 'max-w-[min(97vw,calc((100dvh-15rem)*16/9+3rem))]'
            : largura === 'ampla'
              ? 'max-w-5xl'
              : 'max-w-2xl',
        )}
      >
        <div
          className={cn(
            'relative w-full border border-border-strong bg-surface/95',
            'shadow-[0_0_80px_-16px_rgb(229_56_59/0.45)]',
            'transition-[transform,clip-path] [transform-style:preserve-3d]',
            // Entrada desacelerando (`ease-out`) e saída a ~60% da duração
            // (`exit-faster-than-enter`, da skill).
            aberta
              ? 'duration-[380ms] ease-[cubic-bezier(0.16,1,0.3,1)]'
              : 'duration-[200ms] ease-[cubic-bezier(0.4,0,1,1)]',
          )}
          style={{
            // **O escâner.** A janela nasce como uma linha no meio e cresce em
            // altura até virar painel — feito com `clip-path`, e não `scaleY`:
            // escalar esticaria o texto junto, e o que se quer é o conteúdo já
            // no tamanho certo sendo *revelado*.
            clipPath: aberta ? 'inset(0% 0% 0% 0%)' : 'inset(49% 0% 49% 0%)',
            transform: aberta
              ? 'translate(0, 0) scale(1) translateZ(0) rotateX(0deg)'
              : `translate(${String(deslocamentoX)}px, ${String(deslocamentoY)}px) scale(0.12) translateZ(-260px) rotateX(14deg)`,
          }}
        >
          <Cantoneiras />

          {/* A linha do escâner: desce uma vez, no momento em que abre.
              Montada só com a camada aberta — é o que faz a animação
              recomeçar a cada abertura, em vez de tocar uma vez na vida da
              página. */}
          {aberta && (
            <span
              aria-hidden="true"
              className="anima-escanear pointer-events-none absolute inset-x-0 top-0 h-24"
              style={{
                background:
                  'linear-gradient(to bottom, transparent, rgb(255 195 0 / 0.28), rgb(255 241 201 / 0.5), transparent)',
              }}
            />
          )}

          <header className="flex items-baseline gap-4 border-b border-border px-5 py-3">
            <h2 className="rotulo-hud brilho-acento text-accent">{titulo}</h2>
            <button
              ref={fechar}
              type="button"
              onClick={aoFechar}
              className="rotulo-hud ml-auto cursor-pointer border border-border-strong px-2.5 py-1 transition-colors duration-150 hover:border-vermelho hover:text-vermelho-claro"
            >
              fechar · esc
            </button>
          </header>

          {descricao !== undefined && (
            <p className="border-b border-border px-5 py-2 text-xs text-muted-foreground">
              {descricao}
            </p>
          )}

          <div className="max-h-[70dvh] overflow-y-auto p-5">{children}</div>
        </div>
      </Teleporte>
    </div>
  )
}

/** Os quatro cantos em L. Puramente visual — fora da árvore de acessibilidade. */
function Cantoneiras(): React.JSX.Element {
  const comum = 'pointer-events-none absolute h-4 w-4 border-accent'
  return (
    <span aria-hidden="true">
      <span className={cn(comum, '-top-px -left-px border-t border-l')} />
      <span className={cn(comum, '-top-px -right-px border-t border-r')} />
      <span className={cn(comum, '-bottom-px -left-px border-b border-l')} />
      <span className={cn(comum, '-right-px -bottom-px border-r border-b')} />
    </span>
  )
}
