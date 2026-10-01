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
