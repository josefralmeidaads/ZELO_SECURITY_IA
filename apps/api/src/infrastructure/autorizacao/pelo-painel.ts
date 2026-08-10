import type {
  ApresentadorDeAutorizacao,
  PedidoDeAutorizacao,
  Veredicto,
} from '../../domain/ports/apresentador-de-autorizacao.js'
import type { HubDeEventos } from '../painel/hub-de-eventos.js'

/** Sem resposta neste prazo, nega. Ver `solicitar`. */
const PRAZO_PADRAO_MS = 60_000

/**
 * Abre o diálogo no painel com o payload à vista e espera o veredicto.
 *
 * D1 e `apps/api/CLAUDE.md`: "Quando um fato pessoal for junto para um
 * provedor externo, o agente **pergunta antes**, dizendo o que vai enviar e
 * para onde. Não é banner genérico no início da sessão — é confirmação no
 * momento, com o conteúdo à vista."
 *
 * **Silêncio é negação.** Um pedido sem resposta expira negando, e não
 * esperando para sempre: painel fechado, aba esquecida ou pessoa que saiu da
 * mesa não podem virar consentimento tácito. É também o que impede a conversa
 * de travar — negar não quebra nada, a resposta vem do modelo local.
 */
export class AutorizacaoPeloPainel implements ApresentadorDeAutorizacao {
  readonly identificador = 'pelo-painel'

  private readonly pendentes = new Map<
    string,
    { resolver: (veredicto: Veredicto) => void; relogio: NodeJS.Timeout }
  >()

  constructor(
    private readonly hub: HubDeEventos,
    private readonly prazoMs = PRAZO_PADRAO_MS,
  ) {}

  solicitar(pedido: PedidoDeAutorizacao): Promise<Veredicto> {
    // Sem ninguém olhando, não há a quem perguntar. Negar aqui evita esperar
    // um minuto para chegar à mesma conclusão.
    if (this.hub.conectados === 0) {
      return Promise.resolve({
        concedida: false,
        motivo: 'sem_superficie_de_consentimento',
      })
    }

    return new Promise<Veredicto>((resolver) => {
      const relogio = setTimeout(() => {
        this.pendentes.delete(pedido.interacaoId)
        resolver({ concedida: false, motivo: 'sem resposta a tempo' })
      }, this.prazoMs)

      this.pendentes.set(pedido.interacaoId, { resolver, relogio })

      this.hub.transmitir({
        tipo: 'autorizacao',
        pedido: {
          interacaoId: pedido.interacaoId,
          destino: pedido.destino,
          payload: pedido.payload,
          fatos: pedido.fatos.map((fato) => ({
            id: fato.id,
            texto: fato.texto,
            sensibilidade: fato.sensibilidade,
          })),
        },
      })
    })
  }

  /** Chamado pela rota quando o painel responde. */
  responder(interacaoId: string, veredicto: Veredicto): boolean {
    const pendente = this.pendentes.get(interacaoId)
    if (pendente === undefined) return false

    clearTimeout(pendente.relogio)
    this.pendentes.delete(interacaoId)
    pendente.resolver(veredicto)
    return true
  }
}
