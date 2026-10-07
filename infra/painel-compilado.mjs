/**
 * O painel compilado (`apps/web/dist`), servido sem o Vite — a peça do Zelo
 * leve (`infra/dev.mjs`, `ZELO_LEVE=1`). Em módulo próprio para poder ser
 * posto de pé sozinho, noutra porta, sem subir o Zelo inteiro.
 */
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { extname, join, resolve, sep } from 'node:path'
import process from 'node:process'

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}

/**
 * Os nomes pelos quais o painel compilado atende — a mesma proteção contra
 * DNS rebinding do Vite (`allowedHosts`): esta máquina, um IP, ou um nome de
 * `VITE_HOSTS_PERMITIDOS` (o do tailnet, atrás do `tailscale serve`).
 */
export function hostPermitido(cabecalho) {
  let nome
  try {
    nome = new URL(`http://${cabecalho ?? ''}`).hostname.toLowerCase()
  } catch {
    return false
  }
  if (nome === 'localhost' || nome.endsWith('.localhost')) return true
  if (isIP(nome.replace(/^\[|\]$/g, '')) !== 0) return true
  return (process.env['VITE_HOSTS_PERMITIDOS'] ?? '')
    .split(',')
    .map((permitido) => permitido.trim().toLowerCase())
    .filter((permitido) => permitido !== '')
    .some((permitido) =>
      permitido.startsWith('.')
        ? nome === permitido.slice(1) || nome.endsWith(permitido)
        : nome === permitido,
    )
}

/**
 * Serve a pasta do painel compilado em `127.0.0.1`, de dentro do processo que
 * chamar — o que o `vite preview` fazia com dois processos a mais. Só arquivo
 * parado: quem guarda a memória e as câmeras é a API, com o token dela.
 *
 * Sem cache de página, como o `sw.js` do painel pede: o `index.html` é
 * conferido a cada visita; só os de `assets/`, que têm o conteúdo no nome,
 * ficam guardados.
 */
export function servirPainelCompilado(pasta, porta) {
  const servidor = createServer((pedido, resposta) => {
    const recusar = (codigo, texto) => {
      resposta.writeHead(codigo, {
        'content-type': 'text/plain; charset=utf-8',
      })
      resposta.end(texto)
    }
    if (!hostPermitido(pedido.headers.host)) {
      recusar(403, 'Este nome não está em VITE_HOSTS_PERMITIDOS.')
      return
    }
    if (pedido.method !== 'GET' && pedido.method !== 'HEAD') {
      recusar(405, 'Só leitura.')
      return
    }
    let rota
    try {
      rota = decodeURIComponent(new URL(pedido.url ?? '/', 'http://x').pathname)
    } catch {
      recusar(400, 'Endereço inválido.')
      return
    }
    let arquivo = resolve(pasta, `.${rota}`)
    if (arquivo !== pasta && !arquivo.startsWith(pasta + sep)) {
      recusar(403, 'Fora do painel.')
      return
    }
    let dado
    try {
      dado = statSync(arquivo)
    } catch {
      dado = undefined
    }
    if (dado === undefined || dado.isDirectory()) {
      // Arquivo pedido pelo nome e que não existe é 404; o resto é rota do
      // painel, e a página decide o que mostrar.
      if (extname(rota) !== '') {
        recusar(404, 'Não encontrado.')
        return
      }
      arquivo = join(pasta, 'index.html')
      try {
        dado = statSync(arquivo)
      } catch {
        recusar(503, 'O painel ainda não foi compilado.')
        return
      }
    }
    resposta.writeHead(200, {
      'content-type':
        TIPOS[extname(arquivo).toLowerCase()] ?? 'application/octet-stream',
      'content-length': dado.size,
      'cache-control': rota.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
      'x-content-type-options': 'nosniff',
    })
    if (pedido.method === 'HEAD') {
      resposta.end()
      return
    }
    createReadStream(arquivo)
      .on('error', () => resposta.destroy())
      .pipe(resposta)
  })
  return new Promise((pronto, falhou) => {
    servidor.once('error', falhou)
    servidor.listen(porta, '127.0.0.1', () => {
      servidor.off('error', falhou)
      pronto(servidor)
    })
  })
}
