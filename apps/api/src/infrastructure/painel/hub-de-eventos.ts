import type { EventoDoPainel, VozAtiva } from '@iron/contracts'

import type { Interacao } from '../../domain/entities/interacao.js'
import type { PublicadorDeInteracoes } from '../../domain/ports/publicador-de-interacoes.js'
import { paraDTO } from './mapeador.js'

/** Só o que o hub precisa saber sobre uma conexão. Facilita testar sem rede. */
export interface Assinante {
  send(dados: string): void
}

/**
 * Distribui eventos para os painéis abertos.
 *
 * WebSocket e não polling (apps/web/CLAUDE.md): "o painel aberto durante um
 * comando deve mostrar a cadeia se formando ao vivo — é o que torna a
 * depuração rápida". Polling de um segundo perderia justamente o indicador de
 * escuta, que dura o tempo da frase.
 *
 * Implementa `PublicadorDeInteracoes` traduzindo o agregado para o DTO — é a
 * fronteira onde o domínio para e o transporte começa.
 */
export class HubDeEventos implements PublicadorDeInteracoes {
  private readonly assinantes = new Set<Assinante>()
  private ultimaVoz: VozAtiva | undefined

  assinar(assinante: Assinante): () => void {
    this.assinantes.add(assinante)
    // Painel que acabou de abrir precisa saber a voz ativa antes do próximo
    // evento — o badge não pode ficar vazio esperando alguém falar.
    if (this.ultimaVoz !== undefined) {
      this.enviar(assinante, { tipo: 'voz', voz: this.ultimaVoz })
    }
    return () => this.assinantes.delete(assinante)
  }

  get conectados(): number {
    return this.assinantes.size
  }

  publicar(interacao: Interacao): void {
    this.transmitir({ tipo: 'interacao', interacao: paraDTO(interacao) })
  }

  transmitir(evento: EventoDoPainel): void {
    if (evento.tipo === 'voz') this.ultimaVoz = evento.voz
    for (const assinante of this.assinantes) this.enviar(assinante, evento)
  }

  private enviar(assinante: Assinante, evento: EventoDoPainel): void {
    try {
      assinante.send(JSON.stringify(evento))
    } catch {
      // Conexão morta no meio da transmissão não derruba as outras. O próprio
      // Fastify remove o assinante quando o socket fecha.
      this.assinantes.delete(assinante)
    }
  }
}
