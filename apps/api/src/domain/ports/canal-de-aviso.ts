import type { PessoaConhecida } from '../services/reconhecer-rosto.js'

/**
 * Um aviso da câmera a caminho do celular: alguém chegou, ou foi embora.
 *
 * As fotos viajam em bytes e com o id da passagem: o WhatsApp manda as imagens
 * inteiras, e o push — que não carrega imagem no iPhone e tem 4KB de teto —
 * manda o id para o painel abrir quando o aviso for tocado.
 */
export interface AvisoDaCamera {
  readonly tipo: 'chegada' | 'saida'
  readonly titulo: string
  readonly texto: string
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

/** A voz do Jarvis, para uma frase que não foi resposta a ninguém. */
export interface AnunciadorDeVoz {
  dizer(texto: string): void
}

/**
 * As pessoas que o dono nomeou, com as assinaturas de rosto de cada uma.
 *
 * Biometria só entra aqui por ato do dono — responder um nome. Esquecer
 * remove de verdade, como a memória pessoal (apps/api/CLAUDE.md).
 */
export interface RepositorioDeRostos {
  listar(): PessoaConhecida[]
  lembrar(nome: string, assinatura: readonly number[]): void
  esquecer(nome: string): void
}

/** O que se sabe de cada passagem, para nomeá-la depois. */
export interface RegistroDePassagens {
  assinaturaDe(id: string): readonly number[] | undefined
  marcar(id: string, nome: string | null): void
}
