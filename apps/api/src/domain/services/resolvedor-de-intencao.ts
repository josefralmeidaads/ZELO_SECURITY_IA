import {
  VOCABULARIO_DE_DISPOSITIVO,
  type Dispositivo,
} from '../entities/dispositivo.js'
import type { Acao } from '../value-objects/acao.js'
import { Comando } from '../value-objects/comando.js'
import { Comodo } from '../value-objects/comodo.js'
import type { Rotina } from '../entities/rotina.js'
import type { Enunciado } from '../value-objects/enunciado.js'
import type { Aplicativo } from '../value-objects/aplicativo.js'
import { interpretarConta } from './interpretar-conta.js'
import type { ServicoWeb } from '../ports/navegador.js'
import type {
  BuscaNaWeb,
  CameraGirada,
  DescartePedido,
  DesligamentoPedido,
  DirecaoDaCamera,
  DitadoPedido,
  EfeitoEnsinado,
  FatoDitado,
  HoraPedida,
  Intencao,
  InterfacePedida,
  NomeDePainel,
  PainelPedido,
  PessoaSeguida,
  ProgramaAprendido,
  ProgramaPedido,
  RespostaDeErro,
  RotinaEnsinada,
  RotinaResolvida,
} from '../value-objects/intencao.js'
import {
  contemExpressao,
  contemExpressaoParecida,
  depoisDaExpressao,
  normalizar,
  palavras,
} from '../value-objects/texto.js'
import { classificarSensibilidade } from './classificador-de-sensibilidade.js'

/**
 * Como se manda o agente guardar algo, em voz alta.
 *
 * **Só com gatilho explícito.** Extrair fato de conversa comum construiria um
 * banco de dado pessoal em silêncio — o oposto do que o `CLAUDE.md` da raiz
 * promete. Aqui o usuário sempre sabe que acabou de guardar algo, porque ele
 * pediu e o agente repete o que guardou.
 *
 * "lembra que" entra apesar de ser também a forma interrogativa mais comum
 * ("lembra que eu te falei?"). Na fala imperativa brasileira ela é frequente
 * demais para ficar de fora, e o falso positivo é barato: o agente lê de volta
 * o que guardou, e apagar é um clique. O ponto de interrogação, quando o
 * Whisper o transcreve, já filtra a maior parte desses casos.
 */
const GATILHOS_DE_FATO: readonly string[] = [
  'lembre que',
  'lembra que',
  'lembre se de que',
  'anote que',
  'anota que',
  'anota ai que',
  'guarde que',
  'guarda que',
  'grave que',
  'grava que',
  'nao esqueca que',
  'nao esquece que',
]

/**
 * Como se pede para abrir um painel, em voz alta.
 *
 * Os nomes vêm normalizados (sem acento, minúsculas) porque é assim que
 * `contemExpressao` compara — "histórico" e "historico" casam pela mesma
 * entrada, e o STT devolve as duas formas.
 *
 * "painel" sozinho abre o histórico: é a tela que o `apps/web/CLAUDE.md` chama
 * de "a mais útil do projeto", e quem diz só "abra o painel" quer ver o que
 * aconteceu, não a configuração de áudio.
 */
const VERBOS_DE_ABRIR: readonly string[] = [
  'abra',
  'abre',
  'abrir',
  // "Abro" é primeira pessoa e ninguém manda assim — mas foi o que o Whisper
  // transcreveu de um "abra" real. Só vira execução com nome de aplicativo
  // junto, então o custo de aceitá-lo é zero e o de recusá-lo foi um pedido
  // perdido.
  'abro',
  'mostre',
  'mostra',
  'mostrar',
  'exiba',
  'exibe',
  'exibir',
]

/**
 * Como se manda esconder ou mostrar a moldura de instrumentos.
 *
 * "interface" e "instrumentos" ficam fora da lista de painéis de propósito:
 * eles não abrem camada nenhuma, e sim ligam e desligam o que fica ao redor do
 * Core.
 */
/**
 * Como se pergunta a hora.
 *
 * Casa por expressão inteira, não por palavra solta: "hora" sozinha aparece em
 * "na hora certa" e "hora de dormir", e responder o relógio ali seria o agente
 * atropelando a conversa.
 */
const PEDIDOS_DE_HORA: readonly string[] = [
  'que horas sao',
  'que hora e',
  'que horas e',
  'qual a hora',
  'qual e a hora',
  'qual o horario',
  'qual e o horario',
  'me diga as horas',
  'diga as horas',
  'me diz as horas',
  'as horas',
]

/** "Que dia é hoje" — mesma pergunta, outra unidade. */
const PEDIDOS_DE_DATA: readonly string[] = [
  'que dia e hoje',
  'que dia e',
  'qual a data',
  'qual e a data',
  'que data e hoje',
  'em que dia estamos',
]

/**
 * Palavras que denunciam que o usuario esta falando de um **programa**.
 *
 * Isto NAO e a lista de permissao -- e vocabulario. A lista de permissao
 * mora em configuracao (D20, restricao 2) e diz o que pode abrir; esta lista
 * diz o que *soa* como pedido de programa, para o resolvedor poder recusar em
 * vez de deixar cair em `Conversa`.
 *
 * A diferenca importa e e a restricao 3 de D20: sem ela, "abra o navegador"
 * com o navegador fora da lista iria para o LLM, e o LLM responderia "pronto,
 * abri" -- que e exatamente a mentira que originou a decisao.
 */
/**
 * "Desligue o computador" — a unica ordem cujo erro nao tem desfazer.
 *
 * Casa por expressao inteira e exige o **alvo**: "desligue" sozinho e ordem de
 * apagar luz, e desligar a maquina por causa de um verbo solto seria o pior
 * falso positivo que este agente poderia ter.
 */
const PEDIDOS_DE_DESLIGAR: readonly string[] = [
  'desligue o computador',
  'desliga o computador',
  'desligar o computador',
  // Primeira pessoa, e ninguém manda assim — mas foi o que o Whisper
  // transcreveu de um "desligue" real, e o pedido caiu no LLM, que respondeu
  // "isso é função do sistema, não minha" e inventou um status de máquina.
  // Mesmo caso do "abro" em `VERBOS_DE_ABRIR`.
  //
  // Aceitá-los é barato **porque o primeiro turno só pergunta**: nada desliga
  // sem a confirmação do turno seguinte. O preço de um falso positivo aqui é
  // uma pergunta a mais, não uma máquina desligando.
  'desligo o computador',
  'desligo o pc',
  'desligo a maquina',
  'desligue esse computador',
  'desliga esse computador',
  'pode desligar o computador',
  'desligue a maquina',
  'desliga a maquina',
  'desligue o pc',
  'desliga o pc',
  'desligar o pc',
  'encerre o computador',
  'encerra o computador',
]

/** A confirmacao do segundo turno. Curta, porque e dita sob pressao. */
const CONFIRMACOES: readonly string[] = [
  // A frase que o agente **pede**, a pedido do Jose. Longa de propósito: uma
  // expressão de cinco palavras não sai por acidente nem de um wake word
  // disparado por ruído, que é o risco que a confirmação existe para cobrir.
  'confirmar o desligamento do computador',
  'confirmo o desligamento do computador',
  'confirmar o desligamento',
  'confirmo o desligamento',
  // As curtas continuam valendo. Recusá-las recriaria o defeito que acabou de
  // ser corrigido: o usuário responde algo razoável, não é reconhecido, e o
  // modelo responde outra coisa com a máquina esperando.
  'confirmar',
  'confirmo',
  'confirmado',
  // "Confirma!" foi o que o Jose disse, e o que o Whisper transcreveu. Fora
  // da lista, caiu em conversa e o modelo respondeu a data do dia.
  //
  // Ampliar aqui é seguro por construção: a confirmação **só significa alguma
  // coisa quando há um desligamento pendente**, e o caso de uso checa isso.
  // Dita sozinha, a resposta é "não há nada para confirmar, senhor".
  'confirma',
  'confirmando',
  'confirmada',
  'confirmo sim',
  'sim confirmo',
  'pode confirmar',
  'esta confirmado',
  'pode desligar',
  'pode sim',
  'sim pode desligar',
  'desligue sim',
  'isso mesmo',
]

