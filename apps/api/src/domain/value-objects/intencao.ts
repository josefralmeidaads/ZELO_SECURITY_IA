import type { Dispositivo } from '../entities/dispositivo.js'
import type { ServicoWeb } from '../ports/navegador.js'
import type { Rotina } from '../entities/rotina.js'
import type { Aplicativo } from './aplicativo.js'
import type { Comando } from './comando.js'
import type { Sensibilidade } from './sensibilidade.js'

/**
 * O que o enunciado quer dizer. Os resultados do `ResolvedorDeIntencao`
 * (apps/api/CLAUDE.md), como união discriminada — assim o compilador cobra o
 * tratamento de cada caso em vez de deixar um cair no `else`.
 *
 * Os cinco caminhos do CLAUDE.md continuam valendo; `RotinaResolvida` e
 * `FatoDitado` são especializações de "não é conversa" que ganharam resposta
 * própria por precisarem de uma.
 */
export type Intencao =
  | PedirRepeticao
  | PedirDesambiguacao
  | RespostaDeErro
  | ComandoResolvido
  | RotinaResolvida
  | FatoDitado
  | PainelPedido
  | CameraGirada
  | PessoaSeguida
  | CamerasReparadas
  | InterfacePedida
  | HoraPedida
  | ProgramaPedido
  | ContaPedida
  | DitadoPedido
  | DesligamentoPedido
  | DescartePedido
  | RotinaEnsinada
  | ProgramaAprendido
  | BuscaNaWeb
  | Conversa

/**
 * O usuário mandou guardar algo sobre ele: "lembre que eu odeio café".
 *
 * Só existe com **gatilho explícito**. Extrair fato de conversa comum
 * construiria um banco de dado pessoal em silêncio, que é o oposto do que o
 * `CLAUDE.md` da raiz promete — lá o usuário sabe o que o agente guarda.
 *
 * A sensibilidade viaja junto porque quem a decide é o domínio, no momento em
 * que o fato nasce. Ver `services/classificador-de-sensibilidade.ts`.
 */
export interface FatoDitado {
  readonly tipo: 'registrar_fato'
  readonly texto: string
  readonly sensibilidade: Sensibilidade
}

/**
 * Os painéis que o agente sabe abrir por voz.
 *
 * Lista fechada de propósito: o resolvedor precisa saber o que existe, e um
 * nome livre viraria "abrindo o quê?" do lado do painel — que é onde não dá
 * mais para perguntar.
 */
export type NomeDePainel =
  | 'historico'
  | 'diagnostico'
  | 'latencia'
  | 'audio'
  | 'frases'
  | 'memoria'
  | 'camera'

/**
 * "Abra o histórico" — o usuário pediu uma camada do painel.
 *
 * Não passa pelo LLM pelo mesmo motivo que o comando de dispositivo não passa
 * (fase 2): perguntado a um modelo, ele responderia "pronto, abri" sem que
 * nada tivesse aberto. A resposta aqui é verdadeira porque o domínio resolveu.
 */
export interface PainelPedido {
  readonly tipo: 'abrir_painel'
  readonly painel: NomeDePainel
  /**
   * "Feche a câmera" — a mesma camada, no sentido contrário.
   *
   * Nasceu junto com a câmera, porque sem ele o pedido de fechar **abria**:
   * "feche a câmera" tem três palavras, e o nome curto sozinho vale como pedido
   * de abrir. Fechar a câmera é também o que devolve a GPU ao Ollama.
   */
  readonly fechar?: true
  /**
   * "Abra a câmera do quintal", "troque para a câmera da entrada" — o nome
   * dito, já sem acento. Quem acha a câmera salva com esse nome é o caso de
   * uso: o resolvedor não sabe quais câmeras existem.
   */
  readonly camera?: string
}

export type DirecaoDaCamera = 'CIMA' | 'BAIXO' | 'ESQUERDA' | 'DIREITA'

/**
 * "Ei Jarvis, as câmeras estão com erro" — reiniciar todas e dizer como
 * ficaram. Pedido do Jose em 2026-10-01, com o painel preso em "não abriu".
 */
export interface CamerasReparadas {
  readonly tipo: 'reparar_cameras'
}

/**
 * "Mova a câmera para a direita" — o PTZ da Entrada, por voz.
 *
 * Não passa pelo LLM pelo motivo de sempre: perguntado, ele diria "movi a
 * câmera" sem ter mexido em nada. Um giro por pedido, do tamanho de segurar o
 * botão do painel por um segundo.
 */
export interface CameraGirada {
  readonly tipo: 'girar_camera'
  readonly direcao: DirecaoDaCamera
}

