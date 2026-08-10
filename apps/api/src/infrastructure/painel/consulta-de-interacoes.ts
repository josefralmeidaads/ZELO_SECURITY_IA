import type { Interacao as InteracaoDTO } from '@iron/contracts'

/**
 * O lado de leitura do histórico.
 *
 * Separado da port de escrita porque as duas têm formatos diferentes de
 * verdade: escrever é uma operação de domínio sobre o agregado, ler é
 * alimentar uma tela com o DTO que ela exibe. Forçar as duas na mesma
 * interface obrigaria uma das pontas a converter para nada.
 *
 * Mora na infraestrutura, e não no domínio, exatamente porque fala em DTO.
 */
export interface ConsultaDeInteracoes {
  listar(limite: number): readonly InteracaoDTO[]
}