const CANCELAMENTOS: readonly string[] = [
  'cancele o desligamento',
  'cancela o desligamento',
  'cancelar o desligamento',
  'nao desligue',
  'nao desliga',
  'cancele',
  'cancela',
  'para tudo',
]

const VERBOS_DE_FECHAR: readonly string[] = [
  'feche',
  'fecha',
  'fechar',
  'encerre',
  'encerra',
  'encerrar',
]

/**
 * "Sem salvar" — a resposta falada à caixa de diálogo que barrou o fechamento.
 *
 * Casa por expressão inteira, sem tolerância a letra: descartar apaga trabalho,
 * e o critério aqui é o do desligamento, não o dos aplicativos. "Salvar" e
 * "salgar" diferem por uma letra, e a tolerância que ajuda a achar "bloco de
 * notas" aqui só aumentaria a chance de jogar fora o que o usuário escreveu.
 */
const PEDIDOS_DE_DESCARTE: readonly string[] = [
  'sem salvar',
  'nao salve',
  'nao salva',
  'nao salvar',
  'nao precisa salvar',
  'nao quero salvar',
  'descarte',
  'descarta',
  'descartar',
  'pode descartar',
  'pode fechar sem salvar',
]

/**
 * "Salve e feche" — a terceira saída, e a que mais gente escolhe.
 *
 * Vem antes das outras duas na leitura porque contém as duas: "salve e feche"
 * tem "feche" dentro, e "salvando" tem "salva".
 */
const PEDIDOS_DE_SALVAR: readonly string[] = [
  'salve e feche',
  'salva e fecha',
  'salvar e fechar',
  'salve antes',
  'salve primeiro',
  'salve e depois feche',
  'pode salvar',
  'quero salvar',
  'salve',
  'salva',
  'salvando',
]

/** "Deixe aberto" — desistiu de fechar, e o que não foi salvo continua lá. */
const DESISTENCIAS_DE_FECHAR: readonly string[] = [
  'deixe aberto',
  'deixa aberto',
  'deixe assim',
  'deixa assim',
  'nao feche',
  'nao fecha',
  'cancele o fechamento',
  'cancela o fechamento',
  'esquece',
  'deixa pra la',
]

/**
 * O verbo que declara "o que vem agora é para guardar, não para fazer".
 *
 * Sem ele não há como ensinar por voz. A frase ensinada **contém** um comando
 * — "ensine que quando eu disser cinema, apague a luz da sala" tem "apague a
 * luz da sala" dentro —, e um resolvedor sem marcador explícito acharia o
 * verbo de ação e apagaria a luz na hora. O marcador é o que separa falar
 * sobre uma ordem de dá-la.
 */
const VERBOS_DE_ENSINAR: readonly string[] = [
  'ensine',
  'ensina',
  'ensinar',
  'aprenda',
  'aprende',
  'decore',
  'decora',
]

/**
 * O que vem antes do nome do programa a aprender.
 *
 * Formas com e sem o "a" porque as duas aparecem na fala, e o Whisper come a
 * preposição com frequência: "aprenda abrir o Spotify" é transcrição real de
 * "aprenda a abrir".
 */
const MARCADORES_DE_PROGRAMA: readonly string[] = [
  'a abrir o',
  'a abrir a',
  'a abrir',
  'abrir o',
  'abrir a',
  'abrir',
  'a executar o',
  'a executar',
]

/** Onde o gatilho começa, depois do verbo de ensinar. */
const MARCADORES_DE_GATILHO: readonly string[] = [
  'quando eu disser',
  'quando eu falar',
  'sempre que eu disser',
  'sempre que eu falar',
  'toda vez que eu disser',
  'toda vez que eu falar',
  'se eu disser',
  'se eu falar',
]

/**
 * Verbos de fala: a rotina responde em vez de mexer na casa.
 *
 * `Rotina.resposta` já existia para isso — "acorda criança" só fala. Aqui é o
 * mesmo recurso, alcançável por voz.
 */
const VERBOS_DE_RESPOSTA: readonly string[] = [
  'responda',
  'responde',
  'diga',
  'fale',
  'avise',
  'avisa',
]

/**
 * Como se manda procurar algo num serviço web, em voz alta.
 *
 * O verbo vem **antes** do serviço na fala natural ("procure no YouTube..."),
 * e o termo vem depois do nome do serviço. É por isso que a busca é achada em
 * duas etapas: primeiro o par verbo+serviço, depois o que sobrou.
 *
 * "toque" e "coloque" entram porque é assim que se pede música — e é o pedido
 * que originou tudo isto.
 */
const VERBOS_DE_BUSCAR: readonly string[] = [
  'procure',
  'procura',
  'procurar',
  'pesquise',
  'pesquisa',
  'pesquisar',
  'busque',
  'busca',
  'buscar',
  'toque',
  'toca',
  'tocar',
  'coloque',
  'coloca',
  'colocar',
  'abra',
  'abre',
  'abrir',
]

/**
 * Palavras que ligam o serviço ao que se procura, e que não são o termo.
 *
 * "procure no youtube **a música** grande é o senhor" — sem podá-las, a busca
 * iria com "a música" dentro, o que piora o resultado sem ajudar ninguém.
 */
const RUIDO_ANTES_DO_TERMO: readonly string[] = [
  'a musica',
  'a música',
  'o video',
  'o vídeo',
  'a cancao',
  'a canção',
  'o clipe',
  'por',
  'pelo',
  'pela',
]

/** Como se liga e desliga o ditado. */
const PEDIDOS_DE_DITADO: readonly string[] = [
  'escreva no',
  'escreve no',
  'escrever no',
  'digite no',
  'digita no',
  'digitar no',
  'anote no',
  'anota no',
  'modo ditado',
  'comece a escrever',
  'comeca a escrever',
]

const FIM_DO_DITADO: readonly string[] = [
  'pare de escrever',
  'para de escrever',
  'parar de escrever',
  'pare de digitar',
  'para de digitar',
  'chega de escrever',
  'fim do ditado',
  'encerre o ditado',
]

const PALAVRAS_DE_PROGRAMA: readonly string[] = [
  'programa',
  'aplicativo',
  'aplicacao',
  'app',
  'bloco de notas',
  'notepad',
  'calculadora',
  'navegador',
  'explorador de arquivos',
  'gerenciador de tarefas',
  'terminal',
  'prompt de comando',
  'editor',
  'planilha',
]

const ALVOS_DA_INTERFACE: readonly string[] = [
  'interface',
  'instrumentos',
  'paineis',
  'painel lateral',
]

const VERBOS_DE_ESCONDER: readonly string[] = [
  'esconda',
  'esconde',
  'esconder',
  'oculte',
  'oculta',
  'ocultar',
  'some com',
  'tire',
  'tira',
  'tirar',
  'fecha',
  'feche',
  'fechar',
]

/** Os nomes da câmera — os mesmos da camada, com o "câmara" do Whisper. */
const NOMES_DA_CAMERA: readonly string[] = ['camera', 'cameras', 'camara']

/**
 * Verbos de girar a câmera. "Olha" fica de fora de propósito: em português é
 * interjeição antes de ser verbo, e "olha, lá embaixo" giraria a câmera.
 */
const VERBOS_DE_GIRAR: readonly string[] = [
  'mova',
  'move',
  'mover',
  'movimente',
  'movimenta',
  'movimentar',
  'vire',
  'vira',
  'virar',
  'gire',
  'gira',
  'girar',
  'aponte',
  'aponta',
  'apontar',
]

