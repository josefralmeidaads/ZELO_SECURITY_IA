import type { Aplicativo } from '../value-objects/aplicativo.js'

/**
 * Abre programas nesta máquina — e **só** os da lista de permissão.
 *
 * D20: "acender a luz errada é irritante; executar o programa errado é
 * execução de código disparada por voz, num sistema onde o wake word tem falso
 * positivo medido e o STT confunde palavras." No teste que originou a decisão,
 * transcrições reais saíram como "E já..." e "Ei, Javis!".
 *
 * A port devolve a lista porque quem decide se um pedido é permitido é o
 * **domínio**, com a lista em mãos, antes de qualquer coisa executar. Um
 * `abrir(nome: string)` que validasse lá dentro deixaria a regra na
 * infraestrutura, onde o teste de domínio não a alcança.
 */
export interface ControladorDoComputador {
  /** Os aplicativos permitidos, como o usuário os chama. */
  permitidos(): readonly Aplicativo[]

  /**
   * Acrescenta um aplicativo à lista de permissão, em tempo de execução.
   *
   * D31, passo 2. A lista deixa de ser fixa no boot — mas **não** deixa de ser
   * a única fonte do que pode abrir. Continua não existindo caminho que receba
   * texto e execute: `abrir` só aceita um `Aplicativo`, e a única fonte de
   * `Aplicativo` continua sendo esta lista.
   *
   * O que muda é quem a escreve. Persistir é problema de quem chama — este
   * método só faz o que aprendeu valer agora.
   */
  aprender(
    nome: string,
    executavel: string,
    apelidos?: readonly string[],
  ): Aplicativo

  /**
   * Abre o aplicativo. Só é chamado com algo que veio de `permitidos()`.
   *
   * Lança se não abrir. Falhar em silêncio faria o agente dizer "pronto,
   * senhor" sem nada ter acontecido — que é exatamente o defeito que originou
   * D20.
   */
  abrir(aplicativo: Aplicativo): Promise<void>

  /** Fecha o que estiver aberto daquele aplicativo. Silencioso se não houver. */
  fechar(aplicativo: Aplicativo): Promise<void>

  /**
   * Fecha à força, jogando fora o que não foi salvo.
   *
   * Separado de `fechar` porque **apaga trabalho**, e um parâmetro booleano
   * esconderia isso na assinatura de quem chama. Só existe como resposta a um
   * `ProgramaEsperandoSalvar`: o usuário viu a pergunta, e disse para descartar.
   *
   * Nunca é o primeiro recurso. `fechar` continua educado de propósito — forçar
   * na primeira tentativa apagaria o texto que o usuário acabou de ditar sem
   * ninguém ter perguntado.
   */
  fecharDescartando(aplicativo: Aplicativo): Promise<void>

  /**
   * Manda o programa salvar o que está aberto (Ctrl+S).
   *
   * A terceira saída do impasse, ao lado de descartar e desistir. Salvar é o
   * que a maior parte das pessoas quer quando o programa pergunta, e até aqui
   * o agente só sabia oferecer as duas piores opções.
   *
   * **Não garante que salvou.** Ctrl+S é universal para arquivo que já tem
   * nome; para um documento novo ele abre um diálogo pedindo nome, e este
   * método não sabe respondê-lo. Por isso quem chama fecha em seguida e
   * confere — o veredito é o programa ter sumido, nunca o Ctrl+S ter sido
   * enviado.
   */
  salvar(aplicativo: Aplicativo): Promise<void>

  /**
   * Escreve texto dentro do aplicativo, como se digitado.
   *
   * Só nos da lista, e pelo mesmo motivo de `abrir`: teclado sintético é
   * entrada de código por voz. A janela em foco pode não ser a que o usuário
   * imagina, e digitar num terminal o que ele achava que ia para um bloco de
   * notas é a diferença entre uma anotação e um comando executado.
   */
  digitar(aplicativo: Aplicativo, texto: string): Promise<void>

  /**
   * Desliga a máquina depois de `segundos`.
   *
   * Com atraso e não na hora: o agente ainda precisa terminar de dizer que vai
   * desligar, e a janela entre a frase e o apagão é a última chance de mandar
   * cancelar. Uma trava que só existe antes do comando não protege de quem
   * confirmou por engano.
   */
  desligar(segundos: number): Promise<void>

  /** Aborta um desligamento em contagem. */
  cancelarDesligamento(): Promise<void>

  /** Se a configuração autorizou desligar. Falso é o padrão. */
  get podeDesligar(): boolean
}

/**
 * Pedi para fechar, e ele está perguntando sobre o que não foi salvo.
 *
 * Erro próprio porque a resposta falada é outra: "fechando" seria mentira — a
 * janela continua na tela — e "não consegui" seria injusto, já que o pedido
 * chegou e está esperando o usuário. A alternativa era fechar à força, e
 * forçar apagaria o texto que ele acabou de ditar.
 */
export class ProgramaEsperandoSalvar extends Error {
  constructor(nome: string) {
    super(`${nome} está esperando o senhor decidir sobre o que não foi salvo.`)
    this.name = 'ProgramaEsperandoSalvar'
  }
}

/**
 * Pediram para fechar uma peça do próprio Windows.
 *
 * Erro próprio porque a recusa é de outra natureza: não é falta de permissão
 * nem programa ausente — é que fechar aquilo **derruba a área de trabalho**.
 * Matar o `explorer.exe` leva a barra de tarefas junto; matar `csrss` ou
 * `lsass` derruba a sessão inteira.
 *
 * Nasceu de um estrago real: pedido para fechar o Explorador de Arquivos, o
 * agente matou a árvore do `explorer.exe` e o Edge foi junto, porque tinha
 * sido aberto pela barra de tarefas.
 */
export class ProgramaDoSistema extends Error {
  constructor(nome: string) {
    super(`${nome} faz parte do Windows e não pode ser fechado assim.`)
    this.name = 'ProgramaDoSistema'
  }
}

export class ProgramaNaoAbriu extends Error {
  constructor(nome: string, causa?: unknown) {
    super(`Não consegui abrir ${nome}.`, { cause: causa })
    this.name = 'ProgramaNaoAbriu'
  }
}

/** `DESLIGAR_PERMITIDO` não foi ligado no `.env`. Padrão do sistema. */
export class DesligarNaoPermitido extends Error {
  constructor() {
    super('Não tenho permissão para desligar o computador.')
    this.name = 'DesligarNaoPermitido'
  }
}
