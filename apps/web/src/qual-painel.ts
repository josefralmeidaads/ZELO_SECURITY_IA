/**
 * Qual painel esta página mostra: o **console** do perfil `essencial` (spec
 * E5) ou o painel de sempre, com o HUD.
 *
 * Quem decide é o perfil com que o Zelo subiu (`emVigor`, dito pelo
 * `Porteiro`). Até a API responder — ou se ela não responder —, vale o último
 * perfil visto neste navegador. `?painel=console` e `?painel=completo` passam
 * por cima, para conferir um no perfil do outro (o console no PC de casa
 * antes de levar ao cliente; o painel inteiro no notebook do cliente para
 * depurar). Lidos uma vez, na abertura: a foto do push limpa a URL depois.
 */
export type QualPainel = 'console' | 'completo'

const CHAVE = 'zelo:perfil'

const PEDIDO_NA_URL = ((): QualPainel | undefined => {
  const pedido = new URLSearchParams(window.location.search).get('painel')
  return pedido === 'console' || pedido === 'completo' ? pedido : undefined
})()

export function qualPainel(perfil: string | null): QualPainel {
  if (PEDIDO_NA_URL !== undefined) return PEDIDO_NA_URL
  return perfil === 'essencial' ? 'console' : 'completo'
}

/** O painel foi escolhido pela URL, e não pelo perfil. */
export function painelPelaUrl(): boolean {
  return PEDIDO_NA_URL !== undefined
}

/**
 * O endereço desta página sem outros parâmetros, mas com o `?painel=` da
 * abertura, se houver — quem limpa a URL (a foto do push) não pode perdê-lo,
 * senão recarregar troca de painel. `extra`: mais um parâmetro, já escapado.
 */
export function enderecoDaPagina(extra?: string): string {
  const parametros = [
    ...(PEDIDO_NA_URL === undefined ? [] : [`painel=${PEDIDO_NA_URL}`]),
    ...(extra === undefined ? [] : [extra]),
  ]
  return parametros.length === 0
    ? window.location.pathname
    : `${window.location.pathname}?${parametros.join('&')}`
}

/** O último perfil visto neste navegador; `null` sem nenhum. */
export function perfilGuardado(): string | null {
  try {
    return window.localStorage.getItem(CHAVE)
  } catch {
    // Navegação privada bloqueia o armazenamento: decide a API.
    return null
  }
}

export function guardarPerfil(perfil: string | null): void {
  try {
    if (perfil === null) window.localStorage.removeItem(CHAVE)
    else window.localStorage.setItem(CHAVE, perfil)
  } catch {
    // Sem armazenamento, a próxima abertura pergunta à API de novo.
  }
}
