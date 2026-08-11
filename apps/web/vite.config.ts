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
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: process.env['VITE_HOST'] ?? '127.0.0.1',
    port: 5173,
  },
})