const DIRECOES_FALADAS: readonly {
  readonly direcao: DirecaoDaCamera
  readonly formas: readonly string[]
}[] = [
  { direcao: 'DIREITA', formas: ['direita'] },
  { direcao: 'ESQUERDA', formas: ['esquerda'] },
  { direcao: 'CIMA', formas: ['cima', 'acima'] },
  { direcao: 'BAIXO', formas: ['baixo', 'abaixo'] },
]

/** Verbos que já dizem a direção: "suba a câmera", "desça a câmera". */
const DIRECOES_IMPLICITAS: readonly {
  readonly direcao: DirecaoDaCamera
  readonly formas: readonly string[]
}[] = [
  { direcao: 'CIMA', formas: ['suba', 'sobe', 'subir', 'levante', 'levanta'] },
  {
    direcao: 'BAIXO',
    formas: ['desça', 'desce', 'descer', 'abaixe', 'abaixa'],
  },
]

/**
 * "Mova para a direita" sem dizer "câmera" — só em frase curta. Quatro pega
 * "vire para a esquerda" e deixa de fora "mova o sofá para baixo".
 */
const LIMITE_DE_GIRO_SEM_CAMERA = 4

/**
 * O chamado não conta como palavra do pedido: o Whisper às vezes transcreve o
 * "Zelo" junto, e "Zelo, mova para a direita" é tão curto quanto sem ele.
 */
// "Zelo" e o que o Whisper faz dele ("selo", "zélo" sem acento); "jarvis" fica
// enquanto o modelo de ativação for o `hey_jarvis`.
const CHAMADOS: ReadonlySet<string> = new Set([
  'ei',
  'hey',
  'zelo',
  'selo',
  'zelu',
  'jarvis',
  'javis',
])

const VERBOS_DE_SEGUIR: readonly string[] = [
  'siga',
  'segue',
  'seguir',
  'acompanhe',
  'acompanha',
  'acompanhar',
  'rastreie',
  'rastreia',
  'rastrear',
]

const ALVOS_DE_SEGUIR: readonly string[] = [
  'pessoa',
  'pessoas',
  'ele',
  'ela',
  'alguem',
  'visitante',
  ...NOMES_DA_CAMERA,
]

const PARAR_DE_SEGUIR: readonly string[] = [
  'pare de seguir',
  'para de seguir',
  'parar de seguir',
  'deixe de seguir',
  'deixa de seguir',
  'nao siga',
  'pare de acompanhar',
  'para de acompanhar',
  'pare de rastrear',
  'para de rastrear',
]

/**
 * Até quantas palavras um enunciado pode ter para o nome do painel sozinho
 * valer como pedido. Ver `painelPedido`.
 */
const LIMITE_DE_PEDIDO_CURTO = 3

/**
 * "Troque para a câmera da entrada", "passe para a do quintal" — trocar de
 * câmera é pedido de abrir a outra. Só vale com o nome de uma câmera junto.
 */
const VERBOS_DE_TROCAR_CAMERA: readonly string[] = [
  'troque',
  'troca',
  'trocar',
  'mude',
  'muda',
  'mudar',
  'passe',
  'passa',
  'passar',
  'coloque',
  'coloca',
  'bote',
  'bota',
  'veja',
  'ver',
]

/** O que diz que a câmera está com problema: "erro", "não abre", "travou". */
const PROBLEMA_NA_CAMERA =
  /\b(erro|errada|errado|problema|travad\w*|travou|travaram|caiu|cairam|parou|pararam|quebrad\w*|falhando|offline|fora do ar|nao (?:abre|abrem|funciona|funcionam|conecta|conectam|carrega|carregam|liga|ligam|aparece|aparecem|mostra|mostram))\b/

/**
 * O que manda consertar: "reinicie as câmeras", "corrija a câmera", "resete
 * as câmeras" — o verbo do pedido do aviso de câmera fora do ar (2026-10-02).
 */
const CONSERTO_DA_CAMERA =
  /\b(reinici\w*|consert\w*|corrij\w*|corrig\w*|arrum\w*|repar\w*|reconect\w*|religu\w*|religa\w*|res+et\w*)\b/

/**
 * "As câmeras estão com erro", "reinicie as câmeras", "a câmera não abre" —
 * com o nome da câmera e um problema ou um conserto na mesma frase.
 */
export function pedeReparoDasCameras(texto: string): boolean {
  const limpo = normalizar(texto)
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!/\bcam(?:era|ara)s?\b/.test(limpo)) return false
  return PROBLEMA_NA_CAMERA.test(limpo) || CONSERTO_DA_CAMERA.test(limpo)
}

/** O que sobra no fim da frase e não é nome: "do quintal, por favor". */
const CAUDA_SEM_NOME =
  /\s+(?:por favor|agora|ai|pra mim|para mim|rapidinho|ja)$/

/**
 * O nome dito depois de "câmera": "a câmera do quintal" → "quintal".
 *
 * Sem nome — "abra a câmera" — devolve nada, e o painel abre a principal.
 */
export function nomeDaCameraFalado(texto: string): string | undefined {
  // Sem acento e sem pontuação: o Whisper fecha a frase com ponto e vírgula.
  const limpo = normalizar(texto)
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const achado =
    /\bcam(?:era|ara)s?\s+(?:d[aeo]s?\s+)?([a-z0-9][a-z0-9 ]*)$/.exec(limpo)
  let nome = achado?.[1]?.trim()
  if (nome === undefined) return undefined
  while (CAUDA_SEM_NOME.test(nome)) nome = nome.replace(CAUDA_SEM_NOME, '')
  return nome === '' ? undefined : nome
}

const PAINEIS: readonly {
  readonly painel: NomeDePainel
  readonly nomes: readonly string[]
}[] = [
  {
    painel: 'historico',
    nomes: ['historico', 'linha do tempo', 'painel', 'interacoes'],
  },
  { painel: 'diagnostico', nomes: ['diagnostico', 'status'] },
  { painel: 'latencia', nomes: ['latencia', 'desempenho'] },
  { painel: 'audio', nomes: ['audio', 'microfone', 'som', 'dispositivos'] },
  { painel: 'frases', nomes: ['frases', 'rotinas'] },
  { painel: 'memoria', nomes: ['memoria', 'fatos'] },
  // "Câmara" é como o Whisper às vezes escreve "câmera" — e o nome do aparelho
  // não muda nada: só existe a da Entrada.
  { painel: 'camera', nomes: ['camera', 'cameras', 'camara'] },
]

/**
 * Como se pede cada ação em voz alta, em português do Brasil.
 *
 * Imperativo e infinitivo, porque as duas formas aparecem na fala natural
 * ("apague a luz" e "pode apagar a luz"). Terceira pessoa entra porque o STT
 * confunde "acenda" com "acende" o tempo todo.
 */
const VERBOS: readonly {
  readonly acao: Acao
  readonly formas: readonly string[]
}[] = [
  {
    acao: 'ligar',
    formas: ['acenda', 'acende', 'acender', 'ligue', 'liga', 'ligar'],
  },
  {
    acao: 'desligar',
    formas: ['apague', 'apaga', 'apagar', 'desligue', 'desliga', 'desligar'],
  },
]

