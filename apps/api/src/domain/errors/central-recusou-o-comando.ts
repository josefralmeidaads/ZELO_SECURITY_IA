import { ErroDeDominio } from '@zelo/domain-core'

export type MotivoDaRecusa =
  | 'senha_incorreta'
  /** Porta ou janela aberta: a central não arma com setor aberto. */
  | 'setores_abertos'
  /** A senha configurada não pode desarmar. */
  | 'sem_permissao'
  /** A senha configurada não pode anular setor — o armar forçado depende disso. */
  | 'sem_permissao_de_anular'
  | 'outro'

const FRASES: Record<MotivoDaRecusa, string> = {
  senha_incorreta:
    'A central recusou a senha do alarme. Confira ALARME_SENHA no .env.',
  setores_abertos:
    'A central não armou: diz que há setor aberto, e nenhum apareceu aberto na leitura para ser anulado. Confira no teclado dela.',
  sem_permissao:
    'A central recusou: a senha configurada não tem permissão para desarmar.',
  sem_permissao_de_anular:
    'A central não armou: há setor aberto, e a senha configurada não tem permissão para anular setor.',
  outro: 'A central recusou o comando.',
}

/** A central ouviu o comando e disse não. */
export class CentralRecusouOComando extends ErroDeDominio {
  readonly codigo = 'central_recusou_o_comando'

  constructor(
    readonly motivo: MotivoDaRecusa,
    /** O código cru da recusa, para o registro — o painel mostra a frase. */
    readonly codigoDaCentral?: number,
  ) {
    super(FRASES[motivo])
  }
}
