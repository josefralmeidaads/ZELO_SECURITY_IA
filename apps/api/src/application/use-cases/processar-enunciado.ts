import type { Dispositivo } from '../../domain/entities/dispositivo.js'
import { Interacao } from '../../domain/entities/interacao.js'
import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { AvisadorDeEscuta } from '../../domain/ports/avisador-de-escuta.js'
import type { CatalogoDeCameras } from '../../domain/ports/catalogo-de-cameras.js'
import type { ControleDaCamera } from '../../domain/ports/controle-da-camera.js'
import type { ReparoDeCameras } from '../../domain/ports/reparo-de-cameras.js'
import { daCamera } from '../../domain/services/lugar-da-camera.js'
import type {
  LocalizadorDeVideo,
  Navegador,
  ServicoWeb,
} from '../../domain/ports/navegador.js'
import type {
  LocalizadorDePrograma,
  RepositorioDeAplicativos,
} from '../../domain/ports/localizador-de-programa.js'
import {
  ProgramaDoSistema,
  ProgramaEsperandoSalvar,
  type ControladorDoComputador,
} from '../../domain/ports/controlador-do-computador.js'
import { numeroPorExtenso } from '../../domain/services/conta-por-extenso.js'
import { calcular } from '../../domain/services/interpretar-conta.js'
import type { Aplicativo } from '../../domain/value-objects/aplicativo.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import {
  dataPorExtenso,
  FUSO_DA_CASA,
  horaPorExtenso,
} from '../../domain/services/hora-por-extenso.js'
import type { RepositorioDeRotinas } from '../../domain/ports/repositorio-de-rotinas.js'
import {
  abreOrdem,
  parecePedido,
  type ResolvedorDeIntencao,
} from '../../domain/services/resolvedor-de-intencao.js'
import type { InterpretadorDeCapacidades } from '../../domain/ports/interpretador-de-capacidades.js'
import { intencaoDaChamada } from '../../domain/value-objects/capacidade.js'
import type { FatoPessoal } from '../../domain/entities/fato-pessoal.js'
import {
  Rotina,
  type AcaoDaRotina,
  type CapacidadeDaRotina,
} from '../../domain/entities/rotina.js'
import { Comando } from '../../domain/value-objects/comando.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { palavras } from '../../domain/value-objects/texto.js'
import type {
  Intencao,
  DirecaoDaCamera,
  NomeDePainel,
} from '../../domain/value-objects/intencao.js'
import type {
  OrigemDoFato,
  Sensibilidade,
} from '../../domain/value-objects/sensibilidade.js'

/**
 * O que fazer depois de processar o enunciado.
 *
 * `conversar` não carrega texto: quem responde é o LLM, em streaming, e
 * materializar a resposta aqui jogaria fora a única coisa que faz o orçamento
 * de D6 fechar.
 */
export type Desfecho =
  | {
      readonly tipo: 'responder'
      readonly texto: string
      readonly interacao: Interacao
    }
  | { readonly tipo: 'conversar'; readonly interacao: Interacao }

/**
 * O pedaço de `RegistrarFatoPessoal` que este caso de uso usa.
 *
 * Interface e não a classe: ISP (apps/api/CLAUDE.md) — e o efeito prático é
 * que o teste escreve um dublê de três linhas em vez de montar repositório de
 * memória e de compartilhamentos só para dizer "guardei".
 */
export interface GravadorDeFato {
  executar(dados: {
    texto: string
    origem: OrigemDoFato
    sensibilidade: Sensibilidade
  }): Promise<{ fato: FatoPessoal; novo: boolean }>
}

export interface DependenciasDeProcessamento {
  readonly resolvedor: ResolvedorDeIntencao
  readonly controlador: ControladorDeDispositivos
  readonly rotinas: RepositorioDeRotinas
  readonly registrarFato: GravadorDeFato
  /** D20. Ausente = o agente não abre programa nenhum. */
  readonly computador?: ControladorDoComputador
  /** O PTZ da Entrada. Ausente = o agente diz que não alcança a câmera. */
  readonly camera?: ControleDaCamera
  /** As câmeras salvas, pelo nome dito: "abra a câmera do quintal". */
  readonly cameras?: CatalogoDeCameras
  /** "As câmeras estão com erro": reiniciar todas e dizer como ficaram. */
  readonly reparo?: ReparoDeCameras
  /** D31, passo 1. Ausente = o agente não abre site nenhum. */
  readonly navegador?: Navegador
  /** Descobre o primeiro vídeo da busca. Ausente = abre a busca e diz isso. */
  readonly localizador?: LocalizadorDeVideo
  /** D31, passo 2. Ausente = o agente não aprende programa novo. */
  readonly localizadorDePrograma?: LocalizadorDePrograma
  /** Onde o programa aprendido sobrevive ao reinício. */
  readonly aplicativos?: RepositorioDeAplicativos
  /** D31, passo 3. Ausente = só as regras resolvem, como antes. */
  readonly interpretador?: InterpretadorDeCapacidades
  /**
   * `false` dispensa a confirmação do segundo turno ao desligar.
   *
   * Ausente é `true`: D28 continua valendo para quem não pediu o contrário.
   * Nunca dispensa o que veio do classificador — ver `exigeConfirmacao`.
   */
  readonly exigirConfirmacaoParaDesligar?: boolean
  /** Segundos de contagem antes do apagão. Ausente = os vinte de D28. */
  readonly segundosAteDesligar?: number
  /** Avisa o pipeline para capturar sem palavra de ativação (ditado). */
  readonly escuta?: AvisadorDeEscuta
  readonly relogio: Relogio
  readonly novoId: () => string
}

/**
 * Orquestra uma volta do agente: resolve a intenção, executa se for comando,
 * ou manda para o LLM.
 *
 * SRP (apps/api/CLAUDE.md): orquestra e mais nada. Quem resolve a intenção é o
 * `ResolvedorDeIntencao`; quem fala com a casa é o `ControladorDeDispositivos`;
 * quem conversa é o `Conversar`. Este caso de uso só decide a ordem e registra
 * a `Interacao`.
 *
 * **O comando nunca chega ao LLM.** Medido na fase 2: o modelo respondeu "A
 * luz da sala está acesa" sem que existisse lâmpada. Interceptar aqui é o que
 * torna a resposta verdadeira.
 */
/**
 * Quanto tempo o "desligue o computador" fica esperando confirmação.
 *
 * Curto porque a confirmação vem no turno seguinte, na mesma conversa. Longo o
 * bastante para o agente terminar de perguntar e o usuário responder sem
 * pressa.
 */
const JANELA_DE_CONFIRMACAO_MS = 45_000

/**
 * A contagem antes do apagão.
 *
 * Não é enfeite: é a última chance de cancelar depois de já ter confirmado, e
 * é tempo suficiente para o agente terminar de dizer a frase — que é como o
 * usuário fica sabendo que ainda dá para voltar atrás.
 */
const SEGUNDOS_ATE_DESLIGAR = 20

export class ProcessarEnunciado {
  /**
   * Onde o ditado está escrevendo agora, por sessão.
   *
   * Em memória e não no banco: ditar é estado de um momento, não fato sobre o
   * usuário. Sobreviver a um reinício seria pior — o agente voltaria digitando
   * numa janela que já não existe.
   */
  readonly #ditando = new Map<string, Aplicativo>()

  /**
   * Quem pediu para desligar e ainda não confirmou, e quando pediu.
   *
   * `Sessao`, invariante 3 (`apps/api/CLAUDE.md`): "comandos destrutivos nunca
   * herdam confirmação de turno anterior". Aqui a confirmação **é** o turno
   * seguinte — então ela expira, e um "confirmar" dito dez minutos depois
   * sobre outro assunto não desliga a máquina.
   */
  readonly #desligamentoPendente = new Map<string, number>()

  /**
   * O fechamento que esbarrou na pergunta sobre o que não foi salvo.
   *
   * Guardado aqui, e não no resolvedor, pelo mesmo motivo do desligamento
   * pendente: "sem salvar" é resposta a uma pergunta que o agente fez, e só
   * quem fez a pergunta sabe se ela ainda está de pé. Expira junto com a
   * janela de confirmação — a caixa de diálogo de dez minutos atrás já foi
   * resolvida no mouse, e descartar ali seria fechar outra coisa.
   */
  readonly #fechamentoPendente = new Map<
    string,
    { readonly aplicativo: Aplicativo; readonly quando: number }
  >()