/**
 * Todo verbo que abre uma ordem — o vocabulário inteiro, não o da casa.
 *
 * Responde a "este pedaço de frase é um pedido por si só?", e dois lugares
 * dependem disso:
 *
 * 1. **Onde termina o gatilho e começa o efeito**, quando não há vírgula. O
 *    Whisper pontua quando quer, e "quando eu disser cinema apague a luz"
 *    chega inteiro com frequência. O primeiro verbo de ordem é o corte natural.
 * 2. **Se uma metade que falhou era um efeito de verdade** (D31, passo 5).
 *    "Apague a luz da sala **e abra o Photoshop**" tem duas ordens, e a segunda
 *    sem alvo conhecido precisa derrubar a rotina inteira — enquanto "apague a
 *    luz da sala **e da cozinha**" tem uma ordem só, e a segunda metade é
 *    continuação do alvo. Confundir os dois guarda meia rotina em silêncio, que
 *    é o pior desfecho possível: ela fica na lista e faz metade todo dia.
 *
 * Uma lista só para os dois porque a pergunta é a mesma, e porque tê-las
 * separadas já custou caro: a versão anterior do corte conhecia acender, apagar
 * e responder, mas **não abrir e fechar**. Sem vírgula, "quando eu disser subir
 * deve abrir o docker" não achava corte nenhum, o ensino falhava, e o segundo
 * passe lia a frase inteira como um pedido para aprender um programa chamado
 * "docker e o insômeno". Abrir programa é ordem tanto quanto acender luz.
 */
const VERBOS_DE_ORDEM: ReadonlySet<string> = new Set([
  ...VERBOS.flatMap((verbo) => verbo.formas),
  ...VERBOS_DE_RESPOSTA,
  ...VERBOS_DE_ABRIR,
  ...VERBOS_DE_FECHAR,
  ...VERBOS_DE_BUSCAR,
])

/** A frase começa com verbo de ordem? Ver `VERBOS_DE_ORDEM`. */
export function abreOrdem(texto: string): boolean {
  return VERBOS_DE_ORDEM.has(normalizar(texto.trim().split(/\s+/)[0] ?? ''))
}

/**
 * Traduz `Enunciado` + dispositivos conhecidos em `Intencao` tipada.
 *
 * Os cinco caminhos de apps/api/CLAUDE.md, nesta ordem:
 *
 * ```
 * 1. confiança da transcrição < LIMIAR       → PedirRepeticao
 * 2. intenção ambígua entre 2+ alvos         → PedirDesambiguacao
 * 3. alvo não existe ou está offline         → RespostaDeErro clara
 * 4. intenção reconhecida com alvo único     → Comando
 * 5. nenhuma intenção de controle detectada  → Conversa (vai para o LLM)
 * ```
 *
 * Serviço de domínio, sem I/O: recebe a lista de dispositivos pronta. É isto
 * que impede o `if` de acabar dentro do adapter da casa — o defeito que
 * `docs/planejamento.md` §2 condena.
 *
 * **Por que regra e não LLM.** Medido na fase 2: perguntado "acenda a luz da
 * sala", o modelo respondeu "A luz da sala está acesa, senhor" sem que
 * existisse lâmpada alguma. Um comando de dispositivo precisa ser reconhecido
 * antes de chegar ao LLM, não por ele.
 */
export class ResolvedorDeIntencao {
  constructor(private readonly limiarDeConfianca: number) {}

  resolver(
    enunciado: Enunciado,
    dispositivos: readonly Dispositivo[],
    rotinas: readonly Rotina[] = [],
    // A lista de permissão de D20 entra como argumento, e não como campo do
    // resolvedor: ela é dado de configuração, e quem a carrega é a composition
    // root. Um resolvedor que a guardasse precisaria ser recriado para a lista
    // mudar.
    aplicativos: readonly Aplicativo[] = [],
    // Os serviços web conhecidos (D31). Argumento pelo mesmo motivo da lista
    // de aplicativos: é o adapter que sabe o que consegue abrir, e um
    // resolvedor que guardasse a lista precisaria ser recriado para ela mudar.
    servicos: readonly ServicoWeb[] = [],
  ): Intencao {
    const texto = enunciado.texto

    // 1. Transcrição fraca: perguntar de novo custa menos que agir errado.
    if (
      enunciado.confianca !== undefined &&
      enunciado.confianca < this.limiarDeConfianca
    ) {
      return { tipo: 'pedir_repeticao', confianca: enunciado.confianca }
    }

    // **Ensino antes de tudo o mais**, e por um motivo forte: a frase ensinada
    // carrega um comando dentro. "Ensine que quando eu disser cinema, apague a
    // luz da sala" tem "apague a luz da sala" ali; qualquer regra que a
    // interceptasse antes apagaria a luz em vez de guardar a rotina.
    // Programa antes de rotina: os dois começam com verbo de ensinar, e
    // "aprenda a abrir o Spotify" não tem "quando eu disser" — sem esta ordem
    // cairia no ensino de rotina e voltaria como "não entendi o gatilho".
    const programaNovo = this.programaAprendido(texto)
    if (programaNovo !== undefined) return programaNovo

    const ensino = this.rotinaEnsinada(texto)
    if (ensino !== undefined) return ensino

    // Fato antes de rotina, e antes de verbo. As duas ordens têm motivo:
    //
    // Antes de rotina porque o gatilho de rotina casa por trecho: quem ensinou
    // a frase "café" veria "lembre que eu gosto de café" acionar a rotina em
    // vez de guardar o fato. O gatilho de fato é um verbo explícito no começo
    // da intenção — ele ganha.
    //
    // Antes de verbo porque "lembre que a luz da sala fica acesa" é um fato
    // sobre a casa, não um pedido para acender coisa alguma.
    const fato = this.fatoDitado(texto)
    if (fato !== undefined) return fato

    // Antes de rotina pelo mesmo motivo do fato: gatilho de rotina casa por
    // trecho, e quem ensinou a frase "som" veria "mostre o som" acionar a
    // rotina em vez de abrir a camada de áudio.
    // Antes do painel: "mostre os instrumentos" tem verbo de abrir, e sem
    // esta ordem cairia na busca de camada e não acharia nada.
    // Antes da interface e do painel: "que horas são" não tem verbo de abrir,
    // mas a checagem é barata e a resposta é a mais determinística que existe
    // aqui — quanto mais cedo sai do caminho do LLM, menos chance de virar
    // paráfrase.
    const hora = this.horaPedida(texto)
    if (hora !== undefined) return hora

    // Antes da interface e do painel: "abra o bloco de notas" tem verbo de
    // abrir, e sem esta ordem o pedido cairia na busca de camada, não acharia
    // nada, e seguiria para o LLM — que responderia que abriu.
    // Ditado antes de programa: "escreva no bloco de notas" tem o nome de um
    // aplicativo dentro, e sem esta ordem viraria pedido de abrir.
    // Antes de tudo: e a unica ordem cujo erro nao tem desfazer, e qualquer
    // outra regra que a interceptasse antes seria uma chance a mais de o
    // pedido virar outra coisa.
    const desligamento = this.desligamentoPedido(texto)
    if (desligamento !== undefined) return desligamento

    // Antes de programa: "feche o bloco de notas sem salvar" tem verbo de
    // fechar e nome de aplicativo, e sem esta ordem viraria mais uma tentativa
    // de fechar educadamente — a mesma que já esbarrou na caixa de diálogo.
    //
    // Antes de ditado pelo mesmo motivo de sempre: com o ditado ligado,
    // qualquer coisa que caia em `conversa` vira texto digitado, e foi assim
    // que "fechar sem salvar" acabou dentro da caixa de salvamento.
    const descarte = this.descartePedido(texto)
    if (descarte !== undefined) return descarte

    const ditado = this.ditadoPedido(texto, aplicativos)
    if (ditado !== undefined) return ditado

    // Busca antes de programa: "abra o YouTube" tem verbo de abrir, e sem esta
    // ordem cairia na lista de aplicativos — onde YouTube não está, e nem
    // deveria estar. É site, não programa instalado.
    const busca = this.buscaPedida(texto, servicos)
    if (busca !== undefined) return busca

    const programa = this.programaPedido(texto, aplicativos)
    if (programa !== undefined) return programa

    // Conta depois de programa e antes de rotina: "menos" e "mais" aparecem em
    // frase comum, e o interpretador só devolve algo quando acha número dos
    // dois lados do operador.
    const conta = interpretarConta(texto)
    if (conta !== undefined) return conta

    const interface_ = this.interfacePedida(texto)
    if (interface_ !== undefined) return interface_

    // Antes do painel: "câmera para a direita" tem o nome da camada e só
    // quatro palavras — sem esta ordem, abriria a câmera em vez de girá-la.
    // Antes do giro e do painel: "a câmera não abre" tem o nome da camada.
    if (pedeReparoDasCameras(texto)) return { tipo: 'reparar_cameras' }

    const seguir = this.seguirPedido(texto)
    if (seguir !== undefined) return seguir

    const giro = this.giroPedido(texto)
    if (giro !== undefined) return giro

    const painel = this.painelPedido(texto)
    if (painel !== undefined) return painel

    // Rotina antes de verbo: "boa noite" e "cheguei" não têm verbo de
    // controle, e sem esta checagem cairiam em `Conversa` — o LLM responderia
    // "boa noite, senhor" sem apagar luz nenhuma.
    const rotina = this.rotinaPedida(texto, rotinas)
    if (rotina !== undefined) return rotina

    const acao = this.acaoPedida(texto)
    // 5. Sem verbo de controle não há o que executar.
    if (acao === undefined) return { tipo: 'conversa' }

    const candidatos = this.candidatos(texto, dispositivos)

    if (candidatos.length === 0) {
      // Verbo sozinho não faz comando: "ligue para minha mãe" é conversa.
      // Só vira erro quando o enunciado fala de um aparelho que não existe.
      const falaDeAparelho = VOCABULARIO_DE_DISPOSITIVO.some((palavra) =>
        contemExpressao(texto, palavra),
      )
      if (!falaDeAparelho) return { tipo: 'conversa' }

      return {
        tipo: 'resposta_de_erro',
        codigo: 'alvo_desconhecido',
        mensagem: 'Não encontrei esse dispositivo, senhor.',
      }
    }

    // 2. Vários alvos possíveis: perguntar, nunca adivinhar.
    if (candidatos.length > 1) {
      return { tipo: 'pedir_desambiguacao', candidatos }
    }

    const alvo = candidatos[0]
    if (alvo === undefined) return { tipo: 'conversa' }

    // 3. Alvo existe mas não serve, ou não responde.
    if (!alvo.aceita(acao)) {
      return {
        tipo: 'resposta_de_erro',
        codigo: 'acao_nao_suportada',
        mensagem: `${alvo.nome} não faz isso, senhor.`,
      }
    }
    if (!alvo.estado.alcancavel) {
      return {
        tipo: 'resposta_de_erro',
        codigo: 'alvo_sem_resposta',
        mensagem: `${alvo.nome} não está respondendo, senhor.`,
      }
    }

    // 4. Alvo único, ação suportada.
    return { tipo: 'comando', comando: Comando.de(acao, alvo.id), alvo }
  }

