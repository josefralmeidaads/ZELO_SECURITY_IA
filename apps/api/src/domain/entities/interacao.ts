import { EtapaNaoAberta } from '../errors/etapa-nao-aberta.js'
import { InteracaoJaConcluida } from '../errors/interacao-ja-concluida.js'
import type { Relogio } from '../ports/relogio.js'
import type { Comando } from '../value-objects/comando.js'
import type { DecisaoDeRoteamento } from '../value-objects/destino-llm.js'
import type { Enunciado } from '../value-objects/enunciado.js'
import {
  EtapaDaInteracao,
  type NomeDeEtapa,
} from '../value-objects/etapa-da-interacao.js'
import type { Intencao } from '../value-objects/intencao.js'

/**
 * Como a interação terminou.
 *
 * `ambigua` não é falha: o agente perguntou "qual luz?" e fez a coisa certa.
 * Contá-la como erro esconderia o sinal que interessa — desambiguação demais
 * quer dizer que os dispositivos estão mal nomeados, não que o sistema quebrou.
 */
export type ResultadoDaInteracao =
  'sucesso' | 'falha' | 'ambigua' | 'abandonada'

/**
 * Agregado raiz de D2 (docs/decisoes.md) — uma volta completa do agente.
 *
 * `Interacao` e não `Traco`: "o vocabulário do domínio é o do usuário, não o
 * da observabilidade — e a tela já se chama linha do tempo de interação".
 *
 * A `Intencao` é opcional porque **ausência é dado**: uma interação que
 * terminou sem intenção resolvida é justamente o caso que a timeline precisa
 * mostrar.
 *
 * `Compartilhamento[]` está no desenho de D2 e não aparece aqui: quem o
 * produz é o `AutorizadorDeCompartilhamento`, que nasce na fase 6. Campo sem
 * produtor é o agregado ocioso que D9 tirou do caminho.
 */
export class Interacao {
  private readonly _etapas: EtapaDaInteracao[] = []
  private readonly _comandos: Comando[] = []
  private _intencao: Intencao | undefined
  private _resultado: ResultadoDaInteracao | undefined
  private _resposta = ''
  private _roteamento: DecisaoDeRoteamento | undefined
  private _fatosUsados = 0

  private constructor(
    readonly id: string,
    readonly sessaoId: string,
    readonly enunciado: Enunciado,
    readonly iniciadaEm: Date,
    private readonly relogio: Relogio,
  ) {}

  static iniciar(
    id: string,
    sessaoId: string,
    enunciado: Enunciado,
    relogio: Relogio,
  ): Interacao {
    return new Interacao(id, sessaoId, enunciado, relogio.agora(), relogio)
  }

  get etapas(): readonly EtapaDaInteracao[] {
    return [...this._etapas]
  }

  get comandos(): readonly Comando[] {
    return [...this._comandos]
  }

  get intencao(): Intencao | undefined {
    return this._intencao
  }

  get resultado(): ResultadoDaInteracao | undefined {
    return this._resultado
  }

  get concluida(): boolean {
    return this._resultado !== undefined
  }

  iniciarEtapa(nome: NomeDeEtapa): void {
    this.exigirAberta()
    this._etapas.push(EtapaDaInteracao.aberta(nome, this.relogio.agora()))
  }

  encerrarEtapa(nome: NomeDeEtapa): void {
    this.exigirAberta()
    // De trás para a frente: a etapa aberta mais recente é a que fecha.
    for (let i = this._etapas.length - 1; i >= 0; i--) {
      const etapa = this._etapas[i]
      if (etapa !== undefined && etapa.nome === nome && etapa.aberto) {
        this._etapas[i] = etapa.encerrada(this.relogio.agora())
        return
      }
    }
    throw new EtapaNaoAberta(nome)
  }

  registrarIntencao(intencao: Intencao): void {
    this.exigirAberta()
    this._intencao = intencao
  }

  /**
   * D7: o destino e o motivo, que vão para a timeline.
   *
   * `fatosUsados` entra junto porque as duas informações só fazem sentido
   * lado a lado: "foi para a nuvem" é uma coisa, "foi para a nuvem levando
   * três fatos sobre você" é outra.
   */
  registrarRoteamento(decisao: DecisaoDeRoteamento, fatosUsados = 0): void {
    this.exigirAberta()
    this._roteamento = decisao
    this._fatosUsados = fatosUsados
  }

  get roteamento(): DecisaoDeRoteamento | undefined {
    return this._roteamento
  }

  get fatosUsados(): number {
    return this._fatosUsados
  }

  registrarComando(comando: Comando): void {
    this.exigirAberta()
    this._comandos.push(comando)
  }

  /**
   * O que o agente devolveu, em texto, antes de virar fala.
   *
   * Fecha a cadeia que a timeline mostra — sem isto, o histórico registra o
   * que foi ouvido e o que foi executado, mas não o que o usuário escutou de
   * volta, que é metade da depuração.
   */
  registrarResposta(texto: string): void {
    this.exigirAberta()
    this._resposta = texto
  }

  get resposta(): string {
    return this._resposta
  }

  /**
   * D17: a ação inversa do que foi executado, para o botão desfazer da
   * timeline. Desfaz na ordem contrária — o último comando é o primeiro a ser
   * revertido.
   */
  get comoDesfazer(): readonly Comando[] {
    const inversos: Comando[] = []
    for (let i = this._comandos.length - 1; i >= 0; i--) {
      const inverso = this._comandos[i]?.desfazer()
      if (inverso !== undefined) inversos.push(inverso)
    }
    return inversos
  }

  concluir(resultado: ResultadoDaInteracao): void {
    this.exigirAberta()
    // Etapa aberta na conclusão é etapa que ninguém fechou: fecha agora, senão
    // a duração dela fica `undefined` para sempre e some do relatório.
    const agora = this.relogio.agora()
    for (let i = 0; i < this._etapas.length; i++) {
      const etapa = this._etapas[i]
      if (etapa !== undefined && etapa.aberto) {
        this._etapas[i] = etapa.encerrada(agora)
      }
    }
    this._resultado = resultado
  }

  duracaoDaEtapa(nome: NomeDeEtapa): number | undefined {
    return this._etapas.find((etapa) => etapa.nome === nome)?.duracaoMs
  }

  private exigirAberta(): void {
    if (this.concluida) throw new InteracaoJaConcluida(this.id)
  }
}
