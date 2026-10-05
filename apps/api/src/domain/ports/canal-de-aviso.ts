import type {
  Assinaturas,
  Genero,
  OrigemDaAmostra,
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
 * - `invasao` — pisou na zona de invasão: a sirene.
 * - `veiculo` — carro ou moto, com a placa, a cor e o que a consulta trouxe.
 *
 * E os da conexão, que não são de passagem:
 *
 * - `fora_do_ar` — câmera caída há mais de um minuto; tocar reinicia.
 * - `de_volta` — a que tinha caído voltou.
 */
export interface AvisoDaCamera {
  readonly tipo:
    | 'deteccao'
    | 'chegada'
    | 'porta'
    | 'saida'
    | 'fora_do_ar'
    | 'de_volta'
    | 'invasao'
    | 'veiculo'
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
  /** A legenda do recorte quando não é gente: "Placa ampliada". */
  readonly legendaDoRecorte?: string
}

/** Push, WhatsApp — cada canal é um adapter, e um canal fora do ar não cala os outros. */
export interface CanalDeAviso {
  readonly nome: string
  enviar(aviso: AvisoDaCamera): Promise<void>
}

/**
 * Quem toca a campainha da casa quando alguém chega à porta: o Zelo (as
 * caixas do PC e todo navegador com o painel aberto) e a Alexa.
 *
 * Cada uma toca o próprio som de campainha e diz a frase com a própria voz.
 */
export interface Campainha {
  readonly nome: string
  tocar(frase: string): Promise<void>
  /** A zona de invasão: a sirene no lugar da campainha. */
  sirene?(frase: string): Promise<void>
  /**
   * Só a frase, sem som — o nome de quem tocou, quando ele chega depois da
   * campainha. Quem não tem (as caixas do PC, que já falam pela voz) fica de
   * fora.
   */
  anunciar?(frase: string): Promise<void>
}

/** A voz do Zelo, para uma frase que não foi resposta a ninguém. */
export interface AnunciadorDeVoz {
  dizer(texto: string): void
}

/** Uma amostra a guardar: rosto, roupa, ou os dois — e as fotos de cada um. */
export interface NovaAmostra {
  readonly rosto?: readonly number[] | undefined
  readonly qualidade?: number | undefined
  readonly aparencia?: readonly number[] | undefined
  readonly origem: OrigemDaAmostra
  /** O rosto alinhado, 112x112 — o que a tela Biometria mostra. */
  readonly miniatura?: Uint8Array | undefined
  /** A pessoa inteira, pequena — a foto da amostra de roupa. */
  readonly corpo?: Uint8Array | undefined
}

/**
 * A biometria: as pessoas que o dono nomeou, com as amostras de cada uma.
 *
 * **Ninguém entra aqui sem o dono.** Pessoa nova só nasce de um nome dado por
 * ele — na passagem ou no cadastro da tela Biometria. O Zelo só **reforça**
 * quem já está (`origem: 'aprendida'`, com a folga de `serveParaAprender`), e
 * o dono vê e apaga cada amostra na tela. Esquecer remove de verdade, fotos
 * inclusive, como a memória pessoal (apps/api/CLAUDE.md).
 */
export interface RepositorioDeRostos {
  listar(): PessoaConhecida[]
  lembrar(nome: string, amostra: NovaAmostra, em: number): void
  esquecer(nome: string): void
  /** Uma amostra só — a foto errada que entrou na biometria de alguém. */
  esquecerAmostra(id: string): void
  /** Masculino ou feminino, para as frases; `null` volta ao neutro. */
  definirGenero?(nome: string, genero: Genero | null): void
}

/** Uma amostra de uma passagem: os vetores e as fotos pequenas dela. */
export interface AmostraDaPassagem {
  readonly assinaturas: Assinaturas
  readonly miniatura?: Uint8Array
  readonly corpo?: Uint8Array
}

/** O que se sabe de cada passagem, para nomeá-la depois. */
export interface RegistroDePassagens {
  assinaturasDe(id: string): Assinaturas | undefined
  /**
   * O que nomear ensina: a foto e todo rosto e roupa revistos. Sem `pessoa`,
   * os da pessoa fotografada; com ela (a chave de uma das pessoas da
   * passagem), só os dela.
   */
  amostrasDe?(id: string, pessoa?: string): AmostraDaPassagem[]
  /** As fotos pequenas da passagem, que viram as da amostra se o dono nomear. */
  miniaturasDe(id: string): { miniatura?: Uint8Array; corpo?: Uint8Array }
  /** O nome dado pelo dono — à passagem, ou a uma das pessoas dela. */
  marcar(id: string, nome: string | null, pessoa?: string): void
}
