import Fastify, { type FastifyInstance } from 'fastify'

import type { Saude } from '@iron/contracts'

import type { Ambiente } from '../../infrastructure/config/ambiente.js'

/** Fase atual do roadmap — ver docs/decisoes.md §Roadmap revisado. */
const FASE_ATUAL = 0

export function criarServidor(ambiente: Ambiente): FastifyInstance {
  const servidor = Fastify({
    logger: { level: ambiente.NODE_ENV === 'production' ? 'info' : 'debug' },
  })

  servidor.get('/saude', (): Saude => {
    return { ok: true, versao: '0.0.0', fase: FASE_ATUAL }
  })

  return servidor
}
