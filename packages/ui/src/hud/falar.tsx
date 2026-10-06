import { cn } from '../cn.js'

/**
 * O botão de falar — o celular sem palavra de ativação.
 *
 * A máquina escuta "hey jarvis" o tempo todo; o telefone não, e não deveria:
 * seria um segundo modelo de wake word rodando no aparelho de bateria menor,
 * transmitindo áudio por uma VPN o dia inteiro para escutar silêncio. Aqui
 * quem abre o microfone é o dedo.
 *
 * **Aperta, fala, aperta de novo** — e não segurar. Segurar é mais natural e
 * foi o que descartei: no celular, manter o dedo parado dispara seleção de
 * texto e o menu de contexto do sistema, e um `pointerup` que escapa fora do
 * botão deixaria o microfone aberto sem ninguém para fechá-lo. Dois toques não
 * deixam esse estado pendurado.
 *
 * 64px de alvo, bem acima dos 44 do HIG: é o único controle da tela que se usa
 * com o aparelho na mão, às vezes andando.
 */
export function BotaoDeFalar({
  falando,
  nivel,
  aoAlternar,
  escutandoSempre,
  aoAlternarEscuta,
  precisaDeToque,
  className,
}: {
  falando: boolean
  /** 0 a 1. O anel engorda com a voz — a prova de que ele está captando. */
  nivel: number
  aoAlternar: () => void
  /** O "ei jarvis" por este aparelho está ligado. */
  escutandoSempre: boolean
  aoAlternarEscuta: () => void
  /**
   * O navegador exigiu um toque antes de abrir o microfone.
   *
   * Regra do navegador, não escolha de interface: microfone não abre sem gesto
   * na primeira vez. Depois disso a escuta sobe sozinha a cada visita, e este
   * convite some para não voltar.
   */
  precisaDeToque: boolean
  className?: string
}): React.JSX.Element {
  const forca = Math.min(Math.max(nivel, 0), 1)
  const aberto = falando || escutandoSempre

  return (
    <div className={cn('flex flex-col items-center gap-2', className)}>
      <button
        type="button"
        onClick={aoAlternar}
        disabled={escutandoSempre}
        aria-pressed={falando}
        aria-label={falando ? 'Enviar o que eu disse' : 'Falar com o agente'}
        className={cn(
          'relative flex h-16 w-16 cursor-pointer items-center justify-center rounded-full border-2 transition-all duration-200',
          // `touch-none` mata o menu de contexto e o zoom de toque duplo por
          // cima do botão — os dois roubam o toque no celular.
          'touch-none select-none',
          falando
            ? 'border-vermelho bg-vermelho/20 text-vermelho-claro'
            : 'border-accent bg-surface/60 text-accent hover:bg-accent/15 backdrop-blur-sm',
          // Com o "ei jarvis" ligado, o botão de uma frase só não tem função:
          // o microfone já está aberto e é a palavra de ativação que manda.
          escutandoSempre && 'cursor-not-allowed opacity-30',
        )}
      >
        {/* O anel que respira com a voz. Não é enfeite: sem ele, um microfone
            mudo e um microfone captando são a mesma imagem, e a pessoa fala a
            frase inteira antes de descobrir que não pegou. */}
        {falando && (
          <span
            className="border-vermelho-claro pointer-events-none absolute inset-0 rounded-full border-2"
            style={{
              opacity: 0.25 + forca * 0.75,
              transform: `scale(${String(1 + forca * 0.3)})`,
              transition: 'opacity 120ms ease-out, transform 120ms ease-out',
            }}
          />
        )}

        {falando ? (
          // Quadrado de parar, e não um microfone riscado: o gesto que fecha
          // também **envia**, e um ícone de "desligar" prometeria descartar.
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <rect
              x="6"
              y="6"
              width="12"
              height="12"
              rx="2"
              fill="currentColor"
            />
          </svg>
        ) : (
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
        )}
      </button>

      {/* Texto junto do ícone, e não só cor: o estado do microfone é a
          informação mais consequente da tela — falar achando que está gravando
          é perder a frase inteira. */}
      <span
        className={cn(
          'rotulo-hud text-2xs',
          aberto ? 'text-vermelho-claro' : 'text-muted-foreground',
        )}
      >
        {escutandoSempre
          ? 'escutando · diga "ei jarvis"'
          : falando
            ? 'ouvindo · toque para enviar'
            : 'toque para falar'}
      </span>

      {/*
        O "ei jarvis" por este aparelho.

        **Não há botão para ligar.** Na máquina o agente escuta desde o boot, e
        pedir um toque a cada vez que a página abre no celular seria uma
        cerimônia que a máquina não cobra — a escuta sobe sozinha.

        O que sobra aqui são os dois casos em que ela não pode subir sozinha:
        o primeiro acesso, onde o navegador exige um gesto e não há como
        contornar; e o desligar, que precisa existir porque microfone aberto
        sem controle à vista é o oposto de confiável.
      */}
      {precisaDeToque && (
        <button
          type="button"
          onClick={aoAlternarEscuta}
          className="rotulo-hud text-2xs border-accent text-accent hover:bg-accent hover:text-background mt-1 cursor-pointer border px-4 py-2 transition-colors duration-150"
        >
          toque para ativar a escuta
        </button>
      )}

      {escutandoSempre && (
        <button
          type="button"
          onClick={aoAlternarEscuta}
          aria-pressed={true}
          className="rotulo-hud text-2xs text-muted-foreground hover:text-vermelho-claro mt-1 cursor-pointer underline decoration-dotted underline-offset-4 transition-colors duration-150"
        >
          parar de escutar
        </button>
      )}
    </div>
  )
}
