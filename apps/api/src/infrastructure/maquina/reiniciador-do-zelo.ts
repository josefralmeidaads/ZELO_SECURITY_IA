import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** A raiz do repositório, de `apps/api/src/infrastructure/maquina/`. */
const RAIZ = fileURLToPath(new URL('../../../../../', import.meta.url))

/**
 * Reinicia o Zelo inteiro — `pnpm dev` e tudo o que ele sobe — sem o dono ir
 * ao terminal (`infra/reiniciar.mjs`).
 *
 * Lançado por `cmd /c start`, e não como filho: este processo (a API) é neto
 * do `pnpm dev`, e o `taskkill /T` que o reiniciador dá no `pnpm dev` mataria
 * junto qualquer filho daqui — o reiniciador inclusive. O `start` sai na hora
 * e deixa o reiniciador sem pai vivo, fora da árvore (provado em 2026-10-03).
 */
export function reiniciarOZelo(): void {
  const script = join(RAIZ, 'infra', 'reiniciar.mjs')
  const comando = `"start "" /min "${process.execPath}" "${script}" ${String(process.pid)}"`
  spawn('cmd.exe', ['/d', '/s', '/c', comando], {
    cwd: RAIZ,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    windowsVerbatimArguments: true,
  }).unref()
}