/**
 * "Siga a pessoa detectada" — a câmera gira sozinha para manter a pessoa no
 * centro do quadro. `ligar: false` é o "pare de seguir".
 *
 * Quem segue é a ponte da câmera, ao lado do YOLO: a decisão precisa do
 * quadro de agora, e ida e volta pela API atrasaria cada passo.
 */
export interface PessoaSeguida {
  readonly tipo: 'seguir_pessoa'
  readonly ligar: boolean
}

/**
 * "Esconda a interface" — deixar só o Core na tela, ou trazer tudo de volta.
 *
 * Separado de `abrir_painel` porque não é uma camada: é o estado da moldura de
 * instrumentos, que fica ou não fica. Enfiar os dois na mesma intenção
 * obrigaria o painel a distinguir "abrir" de "alternar" pelo nome do alvo.
 */
export interface InterfacePedida {
  readonly tipo: 'interface'
  readonly mostrar: boolean
}

/**
 * "Que horas são?" — e o domínio responde, sem passar pelo modelo.
 *
 * Pelo mesmo motivo do comando de dispositivo (fase 4) e do painel: a
 * resposta é determinística, e um modelo de 8B **reescreve**. O prompt já
 * entregava a hora por extenso com a instrução de repetir literalmente, e
 * ainda assim "quinze horas e quatro minutos" voltou como "três da tarde" —
 * a hora errada em quatro minutos, dita com toda a confiança.
 *
 * Perguntar as horas a um gerador de texto é pedir uma paráfrase de um
 * número. O relógio continua indo ao prompt como contexto, para o modelo
 * saber em que dia vive; o que sai daqui é a resposta à pergunta direta.
 */
export interface HoraPedida {
  readonly tipo: 'hora'
  /** Se o usuário pediu o dia junto: "que dia é hoje". */
  readonly comData: boolean
}

/**
 * "Abra o bloco de notas" — e ele abre de verdade (D20).
 *
 * Nasceu de um teste em que o agente **mentiu**: disse ter aberto o bloco de
 * notas, duas vezes, sem nada ter acontecido. É o mesmo defeito do comando de
 * dispositivo na fase 2 — perguntado a um modelo, ele responde que fez.
 *
 * O `aplicativo` já vem da **lista de permissão**, resolvido. Uma intenção que
 * carregasse texto livre transformaria cada falso positivo do wake word numa
 * tentativa de execução, e este projeto já mediu que o reconhecimento de fala
 * não é bom o bastante para ser a única barreira: no mesmo teste, transcrições
 * reais saíram como "E já..." e "Ei, Javis!".
 */
export interface ProgramaPedido {
  readonly tipo: 'abrir_programa'
  readonly aplicativo: Aplicativo
  /**
   * Abrir ou fechar.
   *
   * Os dois na mesma intenção porque o alvo e a permissão são os mesmos: quem
   * pode abrir o bloco de notas pode fechá-lo. Separar em duas daria duas
   * listas para manter em sincronia, e a segunda ficaria desatualizada.
   */
  readonly acao: 'abrir' | 'fechar'
}

/**
 * "Quanto é doze vezes sete?" — e a conta é feita aqui, não pelo modelo.
 *
 * Mesmo raciocínio de `HoraPedida`, e pela mesma prova: um modelo de 8B erra
 * aritmética com toda a confiança, e uma conta errada dita com segurança é
 * pior que um "não sei". A máquina sabe somar; não há motivo para perguntar.
 *
 * O usuário pediu isto como "operações na calculadora". A calculadora abre
 * quando ele pede — mas dirigir a interface dela para somar dois números
 * seria mais frágil e mais lento que fazer a conta e dizer o resultado.
 */
export interface ContaPedida {
  readonly tipo: 'conta'
  readonly esquerda: number
  readonly operador: '+' | '-' | '*' | '/'
  readonly direita: number
}

/**
 * "Escreva no bloco de notas" — e o que for dito vira texto digitado.
 *
 * Um **modo**, e não uma frase: ditar exige dizer várias, e repetir o gatilho
 * a cada uma tornaria o ditado mais lento que escrever à mão. Enquanto está
 * ligado, o que não for ordem de desligar vai para o teclado.
 *
 * Vale só para os aplicativos da lista de permissão, pelo mesmo motivo de
 * D20: teclado sintético é entrada de código por voz, e a janela em foco pode
 * não ser a que o usuário acha que é.
 */
