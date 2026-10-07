import { ErroDeDominio } from '@zelo/domain-core'

/**
 * A central aceitou o comando e, lida de novo, continua como estava.
 *
 * Erro próprio porque o painel **nunca** mostra "armado" por conta própria:
 * sem a confirmação da central, o que vale é o estado que ela disse por
 * último — e o dono precisa saber que o pedido não pegou.
 */
export class CentralNaoConfirmou extends ErroDeDominio {
  readonly codigo = 'central_nao_confirmou'

  constructor(comando: 'armar' | 'desarmar') {
    super(
      comando === 'armar'
        ? 'A central recebeu o pedido e ainda não confirma o arme. Confira no teclado dela.'
        : 'A central recebeu o pedido e ainda não confirma o desarme. Confira no teclado dela.',
    )
  }
}
