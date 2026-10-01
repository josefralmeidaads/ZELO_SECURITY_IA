import type {
  Assinaturas,
  PessoaConhecida,
} from '../services/reconhecer-rosto.js'

/**
 * Um aviso da câmera a caminho do celular.
 *
 * Os momentos de uma passagem:
 *
 * - `deteccao` — na hora em que alguém aparece, sem foto: é o push imediato.
 * - `chegada` — quando a pessoa entrou inteira no quadro e a foto saiu, já
 *   com o nome se ela for conhecida.
 * - `porta` — chegou à grade da varanda vindo da rua: a campainha.
 * - `saida` — quando foi embora, com quanto tempo ficou.
 */
export interface AvisoDaCamera {
  readonly tipo: 'deteccao' | 'chegada' | 'porta' | 'saida'
  readonly titulo: string
  readonly texto: string
  /** A passagem, para o push abrir a foto quando for tocado. */
  readonly passagemId?: string
  readonly fotos?: FotosDaPassagem
}

export interface FotosDaPassagem {
  readonly passagemId: string
  /** O quadro inteiro, com as pessoas marcadas. */
  readonly original: Uint8Array
  /** O rosto de perto — ou a pessoa inteira ampliada, sem rosto de frente. */
  readonly rosto?: Uint8Array
  /** O recorte é um rosto de frente — ou, sem isso, a pessoa inteira ampliada. */
  readonly rostoVisivel?: boolean
}

/** Push, WhatsApp — cada canal é um adapter, e um canal fora do ar não cala os outros. */
export interface CanalDeAviso {
  readonly nome: string
  enviar(aviso: AvisoDaCamera): Promise<void>
}

/**
 * Quem toca a campainha da casa quando alguém chega à porta: o Jarvis (as
 * caixas do PC e todo navegador com o painel aberto) e a Alexa.
 *
 * Cada uma toca o próprio som de campainha e diz a frase com a própria voz.
 */
export interface Campainha {
  readonly nome: string
  tocar(frase: string): Promise<void>
}

/** A voz do Jarvis, para uma frase que não foi resposta a ninguém. */
export interface AnunciadorDeVoz {
  dizer(texto: string): void
}

/**
 * As pessoas que o dono nomeou, com as assinaturas de cada uma.
 *
 * Biometria só entra aqui por ato do dono — responder um nome. Esquecer
 * remove de verdade, como a memória pessoal (apps/api/CLAUDE.md).
 */
export interface RepositorioDeRostos {
  listar(): PessoaConhecida[]
  lembrar(nome: string, assinaturas: Assinaturas, em: number): void
  esquecer(nome: string): void
}

/** O que se sabe de cada passagem, para nomeá-la depois. */
export interface RegistroDePassagens {
  assinaturasDe(id: string): Assinaturas | undefined
  marcar(id: string, nome: string | null): void
}
