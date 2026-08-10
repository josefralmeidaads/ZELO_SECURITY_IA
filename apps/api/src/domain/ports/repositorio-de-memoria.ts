import type { FatoPessoal } from '../entities/fato-pessoal.js'
import type { MemoriaPessoal } from '../entities/memoria-pessoal.js'

/**
 * A memória em disco.
 *
 * `carregar` devolve o agregado inteiro: são dezenas ou centenas de fatos num
 * sistema de um usuário, e ter o agregado completo é o que permite à
 * `MemoriaPessoal` impor suas invariantes sem consultar o banco a cada passo.
 *
 * `esquecer` **remove de verdade** — invariante 3. O adapter faz `DELETE`,
 * nunca `UPDATE ... ativo = 0`. Marcar como inativo transformaria a tela de
 * "esquecer sem fricção" numa promessa falsa.
 */
export interface RepositorioDeMemoria {
  carregar(): Promise<MemoriaPessoal>
  registrar(fato: FatoPessoal): Promise<void>
  esquecer(id: string): Promise<boolean>
}