  /**
   * A rotina cujo gatilho mais longo casa com o enunciado.
   *
   * Mais longo desempata: se "boa noite" e "boa noite a todos" forem gatilhos
   * de rotinas diferentes, a específica ganha. Sem isso a ordem do arquivo de
   * configuração decidiria, o que é acidente e não regra.
   */
  private rotinaPedida(
    texto: string,
    rotinas: readonly Rotina[],
  ): RotinaResolvida | undefined {
    let melhor: { rotina: Rotina; gatilho: string } | undefined

    for (const rotina of rotinas) {
      const gatilho = rotina.gatilhoEm(texto)
      if (gatilho === undefined) continue
      if (melhor === undefined || gatilho.length > melhor.gatilho.length) {
        melhor = { rotina, gatilho }
      }
    }

    if (melhor === undefined) return undefined
    return {
      tipo: 'rotina',
      rotina: melhor.rotina,
      gatilho: melhor.gatilho,
      alvos: [],
    }
  }

  /**
   * "Lembre que eu odeio café" → guardar "eu odeio café".
   *
   * O trecho guardado sai do texto **original**, com acento e caixa: o painel
   * mostra o que você disse, não uma versão normalizada dele.
   *
   * Pergunta não é pedido. "Lembra que eu te falei do café?" começa igual a um
   * gatilho e não quer guardar nada; quando o Whisper transcreve o ponto de
   * interrogação, dá para separar os dois sem custo nenhum.
   */
  private fatoDitado(texto: string): FatoDitado | undefined {
    if (texto.includes('?')) return undefined

    for (const gatilho of GATILHOS_DE_FATO) {
      const dito = depoisDaExpressao(texto, gatilho)
      if (dito === undefined) continue

      // Gatilho sem conteúdo ("lembre que...") não é fato: vai para o LLM, que
      // pergunta o que era. Guardar uma palavra solta encheria a memória de
      // ruído que a busca depois recupera para tudo.
      if (palavras(dito).length < 2) return undefined

      return {
        tipo: 'registrar_fato',
        texto: dito,
        sensibilidade: classificarSensibilidade(dito),
      }
    }

    return undefined
  }

  /**
   * "Esconda a interface" → deixar só o Core; "mostre" → trazer de volta.
   *
   * Exige verbo e alvo, como o painel: "a interface está boa" é conversa.
   */
  /**
   * "Que horas são?" → o domínio responde, e o modelo não vê a pergunta.
   *
   * Não é preciosismo de arquitetura: o prompt já mandava a hora por extenso
   * com a instrução de repetir literalmente, e o modelo devolveu "três da
   * tarde" para as quinze horas e quatro minutos. Errou por quatro minutos,
   * com toda a confiança, num dado que a máquina sabe exatamente.
   */
  private horaPedida(texto: string): HoraPedida | undefined {
    if (PEDIDOS_DE_HORA.some((pedido) => contemExpressao(texto, pedido))) {
      return { tipo: 'hora', comData: false }
    }
    if (PEDIDOS_DE_DATA.some((pedido) => contemExpressao(texto, pedido))) {
      return { tipo: 'hora', comData: true }
    }
    return undefined
  }

  /**
   * "Abra o bloco de notas" → abre, se e somente se estiver na lista.
   *
   * As duas metades importam igualmente. A primeira executa o que é permitido;
   * a segunda **recusa em voz alta** o que não é, em vez de deixar cair em
   * `Conversa` e o modelo inventar que abriu (D20, restrição 3).
   */
  private programaPedido(
    texto: string,
    aplicativos: readonly Aplicativo[],
  ): ProgramaPedido | RespostaDeErro | undefined {
    const fechar = VERBOS_DE_FECHAR.some((verbo) =>
      contemExpressao(texto, verbo),
    )
    const abrir = VERBOS_DE_ABRIR.some((verbo) => contemExpressao(texto, verbo))
    if (!abrir && !fechar) return undefined

    const acao = fechar ? 'fechar' : 'abrir'

    // Tolerante aqui, e exato no resto do resolvedor.
    //
    // Três tentativas seguidas de abrir o bloco de notas falharam por uma
    // letra: "bloco de nota", "bloco de nodas", "bloco de...". As três caíram
    // em conversa, e o modelo respondeu que tinha aberto — a mentira que D20
    // existe para impedir. Exigir grafia exata de palavra falada é exigir do
    // STT uma precisão que ele não tem.
    const permitido = aplicativos.find((candidato) =>
      contemExpressaoParecida(texto, candidato.chave),
    )
    if (permitido !== undefined) {
      return { tipo: 'abrir_programa', aplicativo: permitido, acao }
    }

    // Soou como programa, e não está na lista. Recusar é a resposta certa, e
    // dizer o motivo é o que impede o usuário de repetir achando que não foi
    // ouvido.
    const soaComoPrograma = PALAVRAS_DE_PROGRAMA.some((palavra) =>
      contemExpressaoParecida(texto, palavra),
    )
    if (!soaComoPrograma) return undefined

    return {
      tipo: 'resposta_de_erro',
      codigo: 'programa_nao_permitido',
      mensagem:
        aplicativos.length === 0
          ? 'Não tenho permissão para abrir programas, senhor.'
          : `Não tenho permissão para abrir isso, senhor. Posso abrir ${listarNomes(
              // Sem repetir: cada apelido é uma entrada, e "posso abrir bloco
              // de notas, bloco de notas ou bloco de notas" seria o resultado.
              [...new Set(aplicativos.map((a) => a.nome))],
            )}.`,
    }
  }

