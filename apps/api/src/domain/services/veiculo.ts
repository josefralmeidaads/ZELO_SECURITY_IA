import { numeroPorExtenso } from './conta-por-extenso.js'
import { daCamera } from './lugar-da-camera.js'

/**
 * Veículo na câmera (2026-10-02): o tipo vem do YOLO, a placa do OCR da
 * ponte, a cor da imagem — e o resto, da consulta da placa.
 *
 * **Um veículo só se reconhece pela placa.** Cor, marca e modelo descrevem,
 * nunca identificam: dois carros brancos não são o mesmo carro (pedido do
 * Jose). Sem placa lida com certeza, o veículo não tem nome, mesmo que se
 * pareça com um conhecido.
 */
export type TipoDeVeiculo = 'carro' | 'moto' | 'veiculo'

/** O que a consulta da placa devolve — os campos que a fonte tiver. */
export interface DadosDaPlaca {
  readonly marca?: string
  readonly modelo?: string
  readonly ano?: string
  readonly anoModelo?: string
  readonly cor?: string
  readonly cilindrada?: string
  readonly potencia?: string
  readonly combustivel?: string
  readonly municipio?: string
  readonly uf?: string
  /** As versões da tabela FIPE que batem com marca, modelo e ano. */
  readonly fipe?: readonly {
    readonly codigo: string
    readonly modelo: string
    readonly valor: string
  }[]
  /** De onde veio — o nome do site, para o dono saber em quem confiar. */
  readonly fonte: string
  /**
   * Roubo, furto, restrição. Só uma fonte que **diga** preenche: a gratuita
   * não diz, e ausente é "não consultada" — nunca "regular" (2026-10-02).
   */
  readonly situacao?: 'regular' | 'irregular'
}

/** Placas do Brasil: a antiga (ABC1234) e a do Mercosul (ABC1D23). */
const PLACA = /^[A-Z]{3}\d[A-Z\d]\d{2}$/

export function placaValida(texto: string): string | undefined {
  const placa = texto.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return PLACA.test(placa) ? placa : undefined
}

/** O nome de cada letra, como se soletra placa no Brasil. */
const LETRAS: Record<string, string> = {
  A: 'á',
  B: 'bê',
  C: 'cê',
  D: 'dê',
  E: 'é',
  F: 'éfe',
  G: 'gê',
  H: 'agá',
  I: 'i',
  J: 'jota',
  K: 'cá',
  L: 'éle',
  M: 'ême',
  N: 'êne',
  O: 'ó',
  P: 'pê',
  Q: 'quê',
  R: 'érre',
  S: 'ésse',
  T: 'tê',
  U: 'u',
  V: 'vê',
  W: 'dáblio',
  X: 'xis',
  Y: 'ípsilon',
  Z: 'zê',
}

/**
 * A placa como se fala: letra por letra, número por número, por extenso —
 * "agá, é, ó, dois, cê, oito, quatro". Junta, a voz leria "HEO" como
 * palavra; em algarismo, o Piper sai robótico (`duracao-por-extenso.ts`).
 */
export function placaFalada(placa: string): string {
  // A placa já passou por `placaValida`: só A–Z e 0–9, um código por letra.
  return placa
    .split('')
    .map((caractere) =>
      /\d/.test(caractere)
        ? numeroPorExtenso(Number(caractere))
        : (LETRAS[caractere] ?? caractere),
    )
    .join(', ')
}

/** Números por extenso e as unidades por inteiro: "1400 cc" → "mil e quatrocentas cilindradas". */
function paraFalar(texto: string): string {
  return texto
    .replace(
      /(\d+)\.(\d)/g,
      (_, inteiro: string, decimal: string) =>
        `${numeroPorExtenso(Number(inteiro))} ponto ${numeroPorExtenso(Number(decimal))}`,
    )
    .replace(
      /(\d+)\s*cc\b/gi,
      (_, numero: string) => `${numeroPorExtenso(Number(numero))} cilindradas`,
    )
    .replace(
      /(\d+)\s*cv\b/gi,
      (_, numero: string) => `${numeroPorExtenso(Number(numero))} cavalos`,
    )
    .replace(/\d+/g, (numero) => numeroPorExtenso(Number(numero)))
}

const ARTIGO: Record<TipoDeVeiculo, { um: string; o: string; nome: string }> = {
  carro: { um: 'um', o: 'o', nome: 'carro' },
  moto: { um: 'uma', o: 'a', nome: 'moto' },
  veiculo: { um: 'um', o: 'o', nome: 'veículo' },
}

function identificadoDo(tipo: TipoDeVeiculo): string {
  return tipo === 'moto' ? 'identificada' : 'identificado'
}

