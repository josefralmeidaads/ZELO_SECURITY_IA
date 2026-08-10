import { Compartilhamento } from '../../domain/entities/compartilhamento.js'
import type { FatoPessoal } from '../../domain/entities/fato-pessoal.js'
import type {
  ApresentadorDeAutorizacao,
  Veredicto,
} from '../../domain/ports/apresentador-de-autorizacao.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import type { RepositorioDeCompartilhamentos } from '../../domain/ports/repositorio-de-compartilhamentos.js'
import type { ResumidorDePayload } from '../../domain/ports/resumidor-de-payload.js'
import type { DestinoLlm } from '../../domain/value-objects/destino-llm.js'

export interface PedidoDeSaida {
  readonly interacaoId: string
  readonly destino: DestinoLlm
  readonly fatos: readonly FatoPessoal[]
  readonly payload: string
}

export interface DependenciasDeAutorizacao {
  readonly apresentador: ApresentadorDeAutorizacao
  readonly compartilhamentos: RepositorioDeCompartilhamentos
  readonly resumidor: ResumidorDePayload
  readonly relogio: Relogio
  readonly novoId: () => string
}

/**
 * O portão. **Nenhum fato pessoal sai da máquina sem passar por aqui.**
 *
 * `CLAUDE.md` da raiz: "Fato pessoal só sai da máquina com autorização
 * pontual. O agente pergunta antes, mostra o que vai enviar e para onde, e a
 * autorização vale para aquela requisição — não para a sessão."
 *
 * Implementa as regras 4 e 5 de `SeletorDeModelo`, que o serviço de domínio
 * não podia executar por envolverem I/O:
 *
 * ```
 * 4. destino = nuvem E há fato pessoal no contexto → PEDIR AUTORIZAÇÃO
 * 5. autorização negada                           → responder com o local
 * ```
 *
 * Dois atalhos existem e são deliberados:
 *
 * - **destino local** não pergunta nada, porque nada sai da máquina.
 * - **nuvem sem fato pessoal** passa direto. É a mitigação de
 *   `planejamento.md`, e é ela que impede a autorização de virar fadiga — mas
 *   só funciona enquanto a recuperação de memória for contida, que é o que
 *   D10 mede.
 */
export class AutorizarCompartilhamento {
  constructor(private readonly deps: DependenciasDeAutorizacao) {}

  async autorizar(pedido: PedidoDeSaida): Promise<Veredicto> {
    if (pedido.destino === 'local') {
      return { concedida: true, motivo: 'processamento local' }
    }

    if (pedido.fatos.length === 0) {
      return { concedida: true, motivo: 'nenhum fato pessoal no contexto' }
    }

    const veredicto = await this.deps.apresentador.solicitar({
      interacaoId: pedido.interacaoId,
      destino: pedido.destino,
      fatos: pedido.fatos,
      payload: pedido.payload,
    })

    await this.registrar(pedido, veredicto)
    return veredicto
  }

  /**
   * D4, as três regras.
   *
   * O payload só acompanha o registro quando a autorização foi **concedida** —
   * `Compartilhamento.registrar` recusa guardá-lo em qualquer outro caso, e
   * ele é passado aqui de propósito para que essa recusa seja da entidade, não
   * de um `if` nesta camada que alguém pode esquecer de repetir.
   */
  private async registrar(
    pedido: PedidoDeSaida,
    veredicto: Veredicto,
  ): Promise<void> {
    const registro = Compartilhamento.registrar({
      id: this.deps.novoId(),
      interacaoId: pedido.interacaoId,
      destino: pedido.destino,
      veredito: veredicto.concedida
        ? 'concedida'
        : veredicto.motivo === 'sem_superficie_de_consentimento'
          ? 'sem_superficie_de_consentimento'
          : 'negada',
      em: this.deps.relogio.agora(),
      fatos: pedido.fatos.map((fato) => ({ id: fato.id, texto: fato.texto })),
      hashDoPayload: this.deps.resumidor.resumir(pedido.payload),
      payload: pedido.payload,
    })

    await this.deps.compartilhamentos.guardar(registro)
  }
}