  constructor(private readonly deps: DependenciasDeProcessamento) {}

  /**
   * Encerra o ditado se ele estava escrevendo **naquele** aplicativo.
   *
   * Avisa o pipeline junto, e é esse par que importa: esquecer o aviso deixa a
   * escuta capturando tudo o que for dito na sala sem palavra de ativação, com
   * o agente já sem saber onde escrever. Os dois lados sempre juntos, num lugar
   * só, porque a primeira versão os tinha em três e um deles ficou de fora.
   */
  #pararDeDitarSe(sessaoId: string, aplicativo: Aplicativo): void {
    if (this.#ditando.get(sessaoId)?.chave !== aplicativo.chave) return
    this.#ditando.delete(sessaoId)
    this.deps.escuta?.ditando(false)
  }

  /**
   * As regras primeiro; o modelo só no que sobrou (D31, passo 3).
   *
   * A ordem é o projeto inteiro em três linhas. Comando de dispositivo, hora,
   * conta e rotina continuam sendo resolvidos por regra, determinísticos e sem
   * pagar uma ida ao modelo — a fase 2 mediu o que acontece quando não são.
   * O segundo passe existe para o que as regras **não têm como** cobrir: o
   * nome de um programa que ninguém escreveu numa lista.
   *
   * Três portões antes de gastar a chamada: precisa ser conversa, não pode
   * estar ditando, e a frase precisa ter verbo de ação. Sem eles, "bom dia,
   * como você está?" pagaria uma classificação antes de cada resposta.
   */
  private async resolverComSegundoPasse(
    enunciado: Enunciado,
    dispositivos: readonly Dispositivo[],
    rotinas: readonly Rotina[],
    ditando: boolean,
  ): Promise<Intencao> {
    // A lista de permissão vai ao resolvedor a cada volta: é ele quem decide
    // se o pedido é permitido, e a decisão precisa ser tomada com a lista à
    // mão — não depois, no adapter, onde o teste de domínio não alcança.
    const aplicativos = this.deps.computador?.permitidos() ?? []
    const servicos = this.deps.navegador?.servicos() ?? []

    const porRegra = this.deps.resolvedor.resolver(
      enunciado,
      dispositivos,
      rotinas,
      aplicativos,
      servicos,
    )

    if (porRegra.tipo !== 'conversa') return porRegra
    if (ditando) return porRegra
    if (this.deps.interpretador === undefined) return porRegra
    if (!parecePedido(enunciado.texto)) return porRegra

    /*
     * Os nomes conhecidos vão junto, e é o que faz o passe entender fala
     * estragada: "fechar ou insominar" só vira Insomnia quando o modelo sabe
     * que existe um Insomnia. Sem isso, a frase caía em conversa e a resposta
     * era inventada — o programa continuou aberto, e o agente disse que não
     * sabia fechá-lo.
     *
     * Vão os **nomes falados**, sem repetir: a lista chega com uma entrada por
     * apelido, e mandar "Insomnia, insônia, Docker Desktop, docker" seria
     * gastar prompt para dizer a mesma coisa duas vezes.
     */
    const conhecidos = [...new Set(aplicativos.map((app) => app.nome))]

    const chamada = await this.deps.interpretador.interpretar(
      enunciado.texto,
      conhecidos,
    )
    if (chamada === undefined) return porRegra

    // O modelo escolheu o que **tentar**; quem decide o que acontece é o
    // domínio, contra as mesmas listas de permissão — e contra a fala, que é
    // quem diz se o nome escolhido foi mesmo pedido. Não deu para converter?
    // Conversa, como antes.
    return (
      intencaoDaChamada(chamada, aplicativos, servicos, enunciado.texto) ??
      porRegra
    )
  }

