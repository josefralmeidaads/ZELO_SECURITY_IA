import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * O console do `essencial` (spec E5) não pode carregar o HUD: o Core, as
 * brasas e o anel são justamente o que ele existe para tirar do notebook.
 *
 * Depois de cada `vite build`, segue os `import` estáticos a partir do
 * pedaço do console (`src/essencial/Console.tsx`) e procura módulos de
 * `packages/ui/src/hud/` neles. Achou: o build avisa com a lista — é aviso,
 * e não erro, para o painel do cliente nunca ficar sem compilar por isto.
 * Sempre diz quanto o console pesa, que é a prova da spec.
 */
function consoleSemHud(): Plugin {
  return {
    name: 'zelo:console-sem-hud',
    apply: 'build',
    generateBundle(_opcoes, pacote) {
      // Conferir nunca derruba o build: qualquer surpresa vira aviso.
      try {
        const pedacos = new Map(
          Object.values(pacote).flatMap((saida) =>
            saida.type === 'chunk' ? [[saida.fileName, saida] as const] : [],
          ),
        )
        const doConsole = [...pedacos.values()].find((pedaco) =>
          pedaco.facadeModuleId
            ?.replaceAll('\\', '/')
            .endsWith('/essencial/Console.tsx'),
        )
        if (doConsole === undefined) {
          this.warn(
            'não achei o pedaço do console do essencial no build: a conferência do HUD não rodou',
          )
          return
        }
        const vistos = new Set<string>()
        const fila = [doConsole.fileName]
        for (let nome = fila.pop(); nome !== undefined; nome = fila.pop()) {
          if (vistos.has(nome)) continue
          vistos.add(nome)
          fila.push(...(pedacos.get(nome)?.imports ?? []))
        }
        const doHud = [...vistos].flatMap((nome) =>
          (pedacos.get(nome)?.moduleIds ?? []).filter((modulo) =>
            modulo.replaceAll('\\', '/').includes('/packages/ui/src/hud/'),
          ),
        )
        const bytes = [...vistos].reduce(
          (soma, nome) => soma + (pedacos.get(nome)?.code.length ?? 0),
          0,
        )
        console.info(
          `[zelo] console do essencial: ${String(vistos.size)} arquivo(s), ${String(Math.round(bytes / 1024))} KB de JavaScript, ${doHud.length === 0 ? 'sem o HUD' : 'COM o HUD'}`,
        )
        if (doHud.length > 0) {
          this.warn(
            `o console do essencial carrega o HUD (spec E5): ${doHud.join(', ')}`,
          )
        }
      } catch (erro) {
        this.warn(
          `não deu para conferir o console do essencial: ${String(erro)}`,
        )
      }
    },
  }
}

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
  plugins: [react(), tailwindcss(), consoleSemHud()],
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