  /**
   * "Escreva no bloco de notas" liga; "pare de escrever" desliga.
   *
   * Ligar exige nomear um aplicativo da lista — não há ditado "para onde
   * estiver em foco". A janela em foco pode não ser a que o usuário imagina, e
   * digitar num terminal o que ele achava que ia para um bloco de notas é a
   * diferença entre uma anotação e um comando executado.
   *
   * Desligar não exige nada: quem está ditando precisa conseguir parar mesmo
   * que o reconhecimento esteja ruim, e uma ordem de parar que falha por
   * exigência de precisão é a pior de todas.
   */
  /**
   * "Desligue o computador", a confirmacao dele, e o cancelamento.
   *
   * O casamento e **exato**, sem a tolerancia a uma letra que os aplicativos
   * usam. La, errar por uma letra custava um pedido perdido; aqui, acertar por
   * uma letra a mais custaria a maquina desligando sozinha. Os dois erros nao
   * tem o mesmo preco, entao nao merecem o mesmo criterio.
   */
  private desligamentoPedido(texto: string): DesligamentoPedido | undefined {
    if (CANCELAMENTOS.some((pedido) => contemExpressao(texto, pedido))) {
      return { tipo: 'desligar', confirmado: false, cancelar: true }
    }
    if (PEDIDOS_DE_DESLIGAR.some((pedido) => contemExpressao(texto, pedido))) {
      return { tipo: 'desligar', confirmado: false, cancelar: false }
    }
    // A confirmacao so vale como intencao propria; quem decide se havia algo a
    // confirmar e o caso de uso, que tem o pedido pendente em maos.
    if (CONFIRMACOES.some((pedido) => contemExpressao(texto, pedido))) {
      return { tipo: 'desligar', confirmado: true, cancelar: false }
    }
    return undefined
  }

  /**
   * "Aprenda a abrir o Spotify" → procurar e guardar na lista de permissão.
   *
   * Exige o verbo de ensinar **e** um verbo de abrir, nesta ordem. "Abra o
   * Spotify" continua sendo pedido de abrir, e falha se não estiver na lista —
   * é a recusa de D20, e ela precisa continuar acontecendo. Só quem diz
   * "aprenda" está pedindo para a lista crescer.
   */
  private programaAprendido(texto: string): ProgramaAprendido | undefined {
    if (!VERBOS_DE_ENSINAR.some((verbo) => contemExpressao(texto, verbo))) {
      return undefined
    }

    const nome = MARCADORES_DE_PROGRAMA.reduce<string | undefined>(
      (achado, marcador) => achado ?? depoisDaExpressao(texto, marcador),
      undefined,
    )
    if (nome === undefined) return undefined

    const limpo = limparGatilho(nome)
    // Sem nome não há o que procurar, e "aprenda a abrir" sozinho é frase pela
    // metade — vai para o LLM, que pergunta o quê.
    if (palavras(limpo).length === 0) return undefined

    return { tipo: 'aprender_programa', nome: limpo }
  }

  /**
   * "Ensine que quando eu disser cinema, apague a luz da sala."
   *
   * Dois marcadores, e os dois obrigatórios: o verbo de ensinar declara que a
   * frase é para guardar, e "quando eu disser" abre o gatilho. Exigir os dois
   * derruba o falso positivo a quase zero — e o custo de errar aqui não é uma
   * rotina a mais na lista, é uma luz apagando no meio de uma explicação sobre
   * rotinas.
   *
   * Começado o ensino, o que não fecha vira **erro falado**, nunca conversa. O
   * verbo já declarou a intenção; deixar cair no LLM faria o modelo dizer
   * "aprendi, senhor" sem nada ter sido guardado.
   */
  private rotinaEnsinada(
    texto: string,
  ): RotinaEnsinada | RespostaDeErro | undefined {
    if (!VERBOS_DE_ENSINAR.some((verbo) => contemExpressao(texto, verbo))) {
      return undefined
    }

    const resto = MARCADORES_DE_GATILHO.reduce<string | undefined>(
      (achado, marcador) => achado ?? depoisDaExpressao(texto, marcador),
      undefined,
    )
    if (resto === undefined || resto.trim() === '') {
      return {
        tipo: 'resposta_de_erro',
        codigo: 'ensino_incompleto',
        mensagem:
          'Diga assim, senhor: ensine que quando eu disser cinema, apague a ' +
          'luz da sala.',
      }
    }

    const partes = separarGatilhoDoEfeito(resto)
    if (partes === undefined) {
      return {
        tipo: 'resposta_de_erro',
        codigo: 'ensino_incompleto',
        mensagem: 'Entendi o gatilho, senhor, mas não o que fazer com ele.',
      }
    }

    return {
      tipo: 'ensinar_rotina',
      gatilho: partes.gatilho,
      efeito: partes.efeito,
    }
  }

  /**
   * "Sem salvar" e "deixe aberto" — as duas saídas da caixa de diálogo.
   *
   * O descarte é checado primeiro porque as negações contêm as afirmações:
   * "não salve" tem "salve" dentro, e ler na outra ordem entendia exatamente o
   * oposto do que foi dito. A recíproca não acontece — "quero salvar" não
   * contém nenhuma das expressões de descarte, que todas ou negam ou dispensam.
   *
   * Como a confirmação de desligamento, isto vale como intenção sozinho —
   * quem sabe se havia um fechamento esperando é o caso de uso, que guarda o
   * pendente. Dito sem nada pendente, a resposta é que não há o que descartar;
   * o que não pode acontecer é virar conversa e o modelo dizer que fechou.
   */
  private descartePedido(texto: string): DescartePedido | undefined {
    if (PEDIDOS_DE_DESCARTE.some((pedido) => contemExpressao(texto, pedido))) {
      return { tipo: 'descartar', decisao: 'descartar' }
    }
    if (PEDIDOS_DE_SALVAR.some((pedido) => contemExpressao(texto, pedido))) {
      return { tipo: 'descartar', decisao: 'salvar' }
    }
    if (
      DESISTENCIAS_DE_FECHAR.some((pedido) => contemExpressao(texto, pedido))
    ) {
      return { tipo: 'descartar', decisao: 'desistir' }
    }
    return undefined
  }

  /**
   * "Toque no YouTube a música Grande é o Senhor" → serviço e termo.
   *
   * Exige **verbo e serviço juntos**, como o painel. Só o nome não basta: "o
   * YouTube está lento hoje" é conversa, e abrir uma aba no meio dela seria o
   * agente agindo por conta própria.
   *
   * O termo é o que sobra depois do nome do serviço, sem as palavras de
   * ligação. Nada disso vira URL aqui — a intenção carrega texto, e quem monta
   * o endereço é `enderecoDe`, que codifica.
   */
  private buscaPedida(
    texto: string,
    servicos: readonly ServicoWeb[],
  ): BuscaNaWeb | undefined {
    if (!VERBOS_DE_BUSCAR.some((verbo) => contemExpressao(texto, verbo))) {
      return undefined
    }

    for (const servico of servicos) {
      for (const apelido of servico.apelidos) {
        const depois = depoisDaExpressao(texto, apelido)
        if (depois === undefined) continue
        return { tipo: 'buscar_na_web', servico, termo: podarTermo(depois) }
      }
    }

    return undefined
  }