/** "Carro", "Moto", "Veículo" — o rótulo do overlay e dos títulos. */
export function rotuloDoTipo(tipo: TipoDeVeiculo): string {
  const nome = ARTIGO[tipo].nome
  return nome.charAt(0).toUpperCase() + nome.slice(1)
}

/** "Fiat Palio Elx Flex" — o nome do veículo no overlay, sem o ano. */
export function marcaEModelo(dados: DadosDaPlaca): string | undefined {
  const partes = [capitalizar(dados.marca), capitalizar(dados.modelo)].filter(
    (parte): parte is string => parte !== undefined && parte !== '',
  )
  return partes.length === 0 ? undefined : partes.join(' ')
}

/** "Fiat Palio ELX Flex 2008/2008" — marca, modelo e ano, o que houver. */
export function modeloDoVeiculo(dados: DadosDaPlaca): string | undefined {
  const marca = capitalizar(dados.marca)
  const modelo = capitalizar(dados.modelo)
  const anos =
    dados.ano !== undefined &&
    dados.anoModelo !== undefined &&
    dados.ano !== dados.anoModelo
      ? `${dados.ano}/${dados.anoModelo}`
      : (dados.anoModelo ?? dados.ano)
  const partes = [marca, modelo, anos].filter(
    (parte): parte is string => parte !== undefined && parte !== '',
  )
  return partes.length === 0 ? undefined : partes.join(' ')
}

/**
 * As características, para a voz e as mensagens: "Fiat Palio ELX Flex,
 * ano 2008, modelo 2008, 1400 cc, 80 cv, gasolina, de Muriaé, MG".
 */
export function caracteristicas(dados: DadosDaPlaca): string | undefined {
  const marcaEModelo = [capitalizar(dados.marca), capitalizar(dados.modelo)]
    .filter((parte) => parte !== undefined && parte !== '')
    .join(' ')
  const partes = [
    marcaEModelo === '' ? undefined : marcaEModelo,
    dados.ano === undefined ? undefined : `ano ${dados.ano}`,
    dados.anoModelo === undefined ? undefined : `modelo ${dados.anoModelo}`,
    motor(dados.cilindrada),
    dados.potencia,
    dados.combustivel?.toLowerCase().replace(/\s*\/\s*/g, ' e '),
    dados.municipio === undefined
      ? undefined
      : `de ${capitalizar(dados.municipio) ?? dados.municipio}${dados.uf === undefined ? '' : `, ${dados.uf}`}`,
  ].filter((parte): parte is string => parte !== undefined && parte !== '')
  return partes.length === 0 ? undefined : partes.join(', ')
}

/** "1400 cc" → "motor 1.4": é como se diz motor de carro. */
function motor(cilindrada: string | undefined): string | undefined {
  const cc = Number(/\d+/.exec(cilindrada ?? '')?.[0])
  if (!Number.isFinite(cc) || cc <= 0) return cilindrada
  return `motor ${(cc / 1000).toFixed(1)}`
}

/** A cor do documento, quando a consulta trouxe; senão, a da imagem. */
export function corDoVeiculo(
  daImagem: string | undefined,
  dados: DadosDaPlaca | undefined,
): string | undefined {
  return dados?.cor?.trim().toLowerCase() || daImagem
}

export interface QuemPassou {
  readonly tipo: TipoDeVeiculo
  readonly camera: string
  /** Só com certeza: a placa provável não vira nome nem consulta. */
  readonly placa?: string
  readonly cor?: string
  readonly dados?: DadosDaPlaca
  /** O nome que o dono deu a esta placa. */
  readonly nome?: string
  /** Quantas vezes esta placa já passou antes — sem contar agora. */
  readonly vezesAntes?: number
}

/**
 * A frase da chegada, ditada pelo Jose em 2026-10-02.
 *
 * - Com nome: "Senhor, veículo Palio do José, placa H, E, O…, cor cinza,
 *   identificado na câmera do quintal."
 * - Já visto, sem nome: "Senhor, o carro de placa … identificado
 *   anteriormente passou de novo na câmera do quintal, cor cinza."
 * - Novo: "Senhor, um carro foi identificado passando na câmera do quintal,
 *   placa …, cor cinza."
 * - Sem placa legível: diz que não deu para ler — nunca chuta a placa.
 * - `lePlaca: false` (perfil `essencial`, 2026-10-07): ninguém tentou ler, e
 *   a frase não fala de placa — "um carro foi identificado passando na
 *   câmera do quintal, cor cinza."
 *
 * Com a consulta da placa, segue o modelo e as características.
 */
