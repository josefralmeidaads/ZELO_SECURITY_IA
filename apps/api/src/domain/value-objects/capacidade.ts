import type { Aplicativo } from './aplicativo.js'
import type { Intencao } from './intencao.js'
import type { ServicoWeb } from '../ports/navegador.js'
import { contemExpressaoParecida, ecoaNaFala, normalizar } from './texto.js'

/**
 * O que o modelo pode pedir, e nada além disto (D31).
 *
 * Este arquivo é a fronteira inteira do passo 3. O LLM não emite comando, não
 * emite código e não emite URL: ele devolve **o nome de uma capacidade desta
 * lista mais parâmetros de texto**, e quem transforma isso em ação é
 * `intencaoDaChamada`, aqui embaixo, contra as mesmas listas de permissão que
 * as regras usam.
 *
 * A diferença entre isto e "deixar o LLM executar" é a diferença entre
 * preencher formulário e ter interpretador: um parâmetro cai numa variável
 * validada — o pior caso de "toque `rm -rf /`" é procurar uma música com esse
 * nome —, enquanto um comando cai num interpretador, cujo pior caso é ele
 * obedecer.
 */
export type ChamadaDeCapacidade =
  | { readonly nome: 'abrir_programa'; readonly alvo: string }
  | { readonly nome: 'fechar_programa'; readonly alvo: string }
  | { readonly nome: 'aprender_programa'; readonly alvo: string }
  | {
      readonly nome: 'buscar_na_web'
      readonly servico: string
      readonly termo: string
    }
  /**
   * **Sem parâmetro, e isso é a metade da garantia.**
   *
   * A ação mais destrutiva do agente entra no catálogo porque a alternativa
   * medida era pior: sem ela, "desligo o computador" escapava das regras, caía
   * em conversa, e o modelo respondia que não sabia desligar e **inventava um
   * estado da máquina**. Escapar não é seguro — é só imprevisível.
   *
   * O que o modelo consegue pedir aqui é **a pergunta**, nunca o desligamento:
   * `intencaoDaChamada` devolve sempre `confirmado: false`. A confirmação é
   * casamento exato no `ResolvedorDeIntencao`, e as regras rodam **antes** do
   * modelo — não existe caminho em que ele produza um "confirmar".
   *
   * As três travas de D28 continuam inteiras por cima: `DESLIGAR_PERMITIDO`,
   * a confirmação num segundo turno que expira em 45s, e os vinte segundos de
   * contagem canceláveis.
   */
  | { readonly nome: 'desligar_computador' }

/**
 * O catálogo que vai no prompt, em português.
 *
 * Fica no domínio, e não no adapter, porque é a **mesma lista** que
 * `intencaoDaChamada` valida. Descrita num lugar e validada noutro, as duas
 * divergiriam no dia em que alguém acrescentasse uma capacidade — e o sintoma
 * seria o modelo pedindo algo que o domínio recusa sem explicar.
 */
export const CATALOGO_DE_CAPACIDADES: readonly {
  readonly nome: ChamadaDeCapacidade['nome']
  readonly descricao: string
  readonly parametros: string
  readonly exemplo: string
}[] = [
  {
    nome: 'abrir_programa',
    descricao: 'Abrir um programa que já está instalado nesta máquina.',
    parametros: '{"nome":"abrir_programa","alvo":"<nome do programa>"}',
    exemplo: 'abra o Spotify',
  },
  {
    nome: 'fechar_programa',
    descricao: 'Fechar um programa que está aberto.',
    parametros: '{"nome":"fechar_programa","alvo":"<nome do programa>"}',
    exemplo: 'pode fechar o Spotify',
  },
  {
    nome: 'aprender_programa',
    descricao:
      'Procurar um programa no computador e passar a saber abri-lo. Use ' +
      'quando o usuário mandar aprender, cadastrar ou memorizar um programa.',
    parametros: '{"nome":"aprender_programa","alvo":"<nome do programa>"}',
    exemplo: 'aprenda a abrir o Spotify',
  },
  {
    nome: 'buscar_na_web',
    descricao:
      'Procurar algo num site. Use para música, vídeo e pesquisa. O termo é ' +
      'o que procurar, sem as palavras do pedido.',
    parametros:
      '{"nome":"buscar_na_web","servico":"youtube|google","termo":"<o que procurar>"}',
    exemplo: 'toca no YouTube a música Grande é o Senhor',
  },
  {
    nome: 'desligar_computador',
    descricao:
      'Desligar, encerrar ou apagar o COMPUTADOR inteiro. Use só quando o ' +
      'pedido nomear o computador, o PC ou a máquina — nunca para luz, ' +
      'lâmpada, tomada ou programa.',
    parametros: '{"nome":"desligar_computador"}',
    exemplo: 'desligo o computador',
  },
]

