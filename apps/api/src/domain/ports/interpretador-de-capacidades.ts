import type { ChamadaDeCapacidade } from '../value-objects/capacidade.js'

/**
 * O segundo passe: o que as regras não reconheceram, o modelo tenta encaixar.
 *
 * D31, passo 3 — e é o que responde ao pedido de "inteligência autônoma" sem
 * abrir a porta que o projeto mantém fechada. O modelo não ganha um
 * interpretador de comandos; ganha um **formulário com campos tipados** e uma
 * lista fechada de capacidades para escolher.
 *
 * `undefined` quando não deu para encaixar — e esse é o desfecho mais comum,
 * porque a maior parte do que chega aqui é conversa mesmo. Não encaixar não é
 * falha: é a resposta certa para "bom dia, como você está?".
 *
 * **Melhor esforço, sempre.** Modelo fora do ar, resposta fora do formato,
 * tempo esgotado — os três terminam em `undefined` e a conversa segue. Um
 * segundo passe que derruba a primeira resposta seria pior que não existir.
 */
export interface InterpretadorDeCapacidades {
  /**
   * @param conhecidos Os programas que este agente sabe abrir, pelo nome que
   * ele fala. Vão ao modelo como **vocabulário**, e não como permissão: sem
   * eles, "fechar ou insominar" — o Whisper ouvindo Insomnia — não é
   * classificado como pedido nenhum e vira conversa, onde a resposta é
   * inventada. Quem confere se o nome escolhido bate com a fala é
   * `intencaoDaChamada`, no domínio.
   */
  interpretar(
    texto: string,
    conhecidos: readonly string[],
  ): Promise<ChamadaDeCapacidade | undefined>
}
