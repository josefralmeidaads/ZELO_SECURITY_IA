/**
 * Reinicia o Zelo inteiro sem ninguém tocar no terminal — o botão "reiniciar o
 * Zelo" da camada máquina, e o "aplicar perfil" quando o `pnpm dev` no ar é
 * anterior à troca automática (pedido do Jose em 2026-10-03).
 *
 * Quem chama é a API, que é neta do `pnpm dev` — e por isso este script
 * **precisa nascer solto da árvore**: o `taskkill /T` que derruba o `pnpm dev`
 * levaria junto qualquer filho da API. A API o lança por `cmd /c start`, que
 * sai na hora e deixa este processo sem pai vivo (provado: sobrevive ao
 * `taskkill /T /F` de quem o lançou).
 *
 * Passos: derruba o `pnpm dev` (ou, sem ele, a API avulsa), espera a porta da
 * API soltar e abre um `pnpm dev` novo numa janela de terminal própria — com a
 * saída à vista, como o dono veria se tivesse digitado.
 *
 *   node infra/reiniciar.mjs [pid-da-api]
 *   node infra/reiniciar.mjs --seco     # só diz o que derrubaria
 */
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const RAIZ = dirname(dirname(fileURLToPath(import.meta.url)))
const REGISTRO = join(RAIZ, 'apps', 'api', 'dados', 'reinicio.log')
const PORTA_DA_API = Number(process.env['API_PORT'] ?? 3333)
const SECO = process.argv.includes('--seco')
const PID_DA_API = Number(process.argv.find((arg) => /^\d+$/.test(arg)) ?? 0)

function anotar(texto) {
  try {
    mkdirSync(dirname(REGISTRO), { recursive: true })
    appendFileSync(REGISTRO, `${new Date().toISOString()} ${texto}\n`)
  } catch {
    // Sem registro não é motivo para não reiniciar.
  }
}

/** Os `pnpm dev` deste projeto no ar: o `node` que roda `infra/dev.mjs`. */
function devsNoAr() {
  try {
    const saida = execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" | ' +
          "Where-Object { $_.CommandLine -match 'infra[\\\\/]dev\\.mjs' } | " +
          'ForEach-Object { $_.ProcessId }',
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 20_000 },
    )
    return saida
      .split(/\s+/)
      .map(Number)
      .filter((pid) => pid > 0 && pid !== process.pid)
  } catch (erro) {
    anotar(`não consegui listar os processos: ${String(erro)}`)
    return []
  }
}

function derrubar(pid) {
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    })
    anotar(`derrubado ${pid}`)
  } catch {
    // Já tinha saído.
  }
}

function portaLivre() {
  return new Promise((pronto) => {
    const socket = connect({ host: '127.0.0.1', port: PORTA_DA_API })
    socket.once('connect', () => {
      socket.destroy()
      pronto(false)
    })
    socket.once('error', () => {
      pronto(true)
    })
  })
}

async function principal() {
  const devs = devsNoAr()
  if (SECO) {
    process.stdout.write(
      `derrubaria: ${devs.length > 0 ? `pnpm dev ${devs.join(', ')}` : `API ${PID_DA_API || '—'}`}\n`,
    )
    return
  }
  anotar('reinício pedido pelo painel')
  if (devs.length > 0) for (const pid of devs) derrubar(pid)
  else if (PID_DA_API > 0) derrubar(PID_DA_API) // API avulsa, sem `pnpm dev`

  // O `taskkill` volta antes de o Windows soltar as portas.
  for (let i = 0; i < 40 && !(await portaLivre()); i++) {
    await new Promise((pronto) => setTimeout(pronto, 500))
  }
  await new Promise((pronto) => setTimeout(pronto, 1_500))

  // Janela nova e que fica aberta (`cmd /k`): se algo faltar — um modelo do
  // Ollama não baixado, por exemplo —, a mensagem fica à vista.
  // `direto`: reiniciar é voltar ao perfil que já estava escolhido, sem
  // passar de novo pela verificação da máquina.
  spawn('cmd.exe', ['/d', '/s', '/c', '"start "Zelo" cmd /k pnpm dev"'], {
    cwd: RAIZ,
    env: { ...process.env, ZELO_INICIO: 'direto' },
    detached: true,
    stdio: 'ignore',
    windowsVerbatimArguments: true,
  }).unref()
  anotar('pnpm dev aberto numa janela nova')
}

principal().catch((erro) => {
  anotar(
    `o reinício falhou: ${erro instanceof Error ? erro.stack : String(erro)}`,
  )
})
