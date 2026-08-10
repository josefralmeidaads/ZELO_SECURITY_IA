import type {
  ApresentadorDeAutorizacao,
  PedidoDeAutorizacao,
  Veredicto,
} from '../../domain/ports/apresentador-de-autorizacao.js'

/**
 * Nega toda solicitação. **É o padrão.**
 *
 * D1 (docs/decisoes.md): "A propriedade que importa é a de falha: se alguém
 * ligar a flag da nuvem antes de a UI existir, o sistema **recusa** em vez de
 * vazar. É o mesmo mecanismo do adapter de voz — o default seguro é o que
 * sobrevive à distração."
 *
 * O motivo `sem_superficie_de_consentimento` é literal e vai para o registro:
 * quem for ler o histórico precisa distinguir "o usuário disse não" de "não
 * havia como perguntar". São problemas diferentes.
 */
export class AutorizacaoNegadaPorOmissao implements ApresentadorDeAutorizacao {
  readonly identificador = 'negada-por-omissao'

  solicitar(_pedido: PedidoDeAutorizacao): Promise<Veredicto> {
    return Promise.resolve({
      concedida: false,
      motivo: 'sem_superficie_de_consentimento',
    })
  }
}
