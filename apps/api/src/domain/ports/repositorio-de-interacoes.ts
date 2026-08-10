import type { Interacao } from '../entities/interacao.js'

/**
 * Onde a interação concluída é guardada.
 *
 * **Só escrita.** A leitura do histórico não está aqui de propósito: quem lê é
 * a tela, e o que ela quer é o DTO de exibição, não o agregado. Uma port de
 * domínio que devolvesse DTO inverteria a dependência; uma que devolvesse o
 * agregado obrigaria o adapter a remontar `Intencao` com `Dispositivo` dentro
 * para ninguém usar.
 *
 * A leitura vive em `ConsultaDeInteracoes`, na infraestrutura, consumida pela
 * camada de interface — que é onde a tela mora.
 *
 * D11 (SQLite com WAL) e a retenção de 90 dias de D4 são responsabilidade do
 * adapter, não desta port.
 */
export interface RepositorioDeInteracoes {
  guardar(interacao: Interacao): void
  contar(): number
}
