import type { Genero } from './reconhecer-rosto.js'

/**
 * "da entrada", "do quintal" — o artigo pelo nome da câmera.
 *
 * Os avisos diziam "câmera da entrada" fixo; com o Quintal (2026-10-01), o
 * texto sai do nome. Feminino pelas terminações do português; o resto,
 * masculino.
 */
export function daCamera(nome: string): string {
  const minusculo = nome.trim().toLowerCase()
  const feminino = /(a|gem|ção|dade|ura|ie)$/.test(minusculo)
  return `${feminino ? 'da' : 'do'} ${minusculo}`
}

/** "no quintal", "na entrada" — onde a coisa acontece. */
export function naCamera(nome: string): string {
  return daCamera(nome).replace(/^d/, 'n')
}

/** "o quintal", "a entrada" — o que é invadido. */
export function aCamera(nome: string): string {
  return daCamera(nome).replace(/^d/, '')
}

/**
 * "na entrada do quintal" — e só "na entrada" na câmera que já se chama
 * Entrada, para não sair "na entrada da entrada".
 */
export function naEntrada(camera: string): string {
  return limpar(camera) === 'entrada'
    ? 'na entrada'
    : `na entrada ${daCamera(camera)}`
}

/**
 * "identificado" ou "identificada". Sem gênero dito pelo dono, a frase
 * concorda com "pessoa" — nunca se adivinha pelo nome.
 */
export function identificad(genero: Genero | undefined): string {
  return genero === 'masculino' ? 'identificado' : 'identificada'
}

function pela(pelaRoupa: boolean): string {
  return pelaRoupa ? ', pela roupa' : ''
}

/** A primeira frase de quem aparece sem nome — Zelo e Alexa (2026-10-02). */
export function fraseDePessoaNaCamera(camera: string): string {
  return `Senhor, pessoa identificada na câmera ${daCamera(camera)}.`
}

/** Reconhecida já na primeira vez que o Zelo fala dela. */
export function fraseDeIdentificado(
  nome: string,
  camera: string,
  { genero, pelaRoupa = false }: { genero?: Genero; pelaRoupa?: boolean } = {},
): string {
  return `Senhor, pessoa ${nome} ${identificad(genero)} na câmera ${daCamera(camera)}${pela(pelaRoupa)}.`
}

/**
 * O nome que chega depois do "pessoa identificada" — pedido do Jose em
 * 2026-10-02: "senhor, pessoa José francisco, que ainda está na câmera do
 * quintal, foi identificada", com o masculino ou o feminino.
 */
export function fraseDeIdentificadoDepois(
  nome: string,
  camera: string,
  { genero, pelaRoupa = false }: { genero?: Genero; pelaRoupa?: boolean } = {},
): string {
  return genero === undefined
    ? `Senhor, a pessoa que ainda está na câmera ${daCamera(camera)} foi identificada como ${nome}${pela(pelaRoupa)}.`
    : `Senhor, ${nome}, que ainda está na câmera ${daCamera(camera)}, foi ${identificad(genero)}${pela(pelaRoupa)}.`
}

/**
 * A frase da sirene — pedido do Jose em 2026-10-02: "pessoa identificada ou
 * o nome da pessoa está invadindo o quintal".
 */
export function fraseDaInvasao(
  nome: string | undefined,
  camera: string,
  pelaRoupa = false,
): string {
  return `Senhor, ${nome ?? 'pessoa identificada'} está invadindo ${aCamera(camera)}${pela(pelaRoupa)}.`
}

/**
 * O nome que chegou depois da campainha: ela tocou com "pessoa identificada",
 * e segundos depois o rosto (ou a roupa) disse quem era.
 */
export function fraseDoNomeDepois(
  nome: string,
  camera: string,
  pelaRoupa = false,
): string {
  return `Senhor, era ${nome} ${naEntrada(camera)}${pela(pelaRoupa)}.`
}

/**
 * A frase da campainha — pedido do Jose em 2026-10-02: "José francisco está
 * na entrada do quintal", ou "pessoa identificada" sem nome.
 */
export function fraseDaPorta(quem: string, camera: string): string {
  return `${quem} está ${naEntrada(camera)}`
}

/** Sem acento, sem caixa e sem pontuação: "Câmera Entrada" → "camera entrada". */
function limpar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** "Quintal" e "quintal", "Câmera Entrada" e "entrada" — sem acento e caixa. */
export function casaNome(dito: string, salvo: string): boolean {
  const a = limpar(dito)
  const b = limpar(salvo)
  return a !== '' && b !== '' && (a === b || a.includes(b) || b.includes(a))
}

/** Como uma câmera ficou depois do reparo: a fase que a ponte relatou. */
export interface SituacaoDaCamera {
  readonly nome: string
  /** `ao_vivo`, `conectando`, `erro`, ou `sem_resposta` (a ponte calada). */
  readonly fase: string
  readonly mensagem?: string
}

/** O que o Zelo diz depois de reiniciar as câmeras. */
export function resumoDoReparo(situacoes: readonly SituacaoDaCamera[]): string {
  if (situacoes.length === 0) {
    return 'Senhor, não há câmera salva para reiniciar. Cadastre uma no Config. Câmera.'
  }
  const vivas = situacoes.filter((camera) => camera.fase === 'ao_vivo')
  if (vivas.length === situacoes.length) {
    return situacoes.length === 1
      ? `Pronto, senhor. A câmera ${situacoes[0]?.nome ?? ''} está ao vivo de novo.`
      : `Pronto, senhor. As câmeras ${juntar(vivas.map((c) => c.nome))} estão ao vivo de novo.`
  }
  if (situacoes.every((camera) => camera.fase === 'sem_resposta')) {
    return 'Senhor, a ponte das câmeras não respondeu. Ela pode ter caído: reinicie o Zelo no computador.'
  }
  const partes = situacoes.map((camera) =>
    camera.fase === 'ao_vivo'
      ? `${camera.nome} ao vivo`
      : camera.fase === 'conectando'
        ? `${camera.nome} ainda conectando`
        : `${camera.nome} não abriu${camera.mensagem === undefined ? '' : `: ${camera.mensagem}`}`,
  )
  return `Senhor, reiniciei as câmeras. ${juntar(partes)}.`
}

function juntar(itens: readonly string[]): string {
  if (itens.length <= 1) return itens.join('')
  return `${itens.slice(0, -1).join(', ')} e ${itens.at(-1) ?? ''}`
}
