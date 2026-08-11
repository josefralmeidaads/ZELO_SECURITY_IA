/**
 * Normalização para comparar fala com nome de dispositivo.
 *
 * O STT devolve "acenda a luz da sala", mas também devolve "Acenda a Luz da
 * Sala." e, com áudio ruim, "acenda a luz da sala," — comparar cru erra por
 * acento, caixa e pontuação. Isso é regra de domínio, não formatação: é o que
 * decide se o comando encontra o alvo.
 */

/** Sem acento, sem caixa, sem pontuação — só palavras separadas por espaço. */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function palavras(texto: string): string[] {
  const limpo = normalizar(texto)
  return limpo === '' ? [] : limpo.split(' ')
}

/**
 * Procura a expressão como sequência de palavras inteiras.
 *
 * Não é `includes`: "sala" está dentro de "salada", e "luz" dentro de
 * "luzidia". Casar pedaço de palavra acenderia a lâmpada errada.
 */
/**
 * O que vem depois da expressão, **no texto original**.
 *
 * Devolve o trecho cru — com acento, caixa e pontuação — porque quem chama
 * quer guardar ou repetir o que o usuário disse, e devolver a forma
 * normalizada gravaria "eu odeio cafe" para quem falou "eu odeio café".
 *
 * A comparação continua normalizada: casar token a token é o que faz "Lembre
 * que..." encontrar o gatilho "lembre que".
 */
export function depoisDaExpressao(
  texto: string,
  expressao: string,
): string | undefined {
  const alvo = palavras(expressao)
  if (alvo.length === 0) return undefined

  const crus = texto.split(/\s+/).filter((token) => token !== '')
  const normalizados = crus.map((token) => normalizar(token))

  for (let inicio = 0; inicio + alvo.length <= crus.length; inicio++) {
    const casa = alvo.every(
      (palavra, deslocamento) =>
        normalizados[inicio + deslocamento] === palavra,
    )
    if (!casa) continue

    const resto = crus.slice(inicio + alvo.length).join(' ')
    // Pontuação encostada no gatilho ("lembre que: eu...") não é conteúdo.
    return resto.replace(/^[\s,;:.!?-]+/, '').trim()
  }

  return undefined
}

export function contemExpressao(texto: string, expressao: string): boolean {
  const alvo = palavras(expressao)
  if (alvo.length === 0) return false

  const fonte = palavras(texto)
  for (let inicio = 0; inicio + alvo.length <= fonte.length; inicio++) {
    if (
      alvo.every(
        (palavra, deslocamento) => fonte[inicio + deslocamento] === palavra,
      )
    ) {
      return true
    }
  }
  return false
}
