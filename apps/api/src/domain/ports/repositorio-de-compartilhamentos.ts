import type { Compartilhamento } from '../entities/compartilhamento.js'

/**
 * A trilha de auditoria de saída de dado pessoal.
 *
 * `descartarConteudoDoFato` é a cascata de D4: esquecer um `FatoPessoal` apaga
 * os payloads integrais que o contenham e **preserva o registro do evento**
 * sem o conteúdo. Faz parte do caso de uso de esquecer, não de uma faxina
 * posterior — uma faxina que atrasa deixa o dado no disco enquanto atrasa.
 */
export interface RepositorioDeCompartilhamentos {
  guardar(compartilhamento: Compartilhamento): Promise<void>
  listar(limite: number): Promise<readonly Compartilhamento[]>
  descartarConteudoDoFato(fatoId: string): Promise<number>
  /** Expiração de 30 dias. Devolve quantos payloads foram apagados. */
  descartarConteudoVencido(agora: Date): Promise<number>
}
