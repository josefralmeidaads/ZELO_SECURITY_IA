import { cn } from '../cn.js'
import { CampoDeBrasas } from './particulas.js'
import { deslocamento, useParallax } from './use-parallax.js'

/**
 * O fundo do painel: brasas e vinheta, e mais nada.
 *
 * Tudo aqui é `aria-hidden` e `pointer-events-none`. É atmosfera — se um leitor
 * de tela anunciasse qualquer coisa daqui, seria ruído puro entre o conteúdo.
 *
 * **A grade e a varredura saíram** (briefing-ui-instrumentos §2). No vídeo de
 * referência o fundo é preto absoluto, e é o vazio que faz o Core brilhar —
 * elas competiam com ele por atenção justamente onde o olho deveria pousar.
 * Sobrou o que reforça o objeto em vez de disputar com ele.
 */
export function AmbienteHud({
  intensidade = 0.3,
  className,
  pausado = false,
}: {
  /** 0 a 1 — quantas brasas. O estado do agente decide. */
  intensidade?: number
  className?: string
  /** Congela as brasas — uma camada está aberta por cima. */
  pausado?: boolean
}): React.JSX.Element {
  const parallax = useParallax()

  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none fixed inset-0 overflow-hidden',
        className,
      )}
    >
      {/* Brasas: camada do meio. */}
      <div
        className="ease-out absolute inset-0 transition-transform duration-500"
        style={deslocamento(parallax, 0.55)}
      >
        <CampoDeBrasas intensidade={intensidade} pausado={pausado} />
      </div>

      {/* Vinheta quente. Fixa: vinheta que anda com o mouse denuncia o truque. */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 60% at 50% 45%, transparent 35%, rgb(11 5 7 / 0.9) 100%)',
        }}
      />
    </div>
  )
}