export function fraseDoVeiculo(quem: QuemPassou, lePlaca = true): string {
  const { um, o, nome } = ARTIGO[quem.tipo]
  const camera = daCamera(quem.camera)
  if (!lePlaca) {
    const cor = quem.cor === undefined ? '' : `, cor ${quem.cor}`
    return `Senhor, ${um} ${nome} foi ${identificadoDo(quem.tipo)} passando na câmera ${camera}${cor}.`
  }
  const placa =
    quem.placa === undefined
      ? 'placa não legível'
      : `placa ${placaFalada(quem.placa)}`
  const cor = quem.cor === undefined ? '' : `, cor ${quem.cor}`
  const detalhes =
    quem.dados === undefined ? undefined : caracteristicas(quem.dados)
  const fim =
    detalhes === undefined
      ? ''
      : ` É ${artigoDoModelo(quem.tipo)} ${paraFalar(detalhes)}.`

  if (quem.nome !== undefined && quem.placa !== undefined) {
    return `Senhor, veículo ${quem.nome}, ${placa}${cor}, ${identificadoDo(quem.tipo)} na câmera ${camera}.${fim}`
  }
  if ((quem.vezesAntes ?? 0) > 0 && quem.placa !== undefined) {
    return `Senhor, ${o} ${nome} de ${placa}, ${identificadoDo(quem.tipo)} anteriormente, passou de novo na câmera ${camera}${cor}.${fim}`
  }
  return `Senhor, ${um} ${nome} foi ${identificadoDo(quem.tipo)} passando na câmera ${camera}, ${placa}${cor}.${fim}`
}

/** A placa lida depois da foto: o veículo já tinha sido anunciado sem ela. */
export function fraseDaPlacaDepois(quem: QuemPassou): string {
  const { o, nome } = ARTIGO[quem.tipo]
  const camera = daCamera(quem.camera)
  const placa = placaFalada(quem.placa ?? '')
  const detalhes =
    quem.dados === undefined ? undefined : caracteristicas(quem.dados)
  const fim =
    detalhes === undefined
      ? ''
      : ` É ${artigoDoModelo(quem.tipo)} ${paraFalar(detalhes)}.`
  if (quem.nome !== undefined) {
    return `Senhor, ${o} ${nome} na câmera ${camera} é ${quem.nome}, placa ${placa}.${fim}`
  }
  return `Senhor, a placa d${o} ${nome} na câmera ${camera} é ${placa}.${fim}`
}

/** A consulta chegou depois do anúncio: só as características. */
export function fraseDaConsulta(quem: QuemPassou): string | undefined {
  const detalhes =
    quem.dados === undefined ? undefined : caracteristicas(quem.dados)
  if (detalhes === undefined || quem.placa === undefined) return undefined
  return `Senhor, a consulta da placa ${placaFalada(quem.placa)}: ${paraFalar(detalhes)}.`
}

/** "Senhor, veículo Palio do José, placa …, permaneceu por 5 minutos na câmera do quintal." */
export function fraseDaSaida(
  quem: Pick<QuemPassou, 'tipo' | 'camera' | 'placa' | 'nome'>,
  duracao: string,
): string {
  const { o, nome } = ARTIGO[quem.tipo]
  const camera = daCamera(quem.camera)
  if (quem.nome !== undefined && quem.placa !== undefined) {
    return `Senhor, veículo ${quem.nome}, placa ${placaFalada(quem.placa)}, permaneceu por ${duracao} na câmera ${camera}.`
  }
  if (quem.placa !== undefined) {
    return `Senhor, ${o} ${nome} de placa ${placaFalada(quem.placa)} permaneceu por ${duracao} na câmera ${camera}.`
  }
  return `Senhor, ${o} ${nome} ${identificadoDo(quem.tipo)} anteriormente permaneceu por ${duracao} na câmera ${camera}.`
}

/** Uma linha para mensagens escritas: "Carro Fiat Palio ELX Flex 2008, cinza, placa HEO2C84". */
export function descricaoEscrita(quem: QuemPassou, lePlaca = true): string {
  const modelo =
    quem.dados === undefined ? undefined : modeloDoVeiculo(quem.dados)
  return [
    `${rotuloDoTipo(quem.tipo)}${modelo === undefined ? '' : ` ${modelo}`}`,
    quem.cor,
    !lePlaca
      ? undefined
      : quem.placa === undefined
        ? 'placa não legível'
        : `placa ${quem.placa}`,
  ]
    .filter((parte): parte is string => parte !== undefined)
    .join(', ')
}

/** "É um Fiat Palio…", "É uma Honda CG…". */
function artigoDoModelo(tipo: TipoDeVeiculo): string {
  return tipo === 'moto' ? 'uma' : 'um'
}

function capitalizar(texto: string | undefined): string | undefined {
  if (texto === undefined) return undefined
  return texto
    .trim()
    .toLowerCase()
    .replace(/(^|\s)(\p{L})/gu, (_, espaco: string, letra: string) => {
      return `${espaco}${letra.toUpperCase()}`
    })
}
