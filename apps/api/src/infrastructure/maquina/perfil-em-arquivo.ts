import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { z } from 'zod'

import type { RepositorioDePerfil } from '../../domain/ports/repositorio-de-perfil.js'
import {
  MAQUINAS_EMULADAS,
  PERFIS_DE_MAQUINA,
  VIDEO_NA,
  type PerfilGravado,
} from '../../domain/value-objects/perfil-de-maquina.js'

const PerfilGravadoSchema = z.object({
  perfil: z.enum(PERFIS_DE_MAQUINA),
  escolhidoEm: z.string(),
  recomendado: z.enum(PERFIS_DE_MAQUINA),
  componentes: z.object({
    yolo: z.literal(true),
    // Gravado antes do `essencial` (2026-10-07): reconhecia, como sempre.
    reconhecimento: z.boolean().default(true),
    escuta: z.boolean(),
    conversa: z.boolean(),
  }),
  modeloDeConversa: z.enum(['llama3.2:3b', 'llama3.1:8b']).nullable(),
  ondeOuve: z.enum(['gpu', 'cpu']).nullable(),
  cameras: z.number().int(),
  // Gravado antes de 2026-10-07: sem o teto medido, vale a conta de sempre.
  camerasComDeteccao: z.number().int().optional(),
  deteccoesTotais: z.number().nullable(),
  threadsDoYolo: z.number().int().nullable(),
  rastreador: z.enum(['botsort', 'bytetrack']).default('botsort'),
  video: z.enum(VIDEO_NA).default('auto'),
  emulada: z.enum(MAQUINAS_EMULADAS).nullable().default(null),
  nucleosEmulados: z.number().int().nullable().default(null),
  semPlaca: z.boolean().default(false),
})

/**
 * O perfil em `dados/perfil-da-maquina.json`, ao lado do banco.
 *
 * Arquivo e não tabela: o `infra/dev.mjs` o lê **antes** de subir a API, para
 * decidir se o Ollama e a escuta sobem — e ele não abre SQLite. O formato é o
 * contrato entre os dois; mudou aqui, muda lá.
 */
export class PerfilEmArquivo implements RepositorioDePerfil {
  constructor(private readonly caminho: string) {}

  ler(): PerfilGravado | null {
    if (!existsSync(this.caminho)) return null
    try {
      return PerfilGravadoSchema.parse(
        JSON.parse(readFileSync(this.caminho, 'utf8')),
      )
    } catch {
      // Arquivo mexido à mão e quebrado: vale como "ninguém escolheu", que é
      // subir como sempre subiu — o `dev.mjs` faz a mesma leitura.
      return null
    }
  }

  gravar(perfil: PerfilGravado): void {
    mkdirSync(dirname(this.caminho), { recursive: true })
    writeFileSync(this.caminho, `${JSON.stringify(perfil, null, 2)}\n`, 'utf8')
  }
}
