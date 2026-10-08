/**
 * O console do perfil `essencial` (spec E5) — o painel do notebook do cliente.
 *
 * O painel de sempre é a interface de um assistente de voz: Core, anel,
 * brasas, camadas. No `essencial` não há conversa nem escuta (a voz só fala
 * os avisos), e o HUD era trabalho da placa — a mesma do YOLO — para ninguém.
 * Aqui fica só o que o perfil usa: as câmeras, as fotos das passagens, o
 * alarme, os avisos, o cadastro das câmeras, a saída de áudio e a máquina.
 *
 * **Regras de leveza:** nada de `packages/ui/src/hud/` (o build confere —
 * `vite.config.ts`), nada animando em repouso, nada de `backdrop-filter`; cada
 * tela só existe enquanto está aberta, e com ela os sockets e o vídeo dela.
 * O único pedido periódico é o das fotos do mosaico, com ele na tela.
 */
import { BadgeDeVoz } from '@zelo/ui'
import { useCallback, useEffect, useState } from 'react'

import { Alarme } from '../Alarme.js'
import { Audio } from '../Audio.js'
import { Camera } from '../Camera.js'
import { ConfigCamera } from '../ConfigCamera.js'
import { aoPedirFoto, aoPedirReinicioDasCameras } from '../foto-pendente.js'
import { FotoDaPassagem } from '../FotoDaPassagem.js'
import { Maquina } from '../Maquina.js'
import { Notificacoes } from '../Notificacoes.js'
import { painelPelaUrl } from '../qual-painel.js'
import { reiniciarTodasAsCameras } from '../use-cameras.js'
import { Janela } from './Janela.js'
import { MosaicoDeFotos } from './MosaicoDeFotos.js'
import { TelaInicial } from './TelaInicial.js'
import { useConsole } from './use-console.js'

type Tela =
  | 'inicio'
  | 'fotos'
  | 'camera'
  | 'avisos'
  | 'config'
  | 'audio'
  | 'maquina'

const NESTA_MAQUINA = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
  window.location.hostname,
)

const TELAS: readonly { id: Tela; rotulo: string }[] = [
  { id: 'inicio', rotulo: 'início' },
  { id: 'fotos', rotulo: 'câmeras' },
  { id: 'camera', rotulo: 'ao vivo' },
  { id: 'avisos', rotulo: 'avisos' },
  { id: 'config', rotulo: 'config. câmera' },
  { id: 'audio', rotulo: 'áudio' },
  // Só no notebook: quem troca o perfil é quem está nele.
  ...(NESTA_MAQUINA ? [{ id: 'maquina' as const, rotulo: 'máquina' }] : []),
]

const TITULO_DA_FOTO = {
  pessoa: 'Pessoa na câmera',
  carro: 'Carro na câmera',
  moto: 'Moto na câmera',
  veiculo: 'Veículo na câmera',
} as const

