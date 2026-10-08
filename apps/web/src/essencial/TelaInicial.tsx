import type { PassagemDaCamera } from '@zelo/contracts'

import { Alarme } from '../Alarme.js'
import { enderecoHttp } from '../api.js'
import { ROTULO_DO_VEICULO } from '../camera-quadro.js'
import { useCameras } from '../use-cameras.js'
import { useUltimasPassagens } from './use-ultimas-passagens.js'

const HORA = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

/** "08/10 14:32" — o dia junto, porque a lista atravessa a noite. */
function quando(passagem: PassagemDaCamera): string {
  const instante = Date.parse(passagem.em)
  return Number.isNaN(instante) ? '' : HORA.format(instante)
}

function oQueE(passagem: PassagemDaCamera): string {
  return passagem.veiculo === undefined
    ? 'Pessoa'
    : ROTULO_DO_VEICULO[passagem.veiculo.tipo]
}

/**
 * A primeira tela do console (spec E5): o alarme, as câmeras — vigiando ou
 * não — e as últimas passagens com foto. Tudo parado: muda só quando a API
 * manda algo novo.
 */
export function TelaInicial({
  comAlarme,
  aoAbrirCamera,
  aoAbrirFotos,
  aoAbrirFoto,
}: {
  /** A central está configurada (`ALARME_MAC` e `ALARME_SENHA`). */
  comAlarme: boolean
  aoAbrirCamera: (id: string) => void
  aoAbrirFotos: () => void
  aoAbrirFoto: (id: string) => void
}): React.JSX.Element {
  const cameras = useCameras()
  const passagens = useUltimasPassagens()
  const lista = cameras.estado?.cameras ?? []

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      {comAlarme && <Alarme />}

      <section
        aria-labelledby="console-cameras"
        className="flex flex-col gap-2"
      >
        <div className="flex items-center gap-3">
          <h2 id="console-cameras" className="rotulo-hud">
            câmeras
          </h2>
          <button
            type="button"
            onClick={aoAbrirFotos}
            className="rotulo-hud ml-auto cursor-pointer border border-border px-2.5 py-1 transition-colors duration-150 hover:border-accent"
          >
            ver as fotos
          </button>
        </div>
        {cameras.estado === undefined ? (
          <p className="text-xs text-muted-foreground">carregando…</p>
        ) : lista.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhuma câmera salva — cadastre no "config. câmera".
          </p>
        ) : (
          <ul className="flex flex-col border border-border">
            {lista.map((camera) => {
              const vigiada = camera.vigiada === true
              return (
                <li
                  key={camera.id}
                  className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0"
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      vigiada ? 'bg-state-ok' : 'bg-border'
                    }`}
                  />
                  <span className="text-sm text-foreground">{camera.nome}</span>
                  <span className="rotulo-hud">
                    {vigiada ? 'vigiando' : 'fora da vigilância'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      aoAbrirCamera(camera.id)
                    }}
                    className="rotulo-hud ml-auto cursor-pointer border border-accent-dim px-2.5 py-1 text-accent transition-colors duration-150 hover:border-accent"
                  >
                    ao vivo
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="console-passagens"
        className="flex flex-col gap-2"
      >
        <h2 id="console-passagens" className="rotulo-hud">
          últimas passagens
        </h2>
        {passagens === undefined ? (
          <p className="text-xs text-muted-foreground">carregando…</p>
        ) : passagens.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Ninguém passou pelas câmeras ainda.
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {passagens.map((passagem) => (
              <li key={passagem.id}>
                <button
                  type="button"
                  onClick={() => {
                    aoAbrirFoto(passagem.id)
                  }}
                  className="flex w-full cursor-pointer flex-col border border-border text-left transition-colors duration-150 hover:border-accent"
                >
                  <img
                    src={enderecoHttp(
                      `/camera/fotos/${encodeURIComponent(passagem.id)}`,
                    )}
                    alt={`${oQueE(passagem)} ${passagem.camera === undefined ? '' : `na ${passagem.camera}`}`}
                    loading="lazy"
                    decoding="async"
                    className="aspect-video w-full bg-surface/40 object-cover"
                  />
                  <span className="flex flex-col px-2 py-1.5">
                    <span className="text-xs text-foreground">
                      {oQueE(passagem)}
                      {passagem.camera === undefined
                        ? ''
                        : ` · ${passagem.camera}`}
                    </span>
                    <span className="rotulo-hud" data-numerico>
                      {quando(passagem)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
