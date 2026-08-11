import { useEffect, useRef } from 'react'

import { cn } from '../cn.js'

/**
 * Uma camada sobreposta ao Core.
 *
 * O painel em repouso é cabeçalho + Core e mais nada; linha do tempo,
 * diagnóstico, áudio, frases e memória vivem aqui, abertos sob demanda
 * (`docs/briefing-ui-jarvis.md` §2).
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
  children,
}: {
  aberta: boolean
  titulo: string
  descricao?: string
  aoFechar: () => void
  largura?: 'ampla' | 'media'
  children: React.ReactNode
}): React.JSX.Element {
  const fechar = useRef<HTMLButtonElement>(null)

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
        !aberta && 'pointer-events-none',
      )}
      role="dialog"
      aria-modal={aberta}
      aria-label={titulo}
      inert={!aberta}
    >
      {/* Véu. Clicar fora fecha — a rota de escape que a skill pede. */}
      <button
        type="button"
        aria-label={`Fechar ${titulo}`}
        tabIndex={-1}
        onClick={aoFechar}
        className={cn(
          'backdrop-blur-md absolute inset-0 cursor-default bg-background/75',
          'transition-opacity',
          aberta
            ? 'opacity-100 duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)]'
            : 'opacity-0 duration-[140ms] ease-[cubic-bezier(0.4,0,1,1)]',
        )}
      />

      <div
        className={cn(
          'relative my-auto w-full border border-border-strong bg-surface/95 shadow-[0_0_60px_-12px_rgb(229_56_59/0.35)]',
          largura === 'ampla' ? 'max-w-5xl' : 'max-w-2xl',
          'transition-[opacity,transform,filter] [transform-style:preserve-3d]',
          // Entrada desacelerando (`ease-out`) e saída a ~60% da duração
          // (`exit-faster-than-enter`, da skill).
          aberta
            ? 'blur-0 opacity-100 duration-[300ms] ease-[cubic-bezier(0.16,1,0.3,1)]'
            : 'opacity-0 blur-[6px] duration-[180ms] ease-[cubic-bezier(0.4,0,1,1)]',
        )}
        style={{
          // Vem de trás e de baixo, inclinada, e endireita ao chegar — o
          // "surgir" que o Jose pediu. `translateZ` + `rotateX` juntos, porque
          // só escalar dá zoom, não profundidade.
          transform: aberta
            ? 'translateZ(0) rotateX(0deg) translateY(0)'
            : 'translateZ(-220px) rotateX(12deg) translateY(28px)',
        }}
      >
        <Cantoneiras />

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
