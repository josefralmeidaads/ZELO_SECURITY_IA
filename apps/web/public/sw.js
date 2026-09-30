/* global self, URL */
/**
 * Service worker do painel: só o push da câmera.
 *
 * Sem cache de página nenhuma, de propósito. O painel é uma tela ao vivo de um
 * agente na mesma casa; servir uma versão guardada quando a API está fora do
 * ar mostraria um Jarvis que parece funcionar e não funciona.
 *
 * A carga vem da API cifrada (Web Push, RFC 8291) e só é aberta aqui:
 * `{ titulo, texto, url }`. `url` é relativa — resolve contra a origem de quem
 * assinou, que é a origem que este aparelho consegue abrir.
 */

self.addEventListener('push', (evento) => {
  const dado = evento.data ? evento.data.json() : {}
  evento.waitUntil(
    self.registration.showNotification(dado.titulo ?? 'Jarvis', {
      body: dado.texto ?? '',
      icon: '/icone-192.png',
      badge: '/icone-192.png',
      data: { url: dado.url ?? '/' },
      // Cada passagem é um aviso próprio: um não pode substituir o anterior.
      requireInteraction: false,
    }),
  )
})

self.addEventListener('notificationclick', (evento) => {
  evento.notification.close()
  const destino = new URL(
    evento.notification.data?.url ?? '/',
    self.location.origin,
  ).href

  evento.waitUntil(
    (async () => {
      const janelas = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      // Painel já aberto: **avisa**, não navega. `navigate()` recarregava a
      // página, e no iPhone recarregar o painel instalado é pedir o microfone
      // de novo — o "refresh pedindo permissões" de 2026-09-30. A mensagem
      // abre a foto por cima do que já está na tela.
      const foto = new URL(destino).searchParams.get('foto')
      const janela = janelas[0]
      if (janela !== undefined && foto !== null) {
        janela.postMessage({ tipo: 'abrir-foto', id: foto })
        return janela.focus()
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
