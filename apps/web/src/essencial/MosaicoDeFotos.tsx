import type { CameraConfigurada } from '@zelo/contracts'
import { useEffect, useState } from 'react'

import { enderecoHttp } from '../api.js'
import { useCameras } from '../use-cameras.js'

/** De quanto em quanto tempo as fotos do mosaico se renovam (spec E5). */
const INTERVALO_MS = 3_000

/**
 * O mosaico do console: **uma foto por câmera**, renovada a cada 3 s — e não
 * vídeo (spec E5). A foto é o último quadro que a detecção daquela câmera
 * viu (`/camera/miniatura/:id`): decode e encode de vídeo nenhum a mais, e
 * nenhuma câmera aberta por causa dela. Câmera fora da vigilância e sem
 * ninguém assistindo não tem foto: aparece "fechada".
 *
 * Só pede com a aba à vista. Tocar abre a câmera ao vivo.
 */
export function MosaicoDeFotos({
  aoAbrir,
}: {
  aoAbrir: (id: string) => void
}): React.JSX.Element {
  const cameras = useCameras()
  const lista = cameras.estado?.cameras ?? []
  const [rodada, setRodada] = useState(0)
  const [visivel, setVisivel] = useState(
    () => document.visibilityState === 'visible',
  )

  useEffect(() => {
    const aoMudar = (): void => {
      const agora = document.visibilityState === 'visible'
      setVisivel(agora)
      // De volta à aba: foto nova já, sem esperar a próxima volta.
      if (agora) setRodada((atual) => atual + 1)
    }
    document.addEventListener('visibilitychange', aoMudar)
    return () => {
      document.removeEventListener('visibilitychange', aoMudar)
    }
  }, [])

  useEffect(() => {
    if (!visivel) return
    const relogio = setInterval(() => {
      setRodada((atual) => atual + 1)
    }, INTERVALO_MS)
    return () => {
      clearInterval(relogio)
    }
  }, [visivel])

  if (cameras.estado === undefined) {
    return <p className="text-xs text-muted-foreground">carregando…</p>
  }
  if (lista.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Nenhuma câmera salva — cadastre no "config. câmera".
      </p>
    )
  }
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {lista.map((camera) => (
        <Azulejo
          key={camera.id}
          camera={camera}
          rodada={rodada}
          aoAbrir={aoAbrir}
        />
      ))}
    </div>
  )
}

function Azulejo({
  camera,
  rodada,
  aoAbrir,
}: {
  camera: CameraConfigurada
  rodada: number
  aoAbrir: (id: string) => void
}): React.JSX.Element {
  const [vista, setVista] = useState<'carregando' | 'ok' | 'sem'>('carregando')
  const vigiada = camera.vigiada === true
  // `r` muda a cada volta: é o que faz o navegador pedir a foto de novo.
  const foto = enderecoHttp(
    `/camera/miniatura/${encodeURIComponent(camera.id)}?r=${String(rodada)}`,
  )

  return (
    <button
      type="button"
      onClick={() => {
        aoAbrir(camera.id)
      }}
      className="flex cursor-pointer flex-col border border-border text-left transition-colors duration-150 hover:border-accent"
    >
      <span className="relative block aspect-video w-full bg-surface/40">
        <img
          src={foto}
          alt={`Última imagem da câmera ${camera.nome}`}
          decoding="async"
          onLoad={() => {
            setVista('ok')
          }}
          onError={() => {
            setVista('sem')
          }}
          className={
            vista === 'ok' ? 'block h-full w-full object-cover' : 'hidden'
          }
        />
        {vista !== 'ok' && (
          <span className="absolute inset-0 flex items-center justify-center p-3 text-center text-xs text-muted-foreground">
            {vista === 'carregando'
              ? 'carregando…'
              : vigiada
                ? 'sem imagem agora — a câmera está conectando ou fora do ar'
                : 'fechada — fora da vigilância. Toque para ver ao vivo.'}
          </span>
        )}
      </span>
      <span className="flex items-center gap-2 px-3 py-2">
        <span className="text-sm text-foreground">{camera.nome}</span>
        <span
          className={`rotulo-hud ml-auto ${vigiada ? 'text-state-ok' : ''}`}
        >
          {vigiada ? 'vigiando' : 'fora da vigilância'}
        </span>
      </span>
    </button>
  )
}
