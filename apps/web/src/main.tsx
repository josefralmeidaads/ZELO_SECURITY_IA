import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App.js'
import { Porteiro } from './Inicio.js'
import './estilos.css'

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

createRoot(raiz).render(
  <StrictMode>
    <Porteiro>
      <App />
    </Porteiro>
  </StrictMode>,
)
