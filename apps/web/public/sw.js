/* global self, URL, fetch, setTimeout, clearTimeout, AbortController, caches, Response */
/**
 * Service worker do painel: só o push da câmera.
 *
 * Sem cache de página nenhuma, de propósito (o Cache Storage guarda só o id
 * da foto pedida, ver `guardarPendente`). O painel é uma tela ao vivo de um
 * agente na mesma casa; servir uma versão guardada quando a API está fora do
 * ar mostraria um Jarvis que parece funcionar e não funciona.
 *
 * A carga vem da API cifrada (Web Push, RFC 8291) e só é aberta aqui:
 * `{ titulo, texto, url, publico }`. `url` é relativa — resolve contra a
 * origem de quem assinou (o painel no tailnet). `publico` é o link assinado
 * da foto pelo Tailscale Funnel, que abre fora de casa sem VPN.
 */

self.addEventListener('push', (evento) => {
  const dado = evento.data ? evento.data.json() : {}
  evento.waitUntil(
    self.registration.showNotification(dado.titulo ?? 'Jarvis', {
      body: dado.texto ?? '',
      icon: '/icone-192.png',
      badge: '/icone-192.png',
      data: { url: dado.url ?? '/', publico: dado.publico },
      // Cada passagem é um aviso próprio: um não pode substituir o anterior.
      // A campainha fica na tela até ser tocada e vibra como campainha
      // (Android; o iOS ignora a vibração e usa o som padrão).
      requireInteraction: dado.tag === 'camera-porta',
      ...(dado.tag === 'camera-porta'
        ? { vibrate: [300, 120, 300, 120, 700] }
        : {}),
    }),
  )
})

/**
 * O painel responde daqui? Fora de casa, com o Tailscale desligado, o nome
 * `.ts.net` nem resolve — e abrir o painel mostraria uma página de erro.
 */
async function painelAlcancavel() {
  const controle = new AbortController()
  const prazo = setTimeout(() => {
    controle.abort()
  }, 2500)
  try {
    const resposta = await fetch('/manifest.webmanifest', {
      cache: 'no-store',
      signal: controle.signal,
    })
    return resposta.ok
  } catch {
    return false
  } finally {
    clearTimeout(prazo)
  }
}

/**
 * Deixa guardado o id da foto que o toque pediu, **antes** de avisar a janela.
 *
 * No iPhone a mensagem se perde: com o painel instalado em segundo plano, o
 * iOS congela ou mata a página, e o toque só a recarrega na última URL — sem
 * a foto, e subindo o microfone que pede permissão. A página retira este id na
 * carga e ao voltar para a frente (`src/foto-pendente.ts`).
 */
async function guardarPendente(id) {
  try {
    const caixa = await caches.open('jarvis-push')
    await caixa.put(
      '/__foto-pendente',
      new Response(JSON.stringify({ id, em: Date.now() }), {
        headers: { 'content-type': 'application/json' },
      }),
    )
  } catch {
    // Sem o id guardado ainda sobra a mensagem e o `?foto=` da URL.
  }
}

self.addEventListener('notificationclick', (evento) => {
  evento.notification.close()
  const dado = evento.notification.data ?? {}
  const destino = new URL(dado.url ?? '/', self.location.origin).href
  const foto = new URL(destino).searchParams.get('foto')

  evento.waitUntil(
    (async () => {
      if (dado.publico && !(await painelAlcancavel())) {
        return self.clients.openWindow(dado.publico)
      }
      if (foto !== null) await guardarPendente(foto)

      const janelas = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      // Painel já aberto: **avisa**, não navega. `navigate()` recarregava a
      // página, e no iPhone recarregar o painel instalado é pedir o microfone
      // de novo. Avisa todas: a primeira da lista pode ser a congelada.
      if (janelas.length > 0 && foto !== null) {
        for (const janela of janelas) {
          janela.postMessage({ tipo: 'abrir-foto', id: foto })
        }
        try {
          await janelas[0].focus()
        } catch {
          // O iOS recusa `focus()` às vezes; o toque já traz o app para a
          // frente, e a página acha o id guardado ao aparecer.
        }
        return undefined
      }
      return self.clients.openWindow(destino)
    })(),
  )
})

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (evento) => {
  evento.waitUntil(self.clients.claim())
})