/**
 * "Desligue o computador" — e ele desliga, em dois passos.
 *
 * A ação mais destrutiva que este agente sabe fazer, e a única cujo erro não
 * tem desfazer: um trabalho aberto some junto. O wake word tem falso positivo
 * **medido** neste projeto e o STT confunde palavras; nenhum dos dois é bom o
 * bastante para ser a única barreira entre um ruído e o fim do expediente.
 *
 * Por isso três travas, e nenhuma delas é opcional:
 *
 * 1. **Desligada por padrão.** Sem `DESLIGAR_PERMITIDO=true` no `.env`, o
 *    agente recusa — mesmo ato deliberado fora da aplicação que D20 exige para
 *    abrir programa.
 * 2. **Confirmação num segundo turno.** O `Sessao` do `apps/api/CLAUDE.md` já
 *    diz: "comandos destrutivos nunca herdam confirmação de turno anterior".
 *    Aqui a confirmação é o turno anterior, e ela expira.
 * 3. **Contagem regressiva com cancelamento.** O Windows desliga depois de um
 *    tempo, e "cancele o desligamento" aborta. Uma trava que só existe antes
 *    do comando não protege de quem confirmou por engano.
 */
export interface DesligamentoPedido {
  readonly tipo: 'desligar'
  /** `true` = é a confirmação, não o pedido. */
  readonly confirmado: boolean
  /** "cancele o desligamento" — aborta a contagem em andamento. */
  readonly cancelar: boolean
  /**
   * Exige a confirmação do segundo turno **mesmo com ela desligada**.
   *
   * Existe por uma razão só: quando o pedido veio do classificador de D31, e
   * não das regras. A configuração pode dispensar a confirmação para o que o
   * usuário disse de forma reconhecida — nunca para o que um modelo achou que
   * ele quis dizer.
   *
   * Sem este campo, desligar a confirmação abriria uma rota em que o LLM
   * derruba a máquina. A trava mais forte de D28 viraria a mais fácil de
   * contornar.
   */
  readonly exigeConfirmacao?: boolean
}

export interface DitadoPedido {
  readonly tipo: 'ditado'
  readonly ligado: boolean
  /** Onde escrever. Ausente quando o pedido é para parar. */
  readonly aplicativo?: Aplicativo
}

/**
 * "Sem salvar" — a resposta à pergunta que o programa fez ao ser fechado.
 *
 * Nasceu de um uso real que travou. O agente relatava corretamente que o bloco
 * de notas estava perguntando sobre o texto não salvo, e aí **não havia saída
 * por voz**: "fechar sem salvar" não resolvia como intenção nenhuma, caía em
 * conversa, e — com o ditado ainda ligado — era digitado dentro da própria
 * caixa de diálogo, virando nome de arquivo. Na frase seguinte o modelo
 * respondeu que o bloco de notas tinha sido fechado sem salvar. Não tinha.
 *
 * Por isso é intenção própria e não conversa: a resposta a "fechou?" precisa
 * vir de quem fechou. É a mesma regra de D20, no turno seguinte.
 *
 * Não carrega aplicativo. Quem estava esperando é estado do caso de uso, como
 * na confirmação de desligamento — e por bom motivo: quem acabou de ouvir a
 * pergunta diz "sem salvar", não "feche o bloco de notas sem salvar".
 */
export interface DescartePedido {
  readonly tipo: 'descartar'
  /**
   * O que fazer com o que não foi salvo.
   *
   * Três saídas porque três são as respostas humanas à pergunta "deseja
   * salvar?". Até a segunda versão disto havia só duas, e faltava justamente
   * a que a maior parte das pessoas escolhe.
   */
  readonly decisao: 'descartar' | 'salvar' | 'desistir'
}

/**
 * "Aprenda a abrir o Spotify" — o usuário amplia a lista de permissão falando.
 *
 * D31, passo 2. Isto **não** afrouxa D20: a lista continua sendo a única
 * fonte do que pode abrir, e nada fora dela roda. O que muda é quem a
 * escreve. Antes, um humano num editor de texto; agora, o dono da máquina,
 * dizendo o nome e ouvindo de volta o que foi guardado — inclusive o caminho
 * completo do executável, que é onde um engano apareceria.
 *
 * O nome viaja como texto porque quem procura no disco é a infraestrutura. O
 * domínio não sabe o que está instalado, e não deveria.
 */
export interface ProgramaAprendido {
  readonly tipo: 'aprender_programa'
  /** Como o usuário chamou o programa. */
  readonly nome: string
}

/**
 * "Procure no YouTube a música Grande é o Senhor" — e o navegador abre lá.
 *
 * O serviço vem **resolvido** da lista de conhecidos (D31), nunca como texto
 * livre. O termo é texto do usuário e continua sendo texto até o fim: quem
 * monta o endereço é `enderecoDe`, que o codifica. Uma intenção que
 * carregasse a URL pronta deixaria a garantia na mão de quem a construiu.
 */
export interface BuscaNaWeb {
  readonly tipo: 'buscar_na_web'
  readonly servico: ServicoWeb
  /** Vazio abre a página inicial do serviço. */
  readonly termo: string
}

