/**
 * A foto que um push da câmera pediu para abrir — entregue de forma que
 * sobreviva ao iPhone.
 *
 * O caminho óbvio (o service worker manda uma mensagem à janela aberta) perdia
 * a foto: com o painel instalado em segundo plano, o iOS congela ou mata a
 * página, a mensagem cai no vazio, e o toque no push só **recarrega** o painel
 * na última URL — sem `?foto=`, então sem modal e com o microfone pedindo
 * permissão de novo. O defeito de 2026-09-30, na segunda volta.
 *
 * Agora o service worker **deixa o id guardado** no Cache Storage antes de
 * qualquer outra coisa (ver `public/sw.js`), e a página o retira na carga, ao
 * voltar para a frente e ao receber a mensagem — o que chegar primeiro.
 * Retirar apaga: a mesma foto não reabre duas vezes.
 */

const CAIXA = 'jarvis-push'
const CHAVE = '/__foto-pendente'
/** Um toque de minutos atrás não é pedido para agora. */
const VALIDADE_MS = 2 * 60_000
/**
 * Quanto a escuta espera o push se anunciar. Numa abertura a frio o iOS pode
 * carregar a página antes de o service worker gravar o id.
 */
const CARENCIA_MS = 1500

let pelaNotificacao = new URLSearchParams(window.location.search).has('foto')
let naoEntregue: string | undefined
const ouvintes = new Set<(id: string) => void>()

async function retirar(): Promise<string | undefined> {
  if (!('caches' in window)) return undefined
  try {
    const caixa = await caches.open(CAIXA)
    const resposta = await caixa.match(CHAVE)
    if (resposta === undefined) return undefined
    await caixa.delete(CHAVE)
    const dado = (await resposta.json()) as { id?: unknown; em?: unknown }
    if (typeof dado.id !== 'string' || typeof dado.em !== 'number') {
      return undefined
    }
    return Date.now() - dado.em > VALIDADE_MS ? undefined : dado.id
  } catch {
    return undefined
  }
}

function pedir(id: string): void {
  pelaNotificacao = true
  if (ouvintes.size === 0) {
    naoEntregue = id
    return
  }
  for (const ouvinte of ouvintes) ouvinte(id)
}

async function conferir(): Promise<void> {
  const id = await retirar()
  if (id !== undefined) pedir(id)
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener(
    'message',
    (evento: MessageEvent<unknown>) => {
      const dado = evento.data as { tipo?: unknown; id?: unknown } | null
      if (dado?.tipo !== 'abrir-foto' || typeof dado.id !== 'string') return
      // Chegou pela mensagem: o id guardado já foi atendido.
      void retirar()
      pedir(dado.id)
    },
  )
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void conferir()
})
window.addEventListener('pageshow', () => {
  void conferir()
})

/** Resolve quando já dá para saber se esta abertura veio de um push. */
export const aberturaDecidida: Promise<void> = conferir().then(
  () =>
    new Promise((resolve) => {
      setTimeout(resolve, CARENCIA_MS)
    }),
)

/** Algum push da câmera foi tocado desde que a página abriu. */
export function abertoPeloPush(): boolean {
  return pelaNotificacao
}

/** Avisa a cada foto pedida — inclusive uma pedida antes de assinar. */
export function aoPedirFoto(ouvinte: (id: string) => void): () => void {
  ouvintes.add(ouvinte)
  if (naoEntregue !== undefined) {
    const id = naoEntregue
    naoEntregue = undefined
    ouvinte(id)
  }
  return () => {
    ouvintes.delete(ouvinte)
  }
}