export function Console(): React.JSX.Element {
  const zelo = useConsole()
  const [tela, setTela] = useState<Tela>('inicio')
  // A câmera aberta por um toque no mosaico ou na lista; sem ela, a principal.
  const [camera, setCamera] = useState<string | undefined>()

  /**
   * `?foto=<id>`: o push foi tocado. Lido na abertura; os seguintes chegam por
   * `foto-pendente.ts`, como no painel de sempre.
   */
  const [foto, setFoto] = useState<string | undefined>(
    () => new URLSearchParams(window.location.search).get('foto') ?? undefined,
  )
  const [oQueE, setOQueE] = useState<keyof typeof TITULO_DA_FOTO>()
  const abrirFoto = useCallback((id: string) => {
    // Na URL também: se a página recarregar, a foto volta aberta.
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}?foto=${encodeURIComponent(id)}`,
    )
    setOQueE(undefined)
    setFoto(id)
  }, [])
  const fecharFoto = useCallback(() => {
    setFoto(undefined)
    setOQueE(undefined)
    window.history.replaceState(null, '', window.location.pathname)
  }, [])
  useEffect(() => aoPedirFoto(abrirFoto), [abrirFoto])

  const abrirCamera = useCallback((id?: string) => {
    setCamera(id)
    setTela('camera')
  }, [])

  // Push de câmera fora do ar tocado: reinicia todas e abre a câmera.
  useEffect(
    () =>
      aoPedirReinicioDasCameras(() => {
        if (new URLSearchParams(window.location.search).has('cameras')) {
          window.history.replaceState(null, '', window.location.pathname)
        }
        reiniciarTodasAsCameras()
        abrirCamera()
      }),
    [abrirCamera],
  )

  // O Zelo voltou noutro perfil (trocado na tela "máquina"): o painel dele é
  // outro. Recarregar é decisão de quem está olhando, não da página.
  const perfilMudou =
    !painelPelaUrl() &&
    zelo.diagnostico !== undefined &&
    zelo.diagnostico.hudLeve !== true

  return (
    <div className="flex min-h-dvh flex-col text-foreground">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-background px-4 py-3">
        <span className="flex items-baseline gap-2">
          <span className="font-semibold text-lg tracking-[0.24em] text-accent">
            ZELO
          </span>
          <span className="rotulo-hud">essencial</span>
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {zelo.internet === false && (
            <span
              role="status"
              title="A máquina do Zelo está sem internet: push e WhatsApp não saem. As câmeras na rede local continuam."
              className="rotulo-hud border border-state-warn px-2 py-1 text-state-warn"
            >
              sem internet
            </span>
          )}
          <span
            className="rotulo-hud flex items-center gap-2"
            title={zelo.conectado ? 'Ligado ao Zelo' : 'Sem conexão com o Zelo'}
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                zelo.conectado ? 'bg-state-ok' : 'bg-state-error'
              }`}
            />
            {zelo.conectado ? 'no ar' : 'desconectado'}
          </span>
          {/* Sempre à vista: qual voz fala os avisos (voice/CLAUDE.md §4). */}
          <BadgeDeVoz voz={zelo.voz} />
        </div>
      </header>

      <nav
        aria-label="Telas do console"
        className="flex gap-1 overflow-x-auto border-b border-border px-2 py-2"
      >
        {TELAS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={tela === item.id ? 'page' : undefined}
            onClick={() => {
              if (item.id === 'camera') setCamera(undefined)
              setTela(item.id)
            }}
            className={`rotulo-hud shrink-0 cursor-pointer border px-3 py-2 transition-colors duration-150 ${
              tela === item.id
                ? 'border-accent text-accent'
                : 'border-transparent hover:border-border'
            }`}
          >
            {item.rotulo}
          </button>
        ))}
      </nav>

      {perfilMudou && (
        <p className="flex flex-wrap items-center gap-3 border-b border-state-warn/40 bg-state-warn/10 px-4 py-2 text-xs text-state-warn">
          O Zelo não está mais no perfil essencial.
          <button
            type="button"
            onClick={() => {
              window.location.reload()
            }}
            className="rotulo-hud cursor-pointer border border-state-warn px-2 py-1"
          >
            abrir o painel dele
          </button>
        </p>
      )}

      <main className="flex-1 p-4">
        {tela === 'inicio' && (
          <TelaInicial
            comAlarme={zelo.diagnostico?.alarme === true}
            aoAbrirCamera={abrirCamera}
            aoAbrirFotos={() => {
              setTela('fotos')
            }}
            aoAbrirFoto={abrirFoto}
          />
        )}
        {tela === 'fotos' && <MosaicoDeFotos aoAbrir={abrirCamera} />}
        {/* A câmera ao vivo: o vídeo pausa escondido e parado (E6). */}
        {tela === 'camera' && (
          <Camera
            economizarVideo
            {...(camera === undefined ? {} : { idInicial: camera })}
          />
        )}
        {tela === 'avisos' && <Notificacoes />}
        {tela === 'config' && <ConfigCamera />}
        {tela === 'audio' && (
          <Audio
            audio={zelo.audio}
            escolha={zelo.escolhaDeAudio}
            aoEscolher={zelo.escolherDispositivo}
          />
        )}
        {tela === 'maquina' && NESTA_MAQUINA && (
          <div className="flex flex-col gap-4">
            <Maquina />
            <p className="text-xs text-muted-foreground">
              Para depurar, o painel completo continua em{' '}
              <a className="text-accent underline" href="/?painel=completo">
                /?painel=completo
              </a>
              .
            </p>
          </div>
        )}
      </main>

      {zelo.somBloqueado && (
        // O iPhone só deixa o som sair depois de um toque; qualquer toque
        // libera (use-console.ts). Este diz por quê.
        <button
          type="button"
          className="rotulo-hud fixed bottom-4 left-1/2 z-30 -translate-x-1/2 cursor-pointer border border-accent bg-background px-4 py-3 text-accent"
        >
          o Zelo avisou e o som está bloqueado · toque para ouvir
        </button>
      )}

      {foto !== undefined && (
        <Janela
          titulo={oQueE === undefined ? 'Na câmera' : TITULO_DA_FOTO[oQueE]}
          aoFechar={fecharFoto}
        >
          <FotoDaPassagem key={foto} id={foto} aoSaberOQueE={setOQueE} />
        </Janela>
      )}
    </div>
  )
}