  private ditadoPedido(
    texto: string,
    aplicativos: readonly Aplicativo[],
  ): DitadoPedido | RespostaDeErro | undefined {
    if (
      FIM_DO_DITADO.some((pedido) => contemExpressaoParecida(texto, pedido))
    ) {
      return { tipo: 'ditado', ligado: false }
    }

    if (
      !PEDIDOS_DE_DITADO.some((pedido) =>
        contemExpressaoParecida(texto, pedido),
      )
    ) {
      return undefined
    }

    const alvo = aplicativos.find((candidato) =>
      contemExpressaoParecida(texto, candidato.chave),
    )
    if (alvo !== undefined) {
      return { tipo: 'ditado', ligado: true, aplicativo: alvo }
    }

    return {
      tipo: 'resposta_de_erro',
      codigo: 'programa_nao_permitido',
      mensagem: 'Não sei em qual programa escrever, senhor.',
    }
  }

  private interfacePedida(texto: string): InterfacePedida | undefined {
    const falaDaInterface = ALVOS_DA_INTERFACE.some((alvo) =>
      contemExpressao(texto, alvo),
    )
    if (!falaDaInterface) return undefined

    if (VERBOS_DE_ESCONDER.some((verbo) => contemExpressao(texto, verbo))) {
      return { tipo: 'interface', mostrar: false }
    }
    if (VERBOS_DE_ABRIR.some((verbo) => contemExpressao(texto, verbo))) {
      return { tipo: 'interface', mostrar: true }
    }
    return undefined
  }

  /**
   * "Abra o histórico" → abrir a camada do histórico.
   *
   * Exige **verbo e nome juntos**. Só o nome não basta: "o histórico está
   * grande" é conversa, e abrir a camada no meio dela seria o agente agindo
   * por conta própria. Só o verbo também não: "abra a porta" não é painel.
   */
  /**
   * "Mova a câmera para a direita", "câmera para cima", "vire para a
   * esquerda".
   *
   * Direção e verbo de mover juntos; o nome da câmera só é dispensado em frase
   * curta. "Vire à direita na segunda rua" é conversa, e girar a câmera no
   * meio dela seria o agente agindo por conta própria. Sem verbo, vale o nome
   * da câmera com a direção numa frase curta — "câmera para a direita".
   */
  private giroPedido(texto: string): CameraGirada | undefined {
    const implicita = DIRECOES_IMPLICITAS.find((candidata) =>
      candidata.formas.some((forma) => contemExpressao(texto, forma)),
    )
    const falada = DIRECOES_FALADAS.find((candidata) =>
      candidata.formas.some((forma) => contemExpressao(texto, forma)),
    )
    const direcao = falada?.direcao ?? implicita?.direcao
    if (direcao === undefined) return undefined

    const temVerbo =
      implicita !== undefined ||
      VERBOS_DE_GIRAR.some((verbo) => contemExpressao(texto, verbo))
    const temCamera = NOMES_DA_CAMERA.some((nome) =>
      contemExpressao(texto, nome),
    )
    const curta =
      palavras(texto).filter((palavra) => !CHAMADOS.has(palavra)).length <=
      LIMITE_DE_GIRO_SEM_CAMERA

    if ((temVerbo && (temCamera || curta)) || (temCamera && curta)) {
      return { tipo: 'girar_camera', direcao }
    }
    return undefined
  }

  /**
   * "Siga a pessoa detectada" / "pare de seguir".
   *
   * O verbo sozinho não basta: "o que segue é importante" é conversa. Precisa
   * de quem seguir — a pessoa, ele, ela — ou da câmera. Parar vem antes,
   * porque "pare de seguir a pessoa" tem o verbo e o alvo de ligar.
   */
  private seguirPedido(texto: string): PessoaSeguida | undefined {
    if (PARAR_DE_SEGUIR.some((forma) => contemExpressao(texto, forma))) {
      return { tipo: 'seguir_pessoa', ligar: false }
    }
    const temVerbo = VERBOS_DE_SEGUIR.some((verbo) =>
      contemExpressao(texto, verbo),
    )
    const temAlvo = ALVOS_DE_SEGUIR.some((alvo) => contemExpressao(texto, alvo))
    return temVerbo && temAlvo
      ? { tipo: 'seguir_pessoa', ligar: true }
      : undefined
  }

  private painelPedido(texto: string): PainelPedido | undefined {
    const alvo = PAINEIS.find((candidato) =>
      candidato.nomes.some((nome) => contemExpressao(texto, nome)),
    )
    if (alvo === undefined) return undefined

    // Antes do verbo de abrir e da regra do nome curto: "feche a câmera" tem o
    // nome e só três palavras, e sem esta checagem abriria o que pediu para
    // fechar.
    if (VERBOS_DE_FECHAR.some((verbo) => contemExpressao(texto, verbo))) {
      return { tipo: 'abrir_painel', painel: alvo.painel, fechar: true }
    }

    // A câmera pelo nome: "abra a câmera do quintal", "troque para a câmera
    // da entrada", "câmera quintal". Trocar só conta com o nome dito.
    const camera =
      alvo.painel === 'camera' ? nomeDaCameraFalado(texto) : undefined
    if (
      camera !== undefined &&
      (VERBOS_DE_ABRIR.some((verbo) => contemExpressao(texto, verbo)) ||
        VERBOS_DE_TROCAR_CAMERA.some((verbo) =>
          contemExpressao(texto, verbo),
        ) ||
        palavras(texto).length <= LIMITE_DE_PEDIDO_CURTO)
    ) {
      return { tipo: 'abrir_painel', painel: 'camera', camera }
    }

    if (VERBOS_DE_ABRIR.some((verbo) => contemExpressao(texto, verbo))) {
      return { tipo: 'abrir_painel', painel: alvo.painel }
    }

    // **O nome sozinho também abre**, desde que o enunciado seja curto.
    //
    // Falar "zelo, histórico" é o jeito natural de pedir, e exigir o verbo
    // era fricção que ninguém pediu. Mas aceitar o nome em qualquer frase
    // faria "o histórico está grande hoje" abrir a camada no meio de uma
    // conversa — o agente agindo por conta própria, que é o defeito que este
    // resolvedor existe para não ter.
    //
    // O teto de palavras é o que separa os dois: pedido é curto, comentário
    // não. Três cobre "abre aí histórico" e "mostra memória" sem alcançar
    // frase de conversa.
    if (palavras(texto).length <= LIMITE_DE_PEDIDO_CURTO) {
      return { tipo: 'abrir_painel', painel: alvo.painel }
    }

    return undefined
  }

  private acaoPedida(texto: string): Acao | undefined {
    for (const verbo of VERBOS) {
      if (verbo.formas.some((forma) => contemExpressao(texto, forma))) {
        return verbo.acao
      }
    }
    return undefined
  }

  /**
   * Nome antes de tipo: "acenda o abajur do canto" identifica um aparelho, e
   * "acenda a luz" identifica uma categoria. Deixar os dois no mesmo saco
   * transformaria todo pedido nominal numa desambiguação desnecessária.
   *
   * O cômodo entra como filtro, não como critério de entrada: "acenda a luz da
   * sala" começa com todas as luzes e afunila para as da sala.
   */
  private candidatos(
    texto: string,
    dispositivos: readonly Dispositivo[],
  ): readonly Dispositivo[] {
    const porNome = dispositivos.filter((d) => d.ehMencionadoPorNome(texto))
    const encontrados =
      porNome.length > 0
        ? porNome
        : dispositivos.filter((d) => d.ehMencionadoPorTipo(texto))

    const noComodo = encontrados.filter((d) => d.estaNoComodo(texto))
    if (noComodo.length > 0) return noComodo

    // Cômodo nomeado, mas nenhum aparelho lá. Devolver a lista de outros
    // cômodos como "candidatos" faria o agente perguntar "qual delas?" e
    // oferecer a luz da cozinha para quem pediu a da garagem.
    if (
      Comodo.algumMencionadoEm(
        texto,
        encontrados.map((d) => d.comodo),
      )
    ) {
      return []
    }

    return encontrados
  }
}

