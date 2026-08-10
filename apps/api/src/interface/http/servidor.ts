import Fastify, { type FastifyInstance } from 'fastify'
import { ZodError } from 'zod'

import type { Saude } from '@iron/contracts'
import { ErroDeDominio } from '@iron/domain-core'

import type { Ambiente } from '../../infrastructure/config/ambiente.js'
import {
  registrarRotaDeConversa,
  type DependenciasDeConversa,
} from './rotas/conversar.js'

/** Fase atual do roadmap — ver docs/decisoes.md §Roadmap revisado. */
const FASE_ATUAL = 3

export function criarServidor(
  ambiente: Ambiente,
  dependencias: DependenciasDeConversa,
): FastifyInstance {
  const servidor = Fastify({
    logger: { level: ambiente.NODE_ENV === 'production' ? 'info' : 'debug' },
  })

  // Pedido malformado e regra de domínio violada são erro de quem chamou —
  // 400, não 500. Sem isto, um enunciado vazio viraria "erro interno" e
  // mandaria procurar defeito onde não há.
  servidor.setErrorHandler((erro, _requisicao, resposta) => {
    if (erro instanceof ZodError) {
      return resposta
        .status(400)
        .send({ codigo: 'pedido_invalido', mensagem: erro.message })
    }
    if (erro instanceof ErroDeDominio) {
      return resposta
        .status(400)
        .send({ codigo: erro.codigo, mensagem: erro.message })
    }
    servidor.log.error({ erro }, 'falha não tratada')
    return resposta
      .status(500)
      .send({ codigo: 'erro_interno', mensagem: 'Falha inesperada.' })
  })

  servidor.get('/saude', (): Saude => {
    return { ok: true, versao: '0.0.0', fase: FASE_ATUAL }
  })

  registrarRotaDeConversa(servidor, dependencias)

  return servidor
}
