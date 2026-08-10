import { Readable } from 'node:stream'

import type { FastifyInstance } from 'fastify'

import { PedidoDeConversaSchema, type EventoDeConversa } from '@iron/contracts'

import type { Conversar } from '../../../application/use-cases/conversar.js'
import type { RepositorioDeSessoes } from '../../../domain/ports/repositorio-de-sessoes.js'
import { Enunciado } from '../../../domain/value-objects/enunciado.js'

export interface DependenciasDeConversa {
  readonly conversar: Conversar
  readonly sessoes: RepositorioDeSessoes
}

function linha(evento: EventoDeConversa): string {
  return `${JSON.stringify(evento)}\n`
}

/**
 * `POST /conversar` — resposta em NDJSON, um evento por linha.
 *
 * O pipeline de voz consome isto e vai sintetizando frase a frase enquanto o
 * LLM ainda escreve. Devolver a resposta pronta seria mais simples e estouraria
 * o orçamento de D6 sozinho: 300ms para a primeira amostra de áudio não cabem
 * depois de esperar o último token.
 */
export function registrarRotaDeConversa(
  servidor: FastifyInstance,
  { conversar, sessoes }: DependenciasDeConversa,
): void {
  servidor.post('/conversar', (requisicao, resposta) => {
    // Validação antes de qualquer cabeçalho: enquanto o stream não começou,
    // um 400 ainda é possível.
    const pedido = PedidoDeConversaSchema.parse(requisicao.body)
    const enunciado = Enunciado.de(pedido.texto)
    const sessao = sessoes.obterOuAbrir(pedido.sessaoId)

    void resposta.header('content-type', 'application/x-ndjson; charset=utf-8')
    // Sem buffer intermediário: cada linha tem que sair na hora em que nasce.
    void resposta.header('cache-control', 'no-store')

    return Readable.from(fluxo())

    async function* fluxo(): AsyncIterable<string> {
      const inicio = performance.now()
      let primeira: number | undefined
      const pedacos: string[] = []

      try {
        for await (const pedaco of conversar.executar(sessao, enunciado)) {
          primeira ??= performance.now() - inicio
          pedacos.push(pedaco)
          yield linha({ tipo: 'pedaco', texto: pedaco })
        }
      } catch (erro) {
        // O cabeçalho já foi enviado — o status HTTP não serve mais para nada.
        servidor.log.error({ erro }, 'conversa interrompida')
        yield linha({
          tipo: 'erro',
          codigo:
            erro instanceof Error && 'codigo' in erro
              ? String(erro.codigo)
              : 'desconhecido',
          mensagem: erro instanceof Error ? erro.message : String(erro),
        })
        return
      }

      const total = performance.now() - inicio
      yield linha({
        tipo: 'fim',
        sessaoId: sessao.id,
        resposta: pedacos.join(''),
        primeiraPalavraMs: Math.round(primeira ?? total),
        totalMs: Math.round(total),
      })
    }
  })
}
