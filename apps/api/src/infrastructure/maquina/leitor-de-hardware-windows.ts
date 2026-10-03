import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { z } from 'zod'

import type { LeitorDeHardware } from '../../domain/ports/leitor-de-hardware.js'
import type {
  FabricanteDePlaca,
  Hardware,
  PlacaDeVideo,
} from '../../domain/value-objects/perfil-de-maquina.js'

const executar = promisify(execFile)

/**
 * Processador, RAM e placas, numa chamada só ao PowerShell.
 *
 * A memória da placa vem do **registro** (`HardwareInformation.qwMemorySize`)
 * e não do `Win32_VideoController.AdapterRAM`: este é um inteiro de 32 bits e
 * trava em 4 GB — uma placa de 12 GB apareceria com 4. Do registro ficam só
 * as placas que o `Win32_VideoController` diz que estão presentes: a chave
 * guarda também driver de placa que já saiu da máquina.
 */
const SCRIPT = `
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$presentes = @(Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name })
$placas = @(Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue |
  Where-Object { $_.DriverDesc -and ($presentes -contains $_.DriverDesc) } |
  ForEach-Object { [pscustomobject]@{ nome = $_.DriverDesc; bytes = $_.'HardwareInformation.qwMemorySize' } })
[pscustomobject]@{
  processador = $cpu.Name.Trim()
  nucleos = $cpu.NumberOfCores
  threads = $cpu.NumberOfLogicalProcessors
  ramBytes = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
  placas = $placas
} | ConvertTo-Json -Depth 4 -Compress
`

const LidoSchema = z.object({
  processador: z.string(),
  nucleos: z.number(),
  threads: z.number(),
  ramBytes: z.number(),
  placas: z
    .array(z.object({ nome: z.string(), bytes: z.number().nullable() }))
    .nullable()
    .transform((placas) => placas ?? []),
})

export function fabricanteDe(nome: string): FabricanteDePlaca {
  if (/nvidia|geforce|quadro|\brtx\b|\bgtx\b/i.test(nome)) return 'nvidia'
  if (/\bamd\b|radeon/i.test(nome)) return 'amd'
  if (/intel/i.test(nome)) return 'intel'
  return 'outra'
}

/**
 * `nome, memória em MiB, geração do CUDA` por linha — a saída do
 * `nvidia-smi --query-gpu=name,memory.total,compute_cap`.
 */
export function lerNvidiaSmi(
  saida: string,
): Map<string, { vramMb: number; computeCapability: number | null }> {
  const placas = new Map<
    string,
    { vramMb: number; computeCapability: number | null }
  >()
  for (const linha of saida.split(/\r?\n/)) {
    const [nome, memoria, geracao] = linha
      .split(',')
      .map((parte) => parte.trim())
    if (!nome || memoria === undefined) continue
    const vramMb = Number(memoria)
    if (!Number.isFinite(vramMb)) continue
    const computeCapability = Number(geracao)
    placas.set(nome, {
      vramMb,
      computeCapability: Number.isFinite(computeCapability)
        ? computeCapability
        : null,
    })
  }
  return placas
}

export class LeitorDeHardwareWindows implements LeitorDeHardware {
  async ler(): Promise<Hardware> {
    const [sistema, nvidia] = await Promise.all([
      executar(
        'powershell',
        ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
        { timeout: 30_000, windowsHide: true },
      ),
      // Sem NVIDIA (ou sem driver), o `nvidia-smi` não existe: não é erro.
      executar(
        'nvidia-smi',
        [
          '--query-gpu=name,memory.total,compute_cap',
          '--format=csv,noheader,nounits',
        ],
        { timeout: 10_000, windowsHide: true },
      ).catch(() => ({ stdout: '' })),
    ])

    const lido = LidoSchema.parse(JSON.parse(sistema.stdout))
    const doSmi = lerNvidiaSmi(nvidia.stdout)

    const placas: PlacaDeVideo[] = lido.placas.map((placa) => {
      const smi = doSmi.get(placa.nome)
      return {
        nome: placa.nome,
        fabricante: fabricanteDe(placa.nome),
        // O `nvidia-smi` conta o que o driver entrega; o registro, o que a
        // placa diz ter. Para a conta de VRAM, vale o primeiro.
        vramMb:
          smi?.vramMb ??
          (placa.bytes === null ? null : Math.round(placa.bytes / 2 ** 20)),
        computeCapability: smi?.computeCapability ?? null,
      }
    })

    return {
      processador: lido.processador,
      nucleos: lido.nucleos,
      threads: lido.threads,
      ramGb: Math.round(lido.ramBytes / 2 ** 30),
      placas,
    }
  }
}
