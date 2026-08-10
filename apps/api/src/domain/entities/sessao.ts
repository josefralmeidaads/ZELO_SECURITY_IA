import { RespostaSemEnunciado } from '../errors/resposta-sem-enunciado.js'
import { SessaoExpirada } from '../errors/sessao-expirada.js'
import type { Relogio } from '../ports/relogio.js'
import type { Enunciado } from '../value-objects/enunciado.js'
import { Turno } from '../value-objects/turno.js'

/**
 * A janela de contexto é "limitada e explícita" (invariante 1) — logo, um
 * valor que se declara, não uma constante escondida na entidade.
 */
export interface PoliticaDeSessao {
  /** Máximo de turnos guardados. Conta falas, não pares. */
  readonly janela: number
  /** Silêncio após o qual a sessão morre. */
  readonly inatividadeMs: number
}

/**
 * Agregado raiz do contexto conversacional (apps/api/CLAUDE.md, §Agregados).
 *
 * Invariantes:
 *
 * 1. janela de contexto limitada e explícita — não cresce sem fim
 * 2. sessão expira por inatividade — contexto velho não influencia comando novo
 * 3. comandos destrutivos nunca herdam confirmação de turno anterior
 *
 * O ponto 3 não tem código aqui porque na fase 2 não existe `Comando`: o
 * agente só conversa. Ele é responsabilidade do `ResolvedorDeIntencao`, na
 * fase 4, e o que a `Sessao` faz por ele é não guardar nada que pareça
 * confirmação — ver o teste de D15.
 *
 * D15 (docs/decisoes.md): a `Sessao` **não** carrega consentimento. Autorizar
 * envio de dado pessoal é decisão pontual, por requisição, e guardá-la aqui
 * transformaria "sim" em "sim para sempre". Garantido por teste.
 */
export class Sessao {
  private readonly janela: Turno[] = []
  private ultimaAtividade: Date

  private constructor(
    readonly id: string,
    readonly iniciadaEm: Date,
    readonly politica: PoliticaDeSessao,
    private readonly relogio: Relogio,
  ) {
    this.ultimaAtividade = iniciadaEm
  }

  static iniciar(
    id: string,
    politica: PoliticaDeSessao,
    relogio: Relogio,
  ): Sessao {
    return new Sessao(id, relogio.agora(), politica, relogio)
  }

  /**
   * Turnos na ordem em que foram ditos, já dentro da janela.
   *
   * Cópia, não a lista viva: o adapter de LLM consome isto enquanto a resposta
   * ainda está sendo transmitida, e a sessão muda no meio do caminho.
   */
  get turnos(): readonly Turno[] {
    return [...this.janela]
  }

  get inativaDesde(): Date {
    return new Date(this.ultimaAtividade)
  }

  expirou(): boolean {
    const silencio =
      this.relogio.agora().getTime() - this.ultimaAtividade.getTime()
    return silencio > this.politica.inatividadeMs
  }

  /** Registra o que o usuário falou. É aqui que a expiração é cobrada. */
  ouvir(enunciado: Enunciado): void {
    if (this.expirou()) {
      throw new SessaoExpirada(this.id, this.inativaDesde)
    }
    this.registrar('usuario', enunciado.texto)
  }

  /**
   * Registra o que o agente respondeu.
   *
   * Não cobra expiração de propósito: uma resposta lenta do LLM pode cruzar a
   * janela de inatividade, e recusar o registro depois de a resposta já ter
   * sido dita deixaria a janela sem o par — o defeito que
   * `RespostaSemEnunciado` existe para impedir.
   */
  responder(texto: string): void {
    const ultimo = this.janela.at(-1)
    if (ultimo === undefined || ultimo.papel !== 'usuario') {
      throw new RespostaSemEnunciado(this.id)
    }
    this.registrar('agente', texto)
  }

  private registrar(papel: 'usuario' | 'agente', texto: string): void {
    const agora = this.relogio.agora()
    this.janela.push(Turno.de(papel, texto, agora))
    this.ultimaAtividade = agora
    this.podar()
  }

  /**
   * Invariante 1. Descarta os turnos mais antigos e, se a janela passar a
   * começar por uma resposta, descarta ela também: resposta sem a pergunta que
   * a originou é contexto que induz o modelo ao erro, não contexto que ajuda.
   */
  private podar(): void {
    while (this.janela.length > this.politica.janela) this.janela.shift()
    while (this.janela[0]?.papel === 'agente') this.janela.shift()
  }
}