/**
 * "Ensine que quando eu disser cinema, apague a luz da sala."
 *
 * O usuário cria uma `Rotina` falando — antes só dava pelo painel. O que fica
 * guardado é dele: a frase que ele escolheu e o efeito que ele quis.
 *
 * **Exige o verbo de ensinar, e isso não é cerimônia.** A frase ensinada
 * carrega um comando dentro ("apague a luz da sala"), e sem um marcador
 * explícito no começo o resolvedor encontraria o verbo de ação e apagaria a
 * luz na hora — em vez de ensinar. É o mesmo raciocínio do `FatoDitado`: o que
 * o agente guarda, ele guarda porque foi mandado, nunca por dedução.
 *
 * O gatilho e o efeito viajam como **texto**. Quem os resolve em `Comando` é o
 * caso de uso, que tem a lista de dispositivos em mãos — o resolvedor não faz
 * I/O, e adivinhar aqui qual lâmpada é "a luz da sala" seria decidir sem a
 * casa à vista.
 */
export interface RotinaEnsinada {
  readonly tipo: 'ensinar_rotina'
  /** A frase que vai disparar a rotina, como ele a disse. */
  readonly gatilho: string
  readonly efeito: EfeitoEnsinado
}

/**
 * O que a rotina faz: mexe na casa, ou responde.
 *
 * União e não dois campos opcionais porque são excludentes, e um objeto com os
 * dois vazios não deveria existir nem no tipo.
 */
export type EfeitoEnsinado =
  /** "apague a luz da sala" — vira `Comando` no caso de uso. */
  | { readonly tipo: 'ordem'; readonly texto: string }
  /** "responda que já está tarde" — vira a `resposta` da rotina. */
  | { readonly tipo: 'resposta'; readonly texto: string }

/**
 * Uma frase que dispara vários comandos de uma vez — "cheguei", "boa noite".
 *
 * Fica ao lado de `ComandoResolvido` e não dentro dele porque a resposta é
 * outra: "Pronto, senhor" serve para uma luz; para uma rotina o usuário quer
 * saber **o que** aconteceu, já que ele não nomeou nenhum aparelho.
 */
export interface RotinaResolvida {
  readonly tipo: 'rotina'
  readonly rotina: Rotina
  readonly gatilho: string
  readonly alvos: readonly Dispositivo[]
}

/** 1. A transcrição veio fraca demais para agir sobre ela. */
export interface PedirRepeticao {
  readonly tipo: 'pedir_repeticao'
  readonly confianca: number
}

/**
 * 2. Mais de um alvo possível.
 *
 * "Numa casa com várias luzes, executar no alvo errado é o erro que mais
 * irrita no uso diário. Prefira perguntar a adivinhar." — apps/api/CLAUDE.md
 */
export interface PedirDesambiguacao {
  readonly tipo: 'pedir_desambiguacao'
  readonly candidatos: readonly Dispositivo[]
}

/** 3. O alvo não existe, não responde, ou não faz o que foi pedido. */
export interface RespostaDeErro {
  readonly tipo: 'resposta_de_erro'
  readonly codigo:
    | 'alvo_desconhecido'
    | 'alvo_sem_resposta'
    | 'acao_nao_suportada'
    /** D20: pediu um programa que não está na lista de permissão. */
    | 'programa_nao_permitido'
    /**
     * O classificador nomeou um programa que a fala não contém.
     *
     * Não é o mesmo que "não permitido": o programa existe e está liberado — o
     * que falta é a certeza de que foi ele que o usuário pediu. Acontece
     * quando o Whisper destrói a frase e o modelo, vendo a lista de programas
     * conhecidos, encaixa o pedido no mais próximo que encontra.
     *
     * Perguntar é a resposta certa aí, pelo mesmo motivo do
     * `PedirDesambiguacao`: agir no alvo errado é o erro que mais irrita.
     */
    | 'programa_incerto'
    /**
     * Começou a ensinar uma rotina e a frase não fechou.
     *
     * Erro, e não conversa: o verbo de ensinar já é intenção declarada. Deixar
     * cair no LLM faria o modelo responder "certo, aprendi" sem nada ter sido
     * guardado — a mesma alucinação de execução que a fase 4 tirou dos
     * comandos e D20 tirou dos programas.
     */
    | 'ensino_incompleto'
  readonly mensagem: string
}

/** 4. Intenção reconhecida, alvo único. */
export interface ComandoResolvido {
  readonly tipo: 'comando'
  readonly comando: Comando
  readonly alvo: Dispositivo
}

/** 5. Nada de controle — vai para o LLM. */
export interface Conversa {
  readonly tipo: 'conversa'
}
