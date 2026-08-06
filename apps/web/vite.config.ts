import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // D5: o painel é operado só nesta máquina.
    host: '127.0.0.1',
    port: 5173,
  },
})
