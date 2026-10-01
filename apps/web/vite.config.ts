import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/**
 * D5: o painel nasce preso a esta máquina.
 *
 * `VITE_HOST=0.0.0.0` abre para a rede — e é opt-in explícito de propósito. O
 * padrão continua sendo o fechado, porque é o que sobrevive à distração: quem
 * esquecer de configurar não expõe nada por acidente.
 *
 * Abrir aqui sozinho não basta e nem é o risco principal: o Vite serve HTML e
 * JavaScript. Quem serve a memória pessoal e o controle da casa é a API, e ela
 * exige token de tudo que vem de fora (`interface/http/autenticacao.ts`).
 */
/**
 * Os nomes pelos quais o painel pode ser chamado.
 *
 * O Vite recusa requisição cujo `Host` ele não reconhece — proteção contra
 * DNS rebinding, e correta. Mas atrás do `tailscale serve` o cabeçalho chega
 * como `<host>.ts.net`, e sem esta linha o celular recebe "Blocked request.
 * This host is not allowed" em vez do painel.
 *
 * Vem de variável em vez de lista fixa: o nome do tailnet é de quem instala,
 * não do repositório.
 */
const hostsPermitidos = (process.env['VITE_HOSTS_PERMITIDOS'] ?? '')
  .split(',')
  .map((nome) => nome.trim())
  .filter((nome) => nome !== '')

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // O `.env` do projeto vive na raiz do repositório, não em `apps/web`. Sem
  // isto o Vite procura ao lado do `index.html`, não acha, e `VITE_API_TOKEN`
  // chega ao painel como `undefined` — que no celular vira 401 em toda
  // chamada.
  envDir: '../..',
  server: {
    host: process.env['VITE_HOST'] ?? '127.0.0.1',
    port: 5173,
    allowedHosts: hostsPermitidos,
  },
  /**
   * O painel do celular: a versão compilada, e não o servidor de
   * desenvolvimento.
   *
   * O cliente de HMR do Vite faz `location.reload()` sempre que o socket dele
   * cai e volta — e o iOS derruba todo socket do app instalado quando ele vai
   * para segundo plano. Resultado medido em 2026-09-30: tocar no push trazia o
   * app de volta, o Vite recarregava a página, o modal da foto sumia e o
   * microfone era pedido de novo. A versão compilada não tem HMR nenhum.
   *
   * O PC continua no `server` acima, com recarga a quente — lá ela ajuda.
   */
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    allowedHosts: hostsPermitidos,
  },
})
