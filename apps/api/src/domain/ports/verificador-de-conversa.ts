/** O que o programa de conversa (o Ollama) tem nesta máquina, agora. */
export interface SituacaoDaConversa {
  /** O serviço está no ar e respondeu. */
  readonly responde: boolean
  /** Os modelos já baixados, pelo nome: `llama3.1:8b`. */
  readonly modelos: readonly string[]
}

/**
 * Confere se dá para subir com conversa — antes de o dono escolher o perfil.
 *
 * Port porque a pergunta é ao Ollama, pela rede local. A avaliação da máquina
 * diz se o **hardware** aguenta o modelo; esta diz se o **programa** está
 * instalado, no ar e com o modelo baixado — coisa que nenhuma leitura de
 * processador e placa responde.
 */
export interface VerificadorDeConversa {
  conferir(): Promise<SituacaoDaConversa>
}