  async executar(sessaoId: string, enunciado: Enunciado): Promise<Desfecho> {
    const interacao = Interacao.iniciar(
      this.deps.novoId(),
      sessaoId,
      enunciado,
      this.deps.relogio,
    )

    interacao.iniciarEtapa('resolucao')
    const [dispositivos, rotinas] = await Promise.all([
      this.deps.controlador.listar(),
      this.deps.rotinas.listar(),
    ])
    const intencao = await this.resolverComSegundoPasse(
      enunciado,
      dispositivos,
      rotinas,
      // Ditando, o segundo passe fica **desligado**: o que o usuário está
      // ditando é texto, não pedido, e mandar cada frase de um documento ao
      // classificador transformaria a redação num campo minado de comandos.
      this.#ditando.has(sessaoId),
    )
    interacao.encerrarEtapa('resolucao')
    interacao.registrarIntencao(intencao)

    // Ditando: o que não foi ordem vira texto digitado.
    //
    // A condição é `conversa`, e não "qualquer coisa": "pare de escrever" e
    // "feche o bloco de notas" resolvem como intenção própria e continuam
    // funcionando no meio do ditado. Sem isso o modo viraria uma armadilha da
    // qual só se sai reiniciando o agente.
    const escrevendoEm = this.#ditando.get(sessaoId)
    if (escrevendoEm !== undefined && intencao.tipo === 'conversa') {
      try {
        await this.deps.computador?.digitar(escrevendoEm, `${enunciado.texto} `)
      } catch {
        this.#ditando.delete(sessaoId)
        this.deps.escuta?.ditando(false)
        const texto = `Perdi o ${escrevendoEm.nome} de vista, senhor. Parei.`
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      // Silêncio de propósito: um "pronto, senhor" a cada frase ditada
      // interromperia o ditado a cada frase. A tela mostra o que ele ouviu.
      interacao.registrarResposta('')
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto: '', interacao }
    }

    if (intencao.tipo === 'conversa') {
      // Não conclui: quem fecha é quem terminar de transmitir a resposta.
      return { tipo: 'conversar', interacao }
    }

    /*
     * "Abra o Insomnia e o Docker" dito na hora — as duas metades, e não a
     * primeira.
     *
     * A divisão nasceu no ensino de rotina, e o uso real mostrou que faltava
     * aqui: "abra o insomnio e o dog" abriu só o Insomnia, calado sobre a
     * outra metade. Quem pede duas coisas numa frase não espera que a segunda
     * suma.
     *
     * **Só quando a frase inteira já resolveu em algo executável.** É esse
     * portão que mantém o custo no lugar: uma conversa com "e" no meio não
     * paga divisão nenhuma, e o caminho de sempre continua sendo o de sempre.
     */
    const lote = await this.loteDoPedido(intencao, enunciado, dispositivos)
    if (lote !== undefined) {
      return this.executarLote(interacao, lote, dispositivos)
    }

    if (intencao.tipo === 'rotina') {
      return this.executarRotina(interacao, intencao, dispositivos)
    }

    if (intencao.tipo === 'ensinar_rotina') {
      return this.ensinarRotina(interacao, intencao, dispositivos, rotinas)
    }

    if (intencao.tipo === 'aprender_programa') {
      return this.aprenderPrograma(interacao, intencao.nome)
    }

    if (intencao.tipo === 'registrar_fato') {
      return this.guardarFato(interacao, intencao)
    }

    if (intencao.tipo === 'reparar_cameras') {
      // O resultado vem depois, pela voz: reabrir uma Yoosee leva até 15s.
      const reparo = this.deps.reparo
      reparo?.reparar()
      const texto =
        reparo === undefined
          ? 'Não alcanço as câmeras daqui, senhor.'
          : 'Reiniciando as câmeras, senhor. Em alguns segundos digo como ficaram.'
      interacao.registrarResposta(texto)
      interacao.concluir(reparo === undefined ? 'falha' : 'sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (
      intencao.tipo === 'abrir_painel' &&
      intencao.camera !== undefined &&
      intencao.fechar !== true &&
      this.deps.cameras !== undefined
    ) {
      // A câmera pelo nome: vira a principal, e o painel abre nela.
      const escolhida = this.deps.cameras.escolherPorNome(intencao.camera)
      const conhecidas = this.deps.cameras.nomes()
      const texto =
        escolhida !== undefined
          ? `Abrindo a câmera ${daCamera(escolhida)}, senhor.`
          : `Não conheço a câmera ${intencao.camera}, senhor.${
              conhecidas.length === 0
                ? ''
                : ` Conheço: ${conhecidas.join(' e ')}.`
            }`
      interacao.registrarResposta(texto)
      interacao.concluir(escolhida === undefined ? 'falha' : 'sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'abrir_painel') {
      // Quem abre é o painel, ao receber o evento; aqui só se confirma em voz.
      // A confirmação é curta de propósito: o usuário já está olhando a tela.
      const texto = `${intencao.fechar ? 'Fechando' : 'Abrindo'} ${
        NOME_DO_PAINEL[intencao.painel]
      }, senhor.`
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'girar_camera' || intencao.tipo === 'seguir_pessoa') {
      const camera = this.deps.camera
      let texto: string
      if (camera === undefined) {
        texto = 'Não alcanço a câmera daqui, senhor.'
      } else if (intencao.tipo === 'girar_camera') {
        camera.girar(intencao.direcao)
        texto = `Movendo a câmera para ${DIRECAO_FALADA[intencao.direcao]}, senhor.`
      } else {
        camera.seguir(intencao.ligar)
        texto = intencao.ligar
          ? 'Seguindo a pessoa na câmera, senhor.'
          : 'Parei de seguir, senhor.'
      }
      interacao.registrarResposta(texto)
      interacao.concluir(camera === undefined ? 'falha' : 'sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'desligar') {
      const computador = this.deps.computador
      const agora = this.deps.relogio.agora().getTime()

      if (intencao.cancelar) {
        this.#desligamentoPendente.delete(sessaoId)
        await computador?.cancelarDesligamento()
        const texto = 'Desligamento cancelado, senhor.'
        interacao.registrarResposta(texto)
        interacao.concluir('sucesso')
        return { tipo: 'responder', texto, interacao }
      }

      if (computador === undefined || !computador.podeDesligar) {
        const texto = 'Não tenho permissão para desligar o computador, senhor.'
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      /*
       * Com a confirmação dispensada, o pedido reconhecido desliga na hora.
       *
       * Pedido do Jose em 2026-08-12: "ao dizer hey jarvis desligue o
       * computador é para desligar imediatamente". Cai a trava 2 de D28.
       *
       * **A trava 3 fica, e vira a que protege sozinha.** Sem a confirmação, a
       * contagem regressiva deixa de ser redundância e passa a ser a única
       * chance de voltar atrás depois de um wake word disparado por engano —
       * e este projeto tem falso positivo medido.
       *
       * `exigeConfirmacao` ignora tudo isto quando o pedido veio do modelo.
       */
      const podeDispensar =
        this.deps.exigirConfirmacaoParaDesligar === false &&
        intencao.exigeConfirmacao !== true

      if (!intencao.confirmado && !podeDispensar) {
        this.#desligamentoPendente.set(sessaoId, agora)
        // A frase pedida é longa de propósito (pedido do Jose): cinco palavras
        // não saem por acidente nem de um wake word disparado por ruído.
        const texto =
          `Desligar o computador, senhor? Diga "confirmar o desligamento do ` +
          `computador" para eu prosseguir.`
        interacao.registrarResposta(texto)
        interacao.concluir('sucesso')
        return { tipo: 'responder', texto, interacao }
      }

      if (!intencao.confirmado) {
        const segundos = this.deps.segundosAteDesligar ?? SEGUNDOS_ATE_DESLIGAR
        await computador.desligar(segundos)
        const texto = `Desligando, senhor. Diga "cancele o desligamento" se mudar de ideia.`
        interacao.registrarResposta(texto)
        interacao.concluir('sucesso')
        return { tipo: 'responder', texto, interacao }
      }

      const pedidoEm = this.#desligamentoPendente.get(sessaoId)
      this.#desligamentoPendente.delete(sessaoId)
      if (
        pedidoEm === undefined ||
        agora - pedidoEm > JANELA_DE_CONFIRMACAO_MS
      ) {
        // "Confirmar" sem nada pendente é conversa, não ordem. Tratar como
        // ordem faria a palavra virar um gatilho solto de desligamento.
        const texto = 'Não há nada para confirmar, senhor.'
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      await computador.desligar(
        this.deps.segundosAteDesligar ?? SEGUNDOS_ATE_DESLIGAR,
      )
      const texto = `Desligando, senhor. Diga "cancele o desligamento" se mudar de ideia.`
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'descartar') {
      const pendente = this.#fechamentoPendente.get(sessaoId)
      const agora = this.deps.relogio.agora().getTime()
      this.#fechamentoPendente.delete(sessaoId)

      if (
        pendente === undefined ||
        agora - pendente.quando > JANELA_DE_CONFIRMACAO_MS
      ) {
        // "Sem salvar" sem nada esperando não é ordem. O que ele **não** pode
        // fazer é cair em conversa: foi o modelo, respondendo a esta frase,
        // que disse que o bloco de notas tinha sido fechado sem salvar quando
        // ele continuava aberto na tela.
        const texto = 'Não há nada esperando para fechar, senhor.'
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      const alvo = pendente.aplicativo

      if (intencao.decisao === 'desistir') {
        const texto = `Deixando o ${alvo.nome} aberto, senhor.`
        interacao.registrarResposta(texto)
        interacao.concluir('sucesso')
        return { tipo: 'responder', texto, interacao }
      }

      if (intencao.decisao === 'salvar') {
        /*
         * Salvar e fechar, nesta ordem, **conferindo no fim**.
         *
         * O Ctrl+S não devolve se salvou: num documento que nunca teve nome, o
         * programa abre um diálogo pedindo um e fica esperando. Por isso o
         * veredito é o mesmo de sempre — o programa sumiu ou não sumiu — e a
         * frase segue o veredito, não a intenção.
         */
        try {
          await this.deps.computador?.salvar(alvo)
          await this.deps.computador?.fechar(alvo)
        } catch {
          // Continua aberto. Muito provavelmente o diálogo de "salvar como",
          // que pede um nome de arquivo — e nome de arquivo é coisa que este
          // agente não inventa por conta própria.
          this.#fechamentoPendente.set(sessaoId, {
            aplicativo: alvo,
            quando: agora,
          })
          const texto =
            `Salvei o que deu, senhor, mas o ${alvo.nome} continua aberto — ` +
            `deve estar pedindo um nome de arquivo. Diga "sem salvar" se ` +
            `puder descartar.`
          interacao.registrarResposta(texto)
          interacao.concluir('falha')
          return { tipo: 'responder', texto, interacao }
        }

        this.#pararDeDitarSe(sessaoId, alvo)
        const texto = `Salvo e fechado, senhor.`
        interacao.registrarResposta(texto)
        interacao.concluir('sucesso')
        return { tipo: 'responder', texto, interacao }
      }

      try {
        await this.deps.computador?.fecharDescartando(alvo)
      } catch {
        // Continua na tela depois do `/F`. Dizer que fechou aqui seria a
        // mentira de D20 outra vez, agora com o trabalho perdido de brinde.
        const texto = `Não consegui fechar o ${alvo.nome}, senhor.`
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      this.#pararDeDitarSe(sessaoId, alvo)
      const texto = `${alvo.nome} fechado sem salvar, senhor.`
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'ditado') {
      if (!intencao.ligado) {
        const parou = this.#ditando.delete(sessaoId)
        // Devolve o wake word ao pipeline. Sem isto ele continuaria capturando
        // tudo que fosse dito na sala, sem ninguém ter pedido.
        this.deps.escuta?.ditando(false)
        const texto = parou
          ? 'Parei de escrever, senhor.'
          : 'Não estava escrevendo, senhor.'
        interacao.registrarResposta(texto)
        interacao.concluir('sucesso')
        return { tipo: 'responder', texto, interacao }
      }

      const alvo = intencao.aplicativo
      if (alvo === undefined || this.deps.computador === undefined) {
        const texto = 'Não sei em qual programa escrever, senhor.'
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      // Abre antes de ditar. Mandar teclas para uma janela que não existe
      // erraria de alvo — e errar de alvo aqui é digitar num programa qualquer.
      try {
        await this.deps.computador.abrir(alvo)
      } catch {
        const texto = `Não consegui abrir ${alvo.nome}, senhor.`
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      this.#ditando.set(sessaoId, alvo)
      // O pipeline passa a capturar direto, sem "ei jarvis" a cada frase —
      // que é o que separa ditar de repetir a palavra de ativação vinte vezes.
      this.deps.escuta?.ditando(true)
      const texto = `Pode falar, senhor. Escrevendo no ${alvo.nome}.`
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'conta') {
      // A máquina sabe somar. Um modelo de 8B erra aritmética com toda a
      // confiança, e conta errada dita com segurança é pior que "não sei".
      const resultado = calcular(intencao)
      const texto = `Dá ${numeroPorExtenso(resultado)}, senhor.`
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'abrir_programa') {
      // Executa **antes** de responder, e a resposta conta o que aconteceu.
      //
      // É toda a razão de D20 existir: no teste que a originou, o agente disse
      // ter aberto o bloco de notas duas vezes sem nada ter acontecido. Aqui a
      // frase só é dita depois de o processo existir, e quando não existe ele
      // admite.
      const nome = intencao.aplicativo.nome
      const fechando = intencao.acao === 'fechar'
      try {
        if (fechando) {
          await this.deps.computador?.fechar(intencao.aplicativo)
          this.#fechamentoPendente.delete(sessaoId)
          // Fechou a janela onde o ditado escrevia: o modo morre junto, senão
          // a próxima frase iria para o vazio e o agente diria que escreveu.
          this.#pararDeDitarSe(sessaoId, intencao.aplicativo)
        } else {
          await this.deps.computador?.abrir(intencao.aplicativo)
        }
      } catch (erro) {
        if (erro instanceof ProgramaEsperandoSalvar) {
          // Nem "fechando" nem "não consegui": o pedido chegou e a janela
          // continua na tela esperando o usuário decidir. Dizer qualquer uma
          // das outras duas coisas seria descrever outra tela.
          this.#fechamentoPendente.set(sessaoId, {
            aplicativo: intencao.aplicativo,
            quando: this.deps.relogio.agora().getTime(),
          })

          /*
           * **O ditado para aqui, e isto é a metade que faltava.**
           *
           * A caixa de diálogo roubou o foco. Com o modo ligado, a próxima
           * frase não vai para o documento — vai para dentro do diálogo, onde
           * o campo em foco é o nome do arquivo. Foi assim que "fechar sem
           * salvar", dito para resolver o impasse, virou o nome do arquivo a
           * salvar. Digitar às cegas numa janela que não é a esperada é o
           * risco inteiro que `digitar` existe para não correr.
           */
          this.#pararDeDitarSe(sessaoId, intencao.aplicativo)

          // A frase descreve o que se **observou** — o programa continua na
          // tela —, e não uma causa que ninguém verificou. A primeira versão
          // afirmava a caixa de diálogo e errava no Docker, que só demorava
          // a sair.
          const texto =
            `O ${nome} continua aberto, senhor. Deve estar perguntando sobre ` +
            `o que não foi salvo. Diga "salve e feche", "sem salvar" para eu ` +
            `descartar, ou "deixe aberto".`
          interacao.registrarResposta(texto)
          interacao.concluir('falha')
          return { tipo: 'responder', texto, interacao }
        }

        if (erro instanceof ProgramaDoSistema) {
          // Recusa própria, e o motivo vai junto: sem ele o usuário repete o
          // pedido achando que não foi ouvido.
          const texto =
            `${nome} faz parte do Windows, senhor. Fechá-lo derrubaria a ` +
            `barra de tarefas.`
          interacao.registrarResposta(texto)
          interacao.concluir('falha')
          return { tipo: 'responder', texto, interacao }
        }

        const texto = fechando
          ? `${nome} não estava aberto, senhor.`
          : `Não consegui abrir ${nome}, senhor.`
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      const texto = fechando
        ? `Fechando ${nome}, senhor.`
        : `Abrindo ${nome}, senhor.`
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'buscar_na_web') {
      const { servico, termo } = intencao
      if (this.deps.navegador === undefined) {
        const texto = 'Não tenho navegador configurado, senhor.'
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      // Executa antes de responder, como D20 exige. A frase só é dita depois
      // de o navegador ter aberto de verdade.
      interacao.iniciarEtapa('execucao')
      const desfecho = await this.abrirNaWeb(servico, termo)
      interacao.encerrarEtapa('execucao')

      if (desfecho === 'falhou') {
        const texto = `Não consegui abrir o ${servico.nome}, senhor.`
        interacao.registrarResposta(texto)
        interacao.concluir('falha')
        return { tipo: 'responder', texto, interacao }
      }

      const texto =
        desfecho === 'tocando'
          ? `Tocando ${termo} no ${servico.nome}, senhor.`
          : termo === ''
            ? `Abrindo o ${servico.nome}, senhor.`
            : `Não escolhi por conta própria, senhor — abri a busca por ${termo} no ${servico.nome}.`
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'hora') {
      // O domínio responde, e o LLM não vê a pergunta. Ver `HoraPedida`.
      const agora = this.deps.relogio.agora()
      const texto = intencao.comData
        ? `Hoje é ${dataPorExtenso(agora, FUSO_DA_CASA)}, senhor. São ${horaPorExtenso(agora, FUSO_DA_CASA)}.`
        : `São ${horaPorExtenso(agora, FUSO_DA_CASA)}, senhor.`
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo === 'interface') {
      const texto = intencao.mostrar
        ? 'Interface de volta, senhor.'
        : 'Escondendo a interface, senhor.'
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    if (intencao.tipo !== 'comando') {
      const texto = frasear(intencao)
      interacao.registrarResposta(texto)
      interacao.concluir(
        intencao.tipo === 'pedir_desambiguacao' ? 'ambigua' : 'falha',
      )
      return { tipo: 'responder', texto, interacao }
    }

    interacao.iniciarEtapa('execucao')
    const estado = await this.deps.controlador.aplicar(intencao.comando)
    interacao.encerrarEtapa('execucao')
    interacao.registrarComando(intencao.comando)

    if (!estado.alcancavel) {
      const texto = `${intencao.alvo.nome} não respondeu, senhor.`
      interacao.registrarResposta(texto)
      interacao.concluir('falha')
      return { tipo: 'responder', texto, interacao }
    }

    const texto = estado.ligado
      ? 'Luz ligada, senhor.'
      : 'Luz desligada, senhor.'
    interacao.registrarResposta(texto)
    interacao.concluir('sucesso')
    return { tipo: 'responder', texto, interacao }
  }

  /**
   * Guarda o que o usuário mandou lembrar, e **lê de volta**.
   *
   * A releitura é o que substitui o passo de confirmação. Perguntar "guardo
   * isso?" seria fricção sobre algo que a pessoa acabou de pedir, e um passo a
   * mais em cima do orçamento de latência de D6. Repetir o que foi guardado
   * resolve o mesmo problema depois em vez de antes: se o STT ouviu errado,
   * aparece na hora, e apagar é um clique no painel.
   *
   * A escrita entra em `execucao` porque é isso que ela é — a ação que esta
   * volta executou. Sem a etapa, a gravação some da tabela de latência.
   */
  private async guardarFato(
    interacao: Interacao,
    intencao: Extract<Intencao, { tipo: 'registrar_fato' }>,
  ): Promise<Desfecho> {
    interacao.iniciarEtapa('execucao')
    const { fato, novo } = await this.deps.registrarFato.executar({
      texto: intencao.texto,
      // Dito, nunca inferido: só chega aqui com gatilho explícito, e a origem
      // é o que permite ao usuário distinguir "eu disse isso" de "ele deduziu"
      // na hora de esquecer.
      origem: 'dito',
      sensibilidade: intencao.sensibilidade,
    })
    interacao.encerrarEtapa('execucao')

    const texto = novo
      ? `Guardado, senhor: ${fato.texto}`
      : `Disso eu já sabia, senhor.`

    interacao.registrarResposta(texto)
    interacao.concluir('sucesso')
    return { tipo: 'responder', texto, interacao }
  }

  /**
   * "Aprenda a abrir o Spotify" — procura no disco e amplia a lista.
   *
   * **Lê de volta o que aprendeu, com o caminho completo.** É a mesma escolha
   * de D24 para o fato pessoal: releitura em vez de confirmação. Perguntar
   * "guardo?" seria fricção sobre algo que a pessoa acabou de pedir, e o que
   * de fato precisa ser conferido não é _se_ guardou, é **qual executável** —
   * e isso um "sim/não" não mostraria.
   *
   * Vários candidatos viram pergunta, nunca palpite. Escolher entre "Chrome" e
   * "Chrome Remote Desktop" sozinho deixaria o errado guardado para sempre.
   */
  private async aprenderPrograma(
    interacao: Interacao,
    nome: string,
  ): Promise<Desfecho> {
    const responder = (texto: string, ok: boolean): Desfecho => {
      interacao.registrarResposta(texto)
      interacao.concluir(ok ? 'sucesso' : 'falha')
      return { tipo: 'responder', texto, interacao }
    }

    const computador = this.deps.computador
    if (
      computador === undefined ||
      this.deps.localizadorDePrograma === undefined
    ) {
      return responder('Não sei procurar programas, senhor.', false)
    }

    interacao.iniciarEtapa('execucao')
    const achados = await this.deps.localizadorDePrograma.procurar(nome)
    interacao.encerrarEtapa('execucao')

    if (achados.length === 0) {
      return responder(
        `Não achei nenhum programa chamado ${nome} instalado, senhor.`,
        false,
      )
    }

    if (achados.length > 1) {
      // Três, e não todos: uma lista falada longa não é escutável, e quem
      // ouviu cinco nomes não lembra o primeiro.
      const nomes = achados.slice(0, 3).map((achado) => achado.nome)
      const ultimo = nomes.pop() ?? ''
      const lista =
        nomes.length === 0 ? ultimo : `${nomes.join(', ')} ou ${ultimo}`
      return responder(`Achei mais de um, senhor: ${lista}. Qual deles?`, false)
    }

    const escolhido = achados[0]
    if (escolhido === undefined) return responder('Não achei, senhor.', false)

    /*
     * **O nome falado entra como apelido, e isso não é detalhe.**
     *
     * Veio de um caso real: o agente aprendeu "Docker Desktop" — o nome
     * instalado —, disse que tinha aprendido, e depois não abria com "abra o
     * Docker". A lista casa a chave inteira contra a frase, e "docker desktop"
     * não está dentro de "abra o docker". Quem ensinou disse "Docker", e é por
     * "Docker" que ele vai pedir amanhã.
     */
    const apelidos = [nome]

    // A lista vale agora; o banco faz valer no próximo boot. Nesta ordem: se a
    // escrita falhar, o usuário ainda consegue usar o que pediu nesta sessão,
    // e o pior caso é ter de ensinar de novo amanhã.
    computador.aprender(escolhido.nome, escolhido.executavel, apelidos)
    await this.deps.aplicativos?.guardar({ ...escolhido, apelidos })

    return responder(
      `Aprendi, senhor. ${escolhido.nome}, em ${escolhido.executavel}. ` +
        `Agora é só pedir para abrir.`,
      true,
    )
  }

  /**
   * Cria a `Rotina` que o usuário acabou de ensinar falando.
   *
   * O resolvedor entrega gatilho e efeito como texto; quem os transforma em
   * `Comando` é este caso de uso, porque é ele que tem a casa em mãos. Um
   * serviço de domínio sem I/O não pode saber qual lâmpada é "a luz da sala".
   *
   * **Guarda o efeito resolvido, não a frase.** A rotina fica com o id do
   * dispositivo, e não com "apague a luz da sala" para reinterpretar a cada
   * disparo: renomear a lâmpada no painel não pode calar uma rotina que já
   * funcionava, e reinterpretar texto todo dia é uma chance nova de errar de
   * alvo por dia.
   */
  private async ensinarRotina(
    interacao: Interacao,
    intencao: Extract<Intencao, { tipo: 'ensinar_rotina' }>,
    dispositivos: readonly Dispositivo[],
    rotinas: readonly Rotina[],
  ): Promise<Desfecho> {
    const recusar = (motivo: string): Desfecho => {
      interacao.registrarResposta(motivo)
      interacao.concluir('falha')
      return { tipo: 'responder', texto: motivo, interacao }
    }

    const gatilho = intencao.gatilho
    if (palavras(gatilho).length === 0) {
      return recusar('Não entendi qual seria a frase, senhor.')
    }

    /*
     * **O gatilho não pode já querer dizer outra coisa.**
     *
     * Ensinar "apague a luz" como gatilho criaria uma frase que o resolvedor
     * encontra antes de chegar às rotinas — a rotina nasceria morta, e o
     * usuário passaria a semana achando que ela funciona. Resolver o gatilho
     * sozinho responde exatamente essa pergunta: se ele não cai em conversa,
     * já tem dono.
     */
    const jaSignifica = this.deps.resolvedor.resolver(
      Enunciado.de(gatilho),
      dispositivos,
      rotinas,
      this.deps.computador?.permitidos() ?? [],
    )
    if (jaSignifica.tipo !== 'conversa') {
      return recusar(
        `"${gatilho}" já significa outra coisa para mim, senhor. Escolha ` +
          `outra frase.`,
      )
    }

    let acoes: readonly AcaoDaRotina[] = []
    let capacidades: readonly CapacidadeDaRotina[] = []
    let resposta: string | undefined
    let efeitoFalado: string

    if (intencao.efeito.tipo === 'resposta') {
      if (intencao.efeito.texto.trim() === '') {
        return recusar('Não entendi o que eu deveria responder, senhor.')
      }
      resposta = intencao.efeito.texto
      efeitoFalado = `respondo: ${resposta}`
    } else {
      const resolvido = await this.resolverEfeitos(
        intencao.efeito.texto,
        dispositivos,
      )
      if (typeof resolvido === 'string') return recusar(resolvido)

      acoes = resolvido.acoes
      capacidades = resolvido.capacidades
      efeitoFalado = listar(resolvido.falas, 'e')
    }

    interacao.iniciarEtapa('execucao')
    await this.deps.rotinas.guardar(
      Rotina.de({
        id: this.deps.novoId(),
        nome: gatilho,
        frases: [gatilho],
        acoes,
        capacidades,
        resposta,
      }),
    )
    interacao.encerrarEtapa('execucao')

    // Repete o que guardou, como o fato pessoal faz. Se o STT ouviu outra
    // coisa, aparece agora — e não na primeira vez que a rotina não disparar.
    const texto = `Guardado, senhor. Quando o senhor disser "${gatilho}", eu ${efeitoFalado}.`
    interacao.registrarResposta(texto)
    interacao.concluir('sucesso')
    return { tipo: 'responder', texto, interacao }
  }

  /**
   * Toca o primeiro resultado; abre a busca quando não dá.
   *
   * Os três desfechos são legítimos e **têm frases diferentes**. Dizer
   * "tocando" com a página de resultados na tela seria a mentira de D20 outra
   * vez — e aqui ela sairia fácil, porque quem pede música espera música e não
   * confere.
   *
   * Devolve o desfecho em vez de falar: quem chama é o pedido direto ou uma
   * rotina, e a mesma execução vira frases diferentes nos dois casos.
   */
  private async abrirNaWeb(
    servico: ServicoWeb,
    termo: string,
  ): Promise<'tocando' | 'busca' | 'falhou'> {
    if (this.deps.navegador === undefined) return 'falhou'

    if (termo !== '' && this.deps.localizador !== undefined) {
      const id = await this.deps.localizador.primeiro(termo)
      if (id !== undefined) {
        try {
          await this.deps.navegador.assistir(servico, id)
          return 'tocando'
        } catch {
          // Cai para a busca abaixo. Um vídeo que não abriu não é motivo para
          // o pedido inteiro falhar.
        }
      }
    }

    try {
      await this.deps.navegador.buscar(servico, termo)
      return 'busca'
    } catch {
      return 'falhou'
    }
  }

  /**
   * "apague a luz da sala e abra o Netflix" → os dois efeitos, resolvidos.
   *
   * D31, passo 5. Devolve **texto** quando recusa, e não uma exceção: recusar é
   * desfecho comum aqui — a metade dos pedidos de ensino nomeia algo que o
   * agente não conhece — e cada recusa tem a sua frase.
   *
   * **Parte pelo "e" primeiro, e só cai para a frase inteira se alguma parte
   * não resolver.** A ordem inversa parece mais segura e é pior: "apague a luz
   * da sala e abra o Netflix" resolve inteira como um comando de dispositivo —
   * o resolvedor acha verbo e alvo no começo e ignora o resto **em silêncio**.
   * A rotina nasceria pela metade, e o usuário só descobriria no dia em que o
   * Netflix não abrisse.
   *
   * O caminho de volta cobre o outro caso: "apague a luz da sala e da cozinha"
   * quebra em duas, "da cozinha" não resolve sozinha, e a frase inteira volta a
   * valer — que é exatamente o que este método fazia antes de existir.
   */
  private async resolverEfeitos(
    texto: string,
    dispositivos: readonly Dispositivo[],
  ): Promise<EfeitosResolvidos | string> {
    const partes = separarEfeitos(texto)
    let recusaDasPartes: string | undefined

    if (partes.length > 1) {
      const resolvidas = await Promise.all(
        partes.map((parte, posicao) =>
          // O verbo da primeira parte é herdado pelas seguintes: "abra o
          // Insomnia e o Docker" tem um verbo só, e a segunda metade sem ele
          // não é pedido nenhum.
          this.resolverUmEfeito(
            parte,
            dispositivos,
            posicao === 0 ? undefined : primeiraPalavra(partes[0] ?? ''),
          ),
        ),
      )

      const efeitos = resolvidas.filter(
        (efeito): efeito is EfeitoResolvido =>
          efeito !== undefined && typeof efeito !== 'string',
      )
      if (efeitos.length === partes.length) return juntar(efeitos)

      /*
       * **A metade que falhou tinha verbo próprio? Então não há volta.**
       *
       * É o que separa os dois casos que a divisão produz. "Apague a luz da
       * sala e da cozinha" tem uma ordem só, e "da cozinha" é continuação do
       * alvo: a frase inteira ainda é a leitura certa. "Apague a luz da sala e
       * abra o Photoshop" tem duas, e a segunda falhou de verdade — voltar
       * para a frase inteira aqui guardaria só a luz, **em silêncio**, e a
       * rotina faria metade do que foi pedido todo dia até alguém reparar.
       */
      const falhouUmaOrdem = partes.some(
        (parte, posicao) =>
          typeof resolvidas[posicao] !== 'object' && abreOrdem(parte),
      )

      // A recusa fica guardada, não devolvida ainda: quando há volta, a frase
      // inteira ainda tem chance. Ela vale se a volta também falhar — "não
      // conheço o Photoshop" explica muito mais que "não entendi".
      recusaDasPartes = resolvidas.find((efeito) => typeof efeito === 'string')

      if (falhouUmaOrdem) {
        return (
          recusaDasPartes ??
          'Não entendi o que fazer quando eu ouvir isso, senhor.'
        )
      }
    }

    const unico = await this.resolverUmEfeito(texto, dispositivos, undefined)
    if (unico !== undefined && typeof unico !== 'string') return juntar([unico])

    return (
      recusaDasPartes ??
      (typeof unico === 'string'
        ? unico
        : 'Não entendi o que fazer quando eu ouvir isso, senhor.')
    )
  }

  /**
   * Um pedaço do efeito, resolvido pelo mesmo caminho de um pedido falado.
   *
   * Reusa `resolverComSegundoPasse`, e é o que faz "toque tal música no
   * YouTube" virar rotina: sem o segundo passe, só o que as regras reconhecem
   * poderia ser ensinado, e a lista de capacidades de D31 ficaria de fora
   * justamente na hora em que ela é mais útil.
   *
   * Sem rotinas na lista, de propósito: uma frase de gatilho dentro do efeito
   * não pode sequestrar o que está sendo ensinado agora.
   */
  private async resolverUmEfeito(
    texto: string,
    dispositivos: readonly Dispositivo[],
    verboHerdado: string | undefined,
  ): Promise<EfeitoResolvido | string | undefined> {
    let intencao = await this.resolverComSegundoPasse(
      Enunciado.de(texto),
      dispositivos,
      [],
      false,
    )

    if (intencao.tipo === 'conversa' && verboHerdado !== undefined) {
      intencao = await this.resolverComSegundoPasse(
        Enunciado.de(`${verboHerdado} ${texto}`),
        dispositivos,
        [],
        false,
      )
    }

    if (intencao.tipo === 'comando') {
      const ligando = intencao.comando.acao === 'ligar'
      return {
        acao: {
          dispositivoId: intencao.comando.dispositivoId,
          acao: intencao.comando.acao,
        },
        fala: `${ligando ? 'acendo' : 'apago'} ${intencao.alvo.nome}`,
        gerundio: `${ligando ? 'acendendo' : 'apagando'} ${intencao.alvo.nome}`,
      }
    }

    if (intencao.tipo === 'abrir_programa') {
      const { aplicativo, acao } = intencao
      return {
        capacidade: {
          tipo: 'programa',
          chave: aplicativo.chave,
          nome: aplicativo.nome,
          acao,
        },
        fala: `${acao === 'abrir' ? 'abro' : 'fecho'} ${aplicativo.nome}`,
        gerundio: `${acao === 'abrir' ? 'abrindo' : 'fechando'} ${
          aplicativo.nome
        }`,
      }
    }

    if (intencao.tipo === 'buscar_na_web') {
      const { servico, termo } = intencao
      return {
        capacidade: { tipo: 'busca', servico: servico.nome, termo },
        fala:
          termo === ''
            ? `abro o ${servico.nome}`
            : `procuro ${termo} no ${servico.nome}`,
        gerundio:
          termo === ''
            ? `abrindo o ${servico.nome}`
            : `procurando ${termo} no ${servico.nome}`,
      }
    }

    if (intencao.tipo === 'pedir_desambiguacao') {
      return 'Preciso saber qual aparelho, senhor. Diga o nome dele na frase.'
    }

    /*
     * **Desligar não vira rotina, e a recusa é da natureza da ação.**
     *
     * As três travas de D28 vivem no caminho falado: a permissão no `.env`, a
     * confirmação num segundo turno, e a contagem cancelável. Uma rotina que
     * desligasse a máquina seria um quarto caminho até o `shutdown` — disparado
     * por uma frase que o usuário escolheu justamente por ser curta, e que
     * portanto sai fácil de um falso positivo do wake word.
     *
     * Recusar aqui não tira nada de ninguém: "desligue o computador" continua
     * funcionando dito na hora, com as travas inteiras.
     */
    if (intencao.tipo === 'desligar') {
      return (
        'Não guardo o desligamento numa frase, senhor. Prefiro que o senhor ' +
        'me peça na hora.'
      )
    }

    // `resposta_de_erro` traz a frase certa pronta — "não conheço o Netflix,
    // diga aprenda a abrir o Netflix". Repeti-la é melhor que a recusa
    // genérica, porque ela ensina a saída.
    if (intencao.tipo === 'resposta_de_erro') return intencao.mensagem

    return undefined
  }

  /**
   * Executa todos os comandos da rotina e conta o que deu certo.
   *
   * Uma rotina parcialmente executada precisa dizer isso: "boa noite" que
   * apagou duas de três luzes não é sucesso, e responder "pronto" mandaria o
   * usuário dormir achando que a casa está apagada.
   */
  private async executarRotina(
    interacao: Interacao,
    intencao: Extract<Intencao, { tipo: 'rotina' }>,
    dispositivos: readonly Dispositivo[],
  ): Promise<Desfecho> {
    const comandos = intencao.rotina.comandos
    const capacidades = intencao.rotina.capacidades
    const porId = new Map(dispositivos.map((d) => [d.id, d]))

    // Rotina que só fala: nada a executar, nada que possa falhar.
    if (intencao.rotina.vazia) {
      const texto = intencao.rotina.resposta ?? 'Pois não, senhor.'
      interacao.registrarResposta(texto)
      interacao.concluir('sucesso')
      return { tipo: 'responder', texto, interacao }
    }

    interacao.iniciarEtapa('execucao')
    /*
     * A casa em paralelo, o computador em fila.
     *
     * Apagar três luzes uma de cada vez seria três vezes mais lento sem ganho
     * nenhum — cada lâmpada é uma requisição independente. Já abrir dois
     * programas ao mesmo tempo faz as janelas brigarem pelo foco, e a ordem
     * que o usuário ditou existe justamente porque ele quer uma na frente da
     * outra.
     */
    const [estados, desfechos] = await Promise.all([
      Promise.all(
        comandos.map((comando) => this.deps.controlador.aplicar(comando)),
      ),
      this.executarCapacidades(capacidades),
    ])
    interacao.encerrarEtapa('execucao')

    const falhasDeCapacidade = capacidades
      .filter((_, posicao) => desfechos[posicao] !== true)
      .map(descreverCapacidade)

    const falharam: string[] = []
    for (const [posicao, comando] of comandos.entries()) {
      const estado = estados[posicao]
      if (estado?.alcancavel === true) {
        interacao.registrarComando(comando)
      } else {
        falharam.push(
          porId.get(comando.dispositivoId)?.nome ?? comando.dispositivoId,
        )
      }
    }

    const total = comandos.length + capacidades.length
    if (falharam.length + falhasDeCapacidade.length === total) {
      /*
       * Falhou tudo, e mesmo aqui a frase precisa dizer **o quê**.
       *
       * "Nada respondeu" descreve lâmpada que não atende; um programa que não
       * abriu não respondeu coisa nenhuma — ele nem foi encontrado. Dizer a
       * mesma coisa dos dois mandaria o usuário conferir a casa por causa de
       * um Insomnia que saiu da lista.
       */
      const texto =
        falhasDeCapacidade.length === 0
          ? 'Não consegui, senhor. Nada respondeu.'
          : `Não consegui ${listar(falhasDeCapacidade, 'nem')}, senhor.` +
            (falharam.length > 0 ? ` E ${listar(falharam)} não respondeu.` : '')

      interacao.registrarResposta(texto)
      interacao.concluir('falha')
      return { tipo: 'responder', texto, interacao }
    }

    /*
     * A resposta ensinada ganha da padrão: se o usuário escreveu o que ele deve
     * dizer ao chegar em casa, é isso que ele diz.
     *
     * Sem ela, a frase depende do que a rotina faz. "Luz ligada, senhor" era a
     * padrão quando rotina só mexia em lâmpada; com programa e web na jogada,
     * ela passaria a anunciar uma luz que ninguém acendeu.
     */
    let texto = intencao.rotina.resposta ?? this.falaPadrao(comandos)

    if (falharam.length > 0) {
      texto = `${texto} Mas ${listar(falharam)} não respondeu.`
    }
    if (falhasDeCapacidade.length > 0) {
      texto = `${texto} E não consegui ${listar(falhasDeCapacidade, 'nem')}.`
    }

    interacao.registrarResposta(texto)
    interacao.concluir(
      falharam.length + falhasDeCapacidade.length > 0 ? 'falha' : 'sucesso',
    )
    return { tipo: 'responder', texto, interacao }
  }

  /**
   * O pedido tem mais de uma ordem dentro? Devolve todas, ou `undefined`.
   *
   * `undefined` quer dizer "siga o caminho de sempre" — e é a resposta na
   * maioria esmagadora das frases. Três portões, nesta ordem, porque cada um é
   * mais barato que o seguinte:
   *
   * 1. **A frase inteira já resolveu em algo executável.** Conversa não divide:
   *    "gosto de café e chá" não paga nada.
   * 2. **Há mais de um pedaço.** Sem "e" nem vírgula, não há o que juntar.
   * 3. **Todos os pedaços resolvem.** Um só que não resolva devolve o controle
   *    à intenção da frase inteira, que é exatamente o comportamento anterior.
   *
   * O passe 3 pode custar uma ida ao modelo por pedaço, e vale: é ele que faz
   * "abra o insominar" virar Insomnia dentro de um pedido de duas metades.
   */
  private async loteDoPedido(
    intencao: Intencao,
    enunciado: Enunciado,
    dispositivos: readonly Dispositivo[],
  ): Promise<EfeitoResolvido[] | undefined> {
    if (
      intencao.tipo !== 'comando' &&
      intencao.tipo !== 'abrir_programa' &&
      intencao.tipo !== 'buscar_na_web'
    ) {
      return undefined
    }

    const partes = separarEfeitos(enunciado.texto)
    if (partes.length < 2) return undefined

    const resolvidas = await Promise.all(
      partes.map((parte, posicao) =>
        this.resolverUmEfeito(
          parte,
          dispositivos,
          posicao === 0 ? undefined : primeiraPalavra(partes[0] ?? ''),
        ),
      ),
    )

    const efeitos = resolvidas.filter(
      (efeito): efeito is EfeitoResolvido =>
        efeito !== undefined && typeof efeito !== 'string',
    )
    return efeitos.length === partes.length ? efeitos : undefined
  }

  /**
   * Executa várias ordens de uma frase só, e conta o que aconteceu em cada uma.
   *
   * A frase de volta é montada com o **gerúndio de cada efeito** — "Abrindo
   * Insomnia e Docker Desktop, senhor" —, e não com um "pronto" genérico. É a
   * mesma exigência de D20 de sempre: a resposta descreve o que foi feito, e
   * num pedido de duas metades ela precisa provar que as duas aconteceram.
   */
  private async executarLote(
    interacao: Interacao,
    efeitos: readonly EfeitoResolvido[],
    dispositivos: readonly Dispositivo[],
  ): Promise<Desfecho> {
    const comandos = efeitos
      .map((efeito) => efeito.acao)
      .filter((acao) => acao !== undefined)
      .map((acao) => Comando.de(acao.acao, acao.dispositivoId))
    const capacidades = efeitos
      .map((efeito) => efeito.capacidade)
      .filter((capacidade) => capacidade !== undefined)

    interacao.iniciarEtapa('execucao')
    const [estados, desfechos] = await Promise.all([
      Promise.all(
        comandos.map((comando) => this.deps.controlador.aplicar(comando)),
      ),
      this.executarCapacidades(capacidades),
    ])
    interacao.encerrarEtapa('execucao')

    const porId = new Map(dispositivos.map((d) => [d.id, d]))
    const feitos: string[] = []
    const falharam: string[] = []
    let posicaoDeComando = 0
    let posicaoDeCapacidade = 0

    for (const efeito of efeitos) {
      const deuCerto =
        efeito.acao === undefined
          ? desfechos[posicaoDeCapacidade++] === true
          : estados[posicaoDeComando++]?.alcancavel === true

      if (deuCerto) {
        const comando = comandos[posicaoDeComando - 1]
        if (efeito.acao !== undefined && comando !== undefined) {
          interacao.registrarComando(comando)
        }
        feitos.push(efeito.gerundio)
      } else {
        falharam.push(
          efeito.acao === undefined
            ? efeito.gerundio
            : (porId.get(efeito.acao.dispositivoId)?.nome ??
                efeito.acao.dispositivoId),
        )
      }
    }

    if (feitos.length === 0) {
      const texto = 'Não consegui, senhor. Nada respondeu.'
      interacao.registrarResposta(texto)
      interacao.concluir('falha')
      return { tipo: 'responder', texto, interacao }
    }

    let texto = `${maiuscula(juntarGerundios(feitos))}, senhor.`
    if (falharam.length > 0) {
      texto = `${texto} Mas não consegui ${listar(falharam, 'nem')}.`
    }

    interacao.registrarResposta(texto)
    interacao.concluir(falharam.length > 0 ? 'falha' : 'sucesso')
    return { tipo: 'responder', texto, interacao }
  }

  /** "Luz ligada" só quando havia luz; senão, o genérico honesto. */
  private falaPadrao(comandos: readonly Comando[]): string {
    if (comandos.length === 0) return 'Pronto, senhor.'
    return comandos[0]?.acao === 'ligar'
      ? 'Luz ligada, senhor.'
      : 'Luz desligada, senhor.'
  }

  /**
   * Executa as capacidades da rotina, em ordem, e devolve o que não deu certo.
   *
   * As falhas voltam **descritas** ("abrir o Netflix"), e não contadas: a
   * frase precisa dizer o que ficou faltando, senão o usuário vai conferir a
   * casa inteira para descobrir.
   *
   * **A lista de permissão é consultada agora, e não no ensino.** É o que
   * mantém a barreira de D20 de pé: o programa que saiu da lista para de abrir
   * no dia seguinte, em vez de continuar abrindo por uma rotina antiga que
   * guardou o objeto. Some da lista, vira falha honesta.
   */
  private async executarCapacidades(
    capacidades: readonly CapacidadeDaRotina[],
  ): Promise<boolean[]> {
    const desfechos: boolean[] = []

    for (const capacidade of capacidades) {
      if (capacidade.tipo === 'busca') {
        const servico = this.deps.navegador
          ?.servicos()
          .find((candidato) => candidato.nome === capacidade.servico)

        const desfecho =
          servico === undefined
            ? 'falhou'
            : await this.abrirNaWeb(servico, capacidade.termo)

        desfechos.push(desfecho !== 'falhou')
        continue
      }

      const aplicativo = this.deps.computador
        ?.permitidos()
        .find((candidato) => candidato.chave === capacidade.chave)

      if (aplicativo === undefined) {
        desfechos.push(false)
        continue
      }

      try {
        if (capacidade.acao === 'abrir') {
          await this.deps.computador?.abrir(aplicativo)
        } else {
          await this.deps.computador?.fechar(aplicativo)
        }
        desfechos.push(true)
      } catch {
        // Inclui o `ProgramaEsperandoSalvar`: num lote, a caixa de diálogo não
        // tem como ser respondida no turno seguinte — o usuário disse uma frase
        // que faz cinco coisas, e não pediu para fechar aquele programa. Dizer
        // que ficou faltando é a única resposta honesta.
        desfechos.push(false)
      }
    }

    return desfechos
  }
}

/**
 * Como cada painel se chama quando o agente fala dele.
 *
 * Com artigo, porque a frase é falada: "abrindo o histórico" soa como gente,
 * "abrindo histórico" soa como sistema.
 */
const NOME_DO_PAINEL: Record<NomeDePainel, string> = {
  historico: 'o histórico',
  diagnostico: 'o diagnóstico',
  latencia: 'a latência',
  audio: 'o áudio',
  frases: 'as frases',
  memoria: 'a memória',
  camera: 'a câmera da entrada',
}

/** Como a direção do PTZ entra na frase: "movendo a câmera para a direita". */
const DIRECAO_FALADA: Record<DirecaoDaCamera, string> = {
  DIREITA: 'a direita',
  ESQUERDA: 'a esquerda',
  CIMA: 'cima',
  BAIXO: 'baixo',
}

/**
 * As respostas que não passam pelo LLM.
 *
 * Ficam aqui, e não no módulo da persona, porque não são prompt: são texto
 * final, curto e determinístico. Mandar "qual luz?" para um modelo de 8B custa
 * meio segundo e às vezes volta diferente — em resposta fixa, isso é só risco.
 * O tom segue o mesmo da persona: formal, curto, sem preâmbulo.
 */
function frasear(intencao: Intencao): string {
  switch (intencao.tipo) {
    case 'pedir_repeticao':
      return 'Não entendi bem, senhor. Pode repetir?'
    case 'pedir_desambiguacao': {
      const nomes = intencao.candidatos.map((d) => d.nome)
      return `Qual delas, senhor? ${listar(nomes)}.`
    }
    case 'resposta_de_erro':
      return intencao.mensagem
    default:
      return 'Pois não, senhor.'
  }
}

/**
 * Um efeito de rotina já resolvido, com a frase que o descreve.
 *
 * A fala anda junto porque quem sabe descrever o efeito é quem acabou de
 * resolvê-lo: ali existe o `Dispositivo` e o `Aplicativo`, com os nomes que o
 * usuário reconhece. Remontar a frase depois, a partir do id guardado, seria
 * procurar de novo o que já estava em mãos.
 */
type EfeitoResolvido = {
  /** Como o agente promete o efeito: "acendo a luz da sala". */
  readonly fala: string
  /** Como ele relata o efeito acontecendo: "acendendo a luz da sala". */
  readonly gerundio: string
} & (
  | { readonly acao: AcaoDaRotina; readonly capacidade?: undefined }
  | { readonly capacidade: CapacidadeDaRotina; readonly acao?: undefined }
)

interface EfeitosResolvidos {
  readonly acoes: readonly AcaoDaRotina[]
  readonly capacidades: readonly CapacidadeDaRotina[]
  readonly falas: readonly string[]
}

function juntar(efeitos: readonly EfeitoResolvido[]): EfeitosResolvidos {
  return {
    acoes: efeitos
      .map((efeito) => efeito.acao)
      .filter((acao) => acao !== undefined),
    capacidades: efeitos
      .map((efeito) => efeito.capacidade)
      .filter((capacidade) => capacidade !== undefined),
    falas: efeitos.map((efeito) => efeito.fala),
  }
}

/**
 * "apague a luz e abra o Netflix" → as duas metades.
 *
 * Separa por "e" e por vírgula, que é como se dita uma sequência em voz alta.
 * O "e" precisa estar cercado de espaço — sem isso, "abra o **e**dge" perderia
 * a primeira letra do programa.
 *
 * As palavras que costumam vir grudadas no "e" saem junto: "e depois",
 * "e também". Elas são cola, não efeito, e ficariam na frente do verbo da
 * segunda metade.
 *
 * Pedaço vazio é descartado em vez de virar erro: "apague a luz e" é uma frase
 * que o Whisper produz sozinho quando corta o áudio no fim.
 */
function separarEfeitos(texto: string): string[] {
  return texto
    .split(
      /\s*[,;]\s*|\s+e\s+(?:depois\s+|então\s+|entao\s+|também\s+|tambem\s+)?/i,
    )
    .map((parte) => parte.trim())
    .filter((parte) => parte !== '')
}

/** "abrir Netflix", "abrir o YouTube" — o que ficou faltando, dito em voz. */
function descreverCapacidade(capacidade: CapacidadeDaRotina): string {
  return capacidade.tipo === 'busca'
    ? `abrir o ${capacidade.servico}`
    : `${capacidade.acao} ${capacidade.nome}`
}

/**
 * "abrindo Insomnia e Docker Desktop" — e não "abrindo X e abrindo Y".
 *
 * O verbo repetido é como ninguém fala. Quando os efeitos são de naturezas
 * diferentes ele fica, porque aí não é repetição: "acendendo a luz da sala e
 * abrindo o Insomnia" precisa dos dois verbos para dizer as duas coisas.
 */
function juntarGerundios(feitos: readonly string[]): string {
  const verbo = primeiraPalavra(feitos[0] ?? '')
  if (
    verbo === undefined ||
    feitos.length < 2 ||
    !feitos.every((feito) => primeiraPalavra(feito) === verbo)
  ) {
    return listar(feitos, 'e')
  }

  const alvos = feitos.map((feito) => feito.slice(verbo.length).trim())
  return `${verbo} ${listar(alvos, 'e')}`
}

/** Primeira letra maiúscula — a frase falada começa como frase. */
function maiuscula(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1)
}

/** O verbo que abre a frase — herdado pelas partes que vieram sem um. */
function primeiraPalavra(texto: string): string | undefined {
  return texto.trim().split(/\s+/)[0]
}

/**
 * "a, b ou c" — como se fala, não como se serializa.
 *
 * O conector é parâmetro porque a mesma frase serve para escolher e para
 * enumerar: "qual delas, a da sala **ou** a do quarto?" e "apago a luz **e**
 * abro o Netflix". Duas funções quase iguais divergiriam na primeira vírgula.
 */
function listar(nomes: readonly string[], conector = 'ou'): string {
  if (nomes.length <= 1) return nomes[0] ?? ''
  return `${nomes.slice(0, -1).join(', ')} ${conector} ${nomes.at(-1) ?? ''}`
}
