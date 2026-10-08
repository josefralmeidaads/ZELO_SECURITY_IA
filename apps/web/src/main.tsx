import type { PerfilDeMaquina } from '@zelo/contracts'
import { StrictMode, Suspense, lazy, useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { Porteiro } from './Inicio.js'
import { guardarPerfil, perfilGuardado, qualPainel } from './qual-painel.js'
import './estilos.css'
// Na abertura, como antes do painel virar um pedaço à parte: a mensagem do
// service worker com a foto do push e o `pageshow` do iPhone são ouvidos
// desde já, e não só depois de o painel carregar.
import './foto-pendente.js'

/**
 * Cada painel no seu pedaço do build (spec E5): o console do `essencial` não
 * carrega o HUD (`packages/ui/src/hud/`, o Core, as brasas, o anel), e o
 * painel de sempre não carrega o console. O navegador baixa e roda só o que
 * vai mostrar.
 */
const App = lazy(async () => ({ default: (await import('./App.js')).App }))
const Console = lazy(async () => ({
  default: (await import('./essencial/Console.js')).Console,
}))

const raiz = document.getElementById('raiz')
if (raiz === null) {
  throw new Error('Elemento #raiz não encontrado em index.html')
}

// O service worker só serve ao push da câmera (public/sw.js). Contexto seguro
// é exigência do navegador: localhost ou o HTTPS do Tailscale.
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // Sem service worker o painel funciona inteiro; só não recebe push.
  })
}

function Raiz(): React.JSX.Element {
  const [perfil, setPerfil] = useState(perfilGuardado)
  const aoSaberOPerfil = useCallback((novo: PerfilDeMaquina | null) => {
    guardarPerfil(novo)
    setPerfil(novo)
  }, [])
  return (
    <Porteiro aoSaberOPerfil={aoSaberOPerfil}>
      <Suspense
        fallback={
          <p className="rotulo-hud p-6" role="status">
            carregando o painel…
          </p>
        }
      >
        {qualPainel(perfil) === 'console' ? <Console /> : <App />}
      </Suspense>
    </Porteiro>
  )
}

createRoot(raiz).render(
  <StrictMode>
    <Raiz />
  </StrictMode>,
)
