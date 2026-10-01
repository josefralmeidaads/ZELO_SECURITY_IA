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

/**
 * A frase da campainha, pelo nome da câmera — pedido do Jose em 2026-10-01:
 * "alguém entrou pela porta do quintal", "José entrou pela porta da entrada".
 * Quem passou pela grade *entrou*; quem ficou parado nela *está na porta*.
 */
export function fraseDaPorta(
  quem: string,
  camera: string,
  motivo: 'entrou' | 'parada',
): string {
  return motivo === 'entrou'
    ? `${quem} entrou pela porta ${daCamera(camera)}`
    : `${quem} está na porta ${daCamera(camera)}`
}

/** "Quintal" e "quintal", "Câmera Entrada" e "entrada" — sem acento e caixa. */
export function casaNome(dito: string, salvo: string): boolean {
  const limpar = (texto: string): string =>
    texto
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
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

/** O que o Jarvis diz depois de reiniciar as câmeras. */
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
    return 'Senhor, a ponte das câmeras não respondeu. Ela pode ter caído: reinicie o Jarvis no computador.'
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
