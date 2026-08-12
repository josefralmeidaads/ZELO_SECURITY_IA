/**
 * Abre uma busca no navegador padrão da máquina.
 *
 * **Serviço conhecido, nunca URL livre** — D31. O agente monta o endereço a
 * partir de um serviço da lista e de um termo que ele mesmo codifica; não
 * existe caminho em que uma URL dita em voz alta chegue ao navegador.
 *
 * A diferença importa porque o wake word tem falso positivo medido e o STT
 * confunde palavras: com URL livre, uma frase mal ouvida vira uma visita a um
 * endereço que ninguém escolheu. Com serviço fechado, o pior caso é uma busca
 * esquisita no YouTube.
 *
 * Port própria, e não mais um método em `ControladorDoComputador`: são
 * capacidades diferentes, e o `apps/api/CLAUDE.md` pede ports pequenas —
 * "nada de `IAssistantService` genérico". Quem não tem navegador configurado
 * simplesmente não recebe esta dependência.
 */
export interface Navegador {
  /**
   * Abre a busca do serviço. Termo vazio abre a página inicial dele.
   *
   * Lança se não abrir. Falhar em silêncio faria o agente dizer "abrindo,
   * senhor" com a tela intacta — o defeito que originou D20.
   */
  buscar(servico: ServicoWeb, termo: string): Promise<void>

  /**
   * Abre o item direto, pelo identificador.
   *
   * Recusa id fora do formato — a garantia não pode depender de quem chama.
   */
  assistir(servico: ServicoWeb, id: string): Promise<void>

  /** Os serviços que este adapter sabe abrir. */
  servicos(): readonly ServicoWeb[]
}

/**
 * Os destinos que o agente sabe abrir, e o vocabulário de cada um.
 *
 * Lista fechada por decisão, não por preguiça: é ela que transforma "abra uma
 * URL" em "abra uma busca no YouTube". Serviço novo é uma entrada aqui —
 * escrita por alguém, revisada, e não deduzida de uma frase.
 */
export interface ServicoWeb {
  /** Como o agente o chama ao falar. */
  readonly nome: string
  /** Como o usuário pode chamá-lo. Casam por expressão. */
  readonly apelidos: readonly string[]
  /** Onde a busca acontece. `{termo}` é substituído já codificado. */
  readonly buscaEm: string
  /** Onde ir quando não há termo. */
  readonly inicioEm: string
  /**
   * Onde um item toca direto, quando o serviço tem essa noção. `{id}` é
   * substituído por um identificador **validado**, nunca por fala.
   */
  readonly assistirEm?: string
}

export const YOUTUBE: ServicoWeb = {
  nome: 'YouTube',
  apelidos: ['youtube', 'you tube', 'yotube', 'utube'],
  buscaEm: 'https://www.youtube.com/results?search_query={termo}',
  inicioEm: 'https://www.youtube.com',
  assistirEm: 'https://www.youtube.com/watch?v={id}',
}

export const GOOGLE: ServicoWeb = {
  nome: 'Google',
  apelidos: ['google', 'internet', 'web', 'navegador'],
  buscaEm: 'https://www.google.com/search?q={termo}',
  inicioEm: 'https://www.google.com',
}

export const SERVICOS_CONHECIDOS: readonly ServicoWeb[] = [YOUTUBE, GOOGLE]

/**
 * Monta o endereço final, com o termo codificado.
 *
 * No domínio porque é aqui que a garantia de D31 vive: o termo entra
 * codificado, então nada que o usuário diga pode virar outra parte da URL.
 * Deixar isso no adapter faria a promessa depender de cada implementação.
 */
export function enderecoDe(servico: ServicoWeb, termo: string): string {
  const limpo = termo.trim()
  if (limpo === '') return servico.inicioEm
  return servico.buscaEm.replace('{termo}', encodeURIComponent(limpo))
}

/**
 * Um identificador de vídeo do YouTube: onze caracteres, e só estes.
 *
 * A validação é o que mantém a promessa de D31 de pé quando o agente passa a
 * abrir um endereço específico. O id não vem da fala — vem de uma busca — mas
 * "não vem da fala" é uma afirmação sobre o código de hoje, e este formato é
 * uma garantia sobre qualquer código. Onze caracteres de um alfabeto fechado
 * não conseguem carregar outra URL dentro.
 */
const FORMATO_DE_ID = /^[A-Za-z0-9_-]{11}$/

export function ehIdDeVideo(id: string): boolean {
  return FORMATO_DE_ID.test(id)
}

/**
 * O endereço que toca o item direto, ou `undefined`.
 *
 * `undefined` e não exceção: não achar o vídeo é desfecho comum, e quem chama
 * tem um recuo pronto — abrir a busca. Exceção aqui obrigaria try/catch para
 * tratar o caso normal.
 */
export function enderecoDoVideo(
  servico: ServicoWeb,
  id: string,
): string | undefined {
  if (servico.assistirEm === undefined) return undefined
  if (!ehIdDeVideo(id)) return undefined
  return servico.assistirEm.replace('{id}', id)
}

/**
 * Descobre qual é o primeiro vídeo de uma busca.
 *
 * Port separada do `Navegador` de propósito: uma abre janela na máquina, a
 * outra faz uma consulta de rede. Ausente, o agente continua abrindo a busca —
 * é degradação, não falha.
 */
export interface LocalizadorDeVideo {
  /** O id do primeiro resultado, ou `undefined` se não der para saber. */
  primeiro(termo: string): Promise<string | undefined>
}

export class NavegadorNaoAbriu extends Error {
  constructor(nome: string, causa?: unknown) {
    super(`Não consegui abrir ${nome}.`, { cause: causa })
    this.name = 'NavegadorNaoAbriu'
  }
}
