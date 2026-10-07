/** O que a central de alarme diz de si, agora. */
export interface EstadoDaCentral {
  /** Armada — inteira ou só uma partição. */
  readonly armada: boolean
  /** Os setores abertos agora (porta, janela, sensor vendo gente), de 1 em diante. */
  readonly setoresAbertos: readonly number[]
  /** Os setores anulados: fora da proteção até a central ser desarmada. */
  readonly setoresAnulados: readonly number[]
}

/**
 * Uma conversa aberta com a central. Vale só dentro do `conversar` que a
 * abriu: a central atende **um aparelho por vez**, e a conversa esquecida
 * aberta deixaria o app do dono de fora.
 */
export interface ConversaComACentral {
  ler(): Promise<EstadoDaCentral>
  /**
   * Manda armar. Volta quando a central **aceitou** o comando — o que ainda
   * não é estar armada: quem confirma é o `ler` seguinte.
   */
  armar(): Promise<void>
  /** Manda desarmar. Vale o mesmo do `armar`. */
  desarmar(): Promise<void>
  /**
   * Anula setores, para a central armar com eles abertos. **A lista é o
   * estado inteiro**: setor fora dela volta a valer. A anulação dura até o
   * próximo desarme, e só é aceita com a central desarmada.
   */
  anular(setores: readonly number[]): Promise<void>
}

/**
 * A central de alarme do lugar (2026-10-07, a Intelbras do MR Despachante).
 *
 * Port pequena de propósito: abrir, conversar, fechar. Não há estado guardado
 * nem consulta periódica — a central é lida quando alguém olha o painel e
 * depois de cada comando, e a conexão não fica de pé entre um e outro.
 */
export interface CentralDeAlarme {
  /** Abre a conversa, roda `conversa` e fecha — com erro ou sem. */
  conversar<T>(
    conversa: (central: ConversaComACentral) => Promise<T>,
  ): Promise<T>
}

export type MotivoDaCentralForaDeAlcance =
  /** Sem internet, ou o serviço da fabricante não respondeu. */
  | 'sem_resposta'
  /** O serviço respondeu, e a central não está ligada a ele. */
  | 'central_desconectada'
  /** Outro aparelho está falando com a central — o app aberto no celular. */
  | 'central_ocupada'

const FRASES: Record<MotivoDaCentralForaDeAlcance, string> = {
  sem_resposta:
    'A central de alarme não respondeu. Confira a internet desta máquina.',
  central_desconectada:
    'A central de alarme está fora do ar: ela não está conectada ao Cloud da Intelbras.',
  central_ocupada:
    'A central de alarme está ocupada com outro aparelho. Feche o app da Intelbras no celular e tente de novo.',
}

/**
 * Não deu para falar com a central. Falha de caminho, não regra de negócio:
 * por isso mora ao lado da port, e não em `domain/errors/`.
 */
export class CentralDeAlarmeForaDeAlcance extends Error {
  constructor(
    readonly motivo: MotivoDaCentralForaDeAlcance,
    causa?: unknown,
  ) {
    super(FRASES[motivo], { cause: causa })
    this.name = 'CentralDeAlarmeForaDeAlcance'
  }
}