/**
 * Traduz o que o modelo pediu em `Intencao` — ou recusa.
 *
 * **Nada aqui confia no modelo.** O nome do programa é procurado na lista de
 * permissão de D20, e não achar devolve a mesma recusa falada que as regras
 * dariam; o serviço web é procurado na lista fechada de D31. O modelo escolhe
 * o que **tentar**, nunca o que acontece.
 *
 * `undefined` = não deu para transformar em ação nenhuma. Vira conversa, que
 * é o desfecho certo: o modelo chutou, e o chute não encontrou o mundo.
 */
export function intencaoDaChamada(
  chamada: ChamadaDeCapacidade,
  aplicativos: readonly Aplicativo[],
  servicos: readonly ServicoWeb[],
  /** O que o usuário falou. É contra isto que o nome escolhido é conferido. */
  fala: string,
): Intencao | undefined {
  if (chamada.nome === 'desligar_computador') {
    /*
     * **`confirmado: false`, sempre, e sem exceção possível.**
     *
     * É o que separa "o modelo pode pedir para perguntar" de "o modelo pode
     * desligar a máquina". A confirmação nasce só do casamento exato no
     * `ResolvedorDeIntencao`, que roda antes deste caminho — o modelo nunca é
     * consultado sobre uma frase que as regras já reconheceram, então não
     * existe rota em que ele produza um "confirmar".
     *
     * Escrito como literal e não como variável de propósito: um dia alguém vai
     * querer "passar adiante o que o modelo disse", e esta linha precisa
     * resistir a essa leitura.
     */
    return {
      tipo: 'desligar',
      confirmado: false,
      cancelar: false,
      // Vindo do modelo, a confirmação é obrigatória **mesmo com ela
      // desligada na configuração**. Dispensar o segundo turno é uma escolha
      // do usuário sobre o que ele disse; o que o modelo deduziu não entra
      // nessa conta.
      exigeConfirmacao: true,
    }
  }

  if (chamada.nome === 'buscar_na_web') {
    const alvo = normalizar(chamada.servico)
    const servico = servicos.find((candidato) =>
      candidato.apelidos.some((apelido) => normalizar(apelido) === alvo),
    )
    if (servico === undefined) return undefined
    return {
      tipo: 'buscar_na_web',
      servico,
      termo: chamada.termo.trim(),
    }
  }

  if (chamada.alvo.trim() === '') return undefined

  if (chamada.nome === 'aprender_programa') {
    return { tipo: 'aprender_programa', nome: chamada.alvo.trim() }
  }

  const permitido = aplicativos.find((candidato) =>
    contemExpressaoParecida(chamada.alvo, candidato.chave),
  )

  /*
   * **O nome escolhido precisa ecoar na fala.**
   *
   * O modelo recebe a lista de programas conhecidos para conseguir ler
   * "insominar" como Insomnia — sem ela, esse pedido virava conversa e a
   * resposta era inventada. O preço medido dessa lista é o modelo **encaixar à
   * força**: uma frase destroçada pelo Whisper ("abrir ou ir soar-me") voltou
   * como "Bloco de Notas", que abriria um programa que ninguém pediu.
   *
   * Então a normalização é dele, e a conferência é daqui: corrigir a
   * transcrição, pode; trocar por outro programa, não. É a mesma regra do
   * arquivo inteiro — o modelo escolhe o que tentar, o domínio decide o que
   * acontece.
   *
   * Recusar aqui devolve **pergunta**, e não conversa: cair no LLM é onde ele
   * responde que fechou o que continua aberto.
   */
  if (permitido !== undefined && !ecoaNaFala(fala, permitido.chave)) {
    return {
      tipo: 'resposta_de_erro',
      codigo: 'programa_incerto',
      mensagem: 'Não entendi qual programa, senhor. Pode repetir?',
    }
  }

  /*
   * **É aqui que a fresta de D20 fecha.**
   *
   * "Abra o Spotify", antes disto, não casava com a lista de permissão nem com
   * o vocabulário fixo de `PALAVRAS_DE_PROGRAMA` — e virava conversa, onde o
   * modelo respondia que tinha aberto. Agora o pedido chega como capacidade
   * nomeada, e um alvo fora da lista devolve **a recusa**, não uma resposta
   * inventada. O caminho que sobrou para o programa desconhecido é o honesto:
   * o agente diz que não pode, e o usuário manda aprender.
   */
  if (permitido === undefined) {
    /*
     * A recusa **ensina a saída**, e a lista vazia não muda isso.
     *
     * Antes de D31 o passo 2 não existia, então "não tenho permissão" era
     * tudo o que dava para dizer — um beco. Agora existe uma saída, e ela é a
     * mesma nos dois casos: aqui se sabe o nome do programa, e é justamente
     * esse nome que o usuário precisa repetir para ensiná-lo.
     */
    return {
      tipo: 'resposta_de_erro',
      codigo: 'programa_nao_permitido',
      mensagem:
        `Não conheço ${chamada.alvo}, senhor. Diga "aprenda a abrir ` +
        `${chamada.alvo}" que eu procuro no computador.`,
    }
  }

  return {
    tipo: 'abrir_programa',
    aplicativo: permitido,
    acao: chamada.nome === 'fechar_programa' ? 'fechar' : 'abrir',
  }
}