/**
 * Todo verbo que este projeto reconhece como pedido de ação.
 *
 * Montado a partir das listas que já existem, e não escrito de novo: uma
 * segunda lista das mesmas palavras divergiria da primeira no dia em que
 * alguém acrescentasse um verbo só num lugar.
 */
const VERBOS_DE_ACAO: ReadonlySet<string> = new Set([
  ...VERBOS_DE_ABRIR,
  ...VERBOS_DE_FECHAR,
  ...VERBOS_DE_BUSCAR,
  ...VERBOS_DE_ENSINAR,
  ...VERBOS_DE_ESCONDER,
  ...VERBOS.flatMap((verbo) => verbo.formas),
  // Primeira pessoa. Não entra em `VERBOS` porque lá viraria comando de
  // dispositivo — "eu desligo a luz toda noite" apagaria a lâmpada. Aqui só
  // abre o portão do segundo passe, onde o classificador ainda decide.
  'desligo',
  'apago',
  'acendo',
  'fecho',
  'toco',
])

/**
 * A frase **cheira a pedido**? Portão do segundo passe de D31.
 *
 * Existe por causa da latência, e o cálculo é direto: interpretar custa uma
 * chamada ao modelo, e cobrá-la de toda conversa somaria essa espera antes da
 * primeira palavra de **toda** resposta — contra um orçamento de 2,9s que já é
 * o requisito não-funcional dominante (D6).
 *
 * O portão é o verbo, nunca o objeto. É a distinção que faz D31 funcionar:
 * "abra" é uma palavra estável e curta, enquanto "Spotify" é a lista infinita
 * que a gente está justamente tirando do caminho. Quem diz "abra o
 * Photoshop" passa por aqui sem que "Photoshop" precise estar escrito em lugar
 * nenhum.
 *
 * Falso positivo aqui custa uma chamada de LLM. Falso negativo custa um pedido
 * virando conversa. Por isso a lista é generosa.
 */
export function parecePedido(texto: string): boolean {
  return palavras(texto).some((palavra) => VERBOS_DE_ACAO.has(palavra))
}

/**
 * Tira as palavras de ligação do começo do termo de busca.
 *
 * "procure no youtube **a música** grande é o senhor" busca melhor sem elas.
 * Poda repetida porque elas se acumulam: "a música por Ademar" tem duas.
 */
function podarTermo(bruto: string): string {
  let termo = bruto.trim()
  let podou = true

  while (podou) {
    podou = false
    for (const ruido of RUIDO_ANTES_DO_TERMO) {
      const resto = depoisDaExpressao(termo, ruido)
      // Só poda no **começo**: "a música" no meio do nome faz parte dele.
      if (resto === undefined) continue
      if (normalizar(termo).startsWith(normalizar(ruido))) {
        termo = resto
        podou = true
        break
      }
    }
  }

  return termo.replace(/^[\s,;:.!?-]+/, '').trim()
}

/**
 * "cinema, apague a luz da sala" → gatilho e efeito.
 *
 * Pela vírgula quando ela existe, e pelo primeiro verbo de ordem quando não —
 * o Whisper pontua quando quer, e a frase chega inteira com frequência.
 *
 * A busca pelo verbo começa na segunda palavra de propósito: um gatilho vazio
 * criaria uma rotina que dispara com qualquer coisa.
 */
function separarGatilhoDoEfeito(
  resto: string,
): { gatilho: string; efeito: EfeitoEnsinado } | undefined {
  const virgula = resto.search(/[,;]/)
  if (virgula > 0) {
    const gatilho = limparGatilho(resto.slice(0, virgula))
    const efeito = resto.slice(virgula + 1).trim()
    if (gatilho !== '' && efeito !== '') {
      return { gatilho, efeito: classificarEfeito(efeito) }
    }
  }

  /*
   * **Todos os verbos de ordem, e não só os da casa.**
   *
   * A primeira versão usava uma lista com acender, apagar e responder. Abrir e
   * fechar ficaram de fora, e o efeito foi medido no uso real: "quando eu
   * disser subir deve abrir o docker e o insômeno" não encontrou corte nenhum,
   * o ensino inteiro falhou, e a frase caiu no segundo passe — que a leu como
   * um pedido para **aprender um programa chamado "docker e o insômeno"**.
   *
   * Com vírgula funcionava, sem vírgula não. Como o Whisper pontua quando quer,
   * o mesmo pedido dava certo numa vez e errado na seguinte.
   */
  const tokens = resto.split(/\s+/).filter((token) => token !== '')
  for (let inicio = 1; inicio < tokens.length; inicio++) {
    if (!VERBOS_DE_ORDEM.has(normalizar(tokens[inicio] ?? ''))) {
      continue
    }
    const gatilho = limparGatilho(tokens.slice(0, inicio).join(' '))
    if (gatilho === '') continue
    return {
      gatilho,
      efeito: classificarEfeito(tokens.slice(inicio).join(' ')),
    }
  }

  return undefined
}

/** Falar ou agir — o verbo que abre o efeito decide. */
function classificarEfeito(texto: string): EfeitoEnsinado {
  const primeira = normalizar(texto.split(/\s+/)[0] ?? '')
  if (!VERBOS_DE_RESPOSTA.includes(primeira)) {
    return { tipo: 'ordem', texto: texto.trim() }
  }

  // "responda que já está tarde" — o "que" é conectivo, não conteúdo.
  const dito =
    depoisDaExpressao(texto, `${primeira} que`) ??
    depoisDaExpressao(texto, primeira) ??
    ''
  return { tipo: 'resposta', texto: dito.trim() }
}

/**
 * Tira aspas e pontuação das pontas do gatilho.
 *
 * O Whisper transcreve `disser "cinema"` com aspas, e elas entrariam na frase
 * guardada. `contemExpressao` normaliza e não se importa — mas o painel mostra
 * o texto cru, e uma rotina chamada `"cinema"` parece defeito.
 */
function limparGatilho(bruto: string): string {
  const limpo = bruto
    .replace(/^[\s"'«»]+/, '')
    .replace(/[\s"'«».,;:!?]+$/, '')
    .trim()

  /*
   * O artigo solto na frente sai, e isso conserta um disparo que não acontecia.
   *
   * Aconteceu de verdade: a rotina foi guardada como **"a trabalhar"**, e dizer
   * "trabalhar" não disparava — `contemExpressao` procura a frase inteira, e
   * "trabalhar" não contém "a trabalhar". O agente caía em conversa, e o LLM
   * respondeu que os dois programas estavam abertos sem que nada tivesse sido
   * aberto.
   *
   * Podar é seguro no sentido que importa: o gatilho mais curto casa em mais
   * frases, nunca em menos. Quem ensinar "a casa está fria" fica com "casa está
   * fria", que continua casando com a frase inteira dita.
   *
   * Só quando sobra alguma coisa: um gatilho que é só "a" viraria vazio, e
   * gatilho vazio dispara com qualquer coisa.
   */
  const semArtigo = limpo.replace(/^(?:o|a|os|as|ao|à)\s+/i, '')
  return semArtigo === '' ? limpo : semArtigo
}

/** "a, b ou c" — como se fala, não como se serializa. */
function listarNomes(nomes: readonly string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? ''
  return `${nomes.slice(0, -1).join(', ')} ou ${nomes[nomes.length - 1] ?? ''}`
}
