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

/**
 * Distância de edição, com teto.
 *
 * Para no momento em que passa do limite em vez de calcular a matriz inteira:
 * as comparações aqui são de duas ou três palavras curtas, e o que importa é a
 * resposta binária "parecido o bastante?".
 */
function distancia(a: string, b: string, teto: number): number {
  if (Math.abs(a.length - b.length) > teto) return teto + 1

  let anterior = Array.from({ length: b.length + 1 }, (_, i) => i)

  for (let i = 1; i <= a.length; i++) {
    const atual = [i]
    let menor = i
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1
      const valor = Math.min(
        (atual[j - 1] ?? 0) + 1,
        (anterior[j] ?? 0) + 1,
        (anterior[j - 1] ?? 0) + custo,
      )
      atual.push(valor)
      if (valor < menor) menor = valor
    }
    if (menor > teto) return teto + 1
    anterior = atual
  }

  return anterior[b.length] ?? teto + 1
}

/** Palavras longas toleram um erro; curtas, nenhum. */
function pareceA(dita: string, esperada: string): boolean {
  if (dita === esperada) return true
  // Abaixo de quatro letras, um erro já é outra palavra: "sal" e "sol", "de" e
  // "do". Tolerar aí trocaria precisão por ruído.
  if (esperada.length < 4) return false
  return distancia(dita, esperada, 1) <= 1
}

/**
 * Como `contemExpressao`, mas aguenta o que o reconhecimento de fala erra.
 *
 * Nasceu de três tentativas seguidas de abrir o bloco de notas que falharam por
 * uma letra: o Whisper transcreveu "bloco de nota", "bloco de nodas" e "bloco
 * de..." — e as três caíram em conversa, onde o modelo respondeu que tinha
 * aberto. Exigir a grafia exata de uma palavra falada é exigir do STT uma
 * precisão que ele não tem.
 *
 * A tolerância é de **uma letra por palavra longa**, e a sequência ainda
 * precisa aparecer inteira e na ordem. Não é busca difusa: "bloco de notas" não
 * casa com "blusa de linho".
 */
export function contemExpressaoParecida(
  texto: string,
  expressao: string,
): boolean {
  const alvo = palavras(expressao)
  if (alvo.length === 0) return false

  const fonte = palavras(texto)
  for (let inicio = 0; inicio + alvo.length <= fonte.length; inicio++) {
    if (
      alvo.every((palavra, deslocamento) =>
        pareceA(fonte[inicio + deslocamento] ?? '', palavra),
      )
    ) {
      return true
    }
  }
  return false
}

/**
 * O nome **aparece na fala**, ainda que o reconhecimento o tenha estragado?
 *
 * Mais frouxo que `contemExpressaoParecida` de propósito, e por um uso
 * diferente: lá se procura o nome inteiro numa frase qualquer, e uma letra de
 * tolerância é o certo. Aqui já se sabe qual nome se procura — o que falta é
 * confirmar que o usuário chegou a dizer alguma coisa parecida com ele.
 *
 * "insominar" e "insomnia" são a mesma palavra falada, e estão a três edições
 * de distância: o Whisper trocou a ordem de duas letras e colou um "r". Exigir
 * a distância curta aí é exigir do STT uma precisão que ele não tem. Quatro
 * letras iniciais em comum bastam, e **uma palavra que ecoe já serve** — quem
 * diz "fecha o docker" não diz "Docker Desktop".
 *
 * O que isto recusa é o outro extremo: "ir soar-me" não ecoa "bloco de notas"
 * por prefixo nenhum, e é justamente o caso que precisa ser recusado.
 */
export function ecoaNaFala(fala: string, expressao: string): boolean {
  const ditas = palavras(fala)
  // Abaixo de quatro letras não há prefixo que signifique alguma coisa: aí
  // vale a comparação estrita, que é a de sempre.
  const alvos = palavras(expressao).filter((palavra) => palavra.length >= 4)
  if (alvos.length === 0) return contemExpressaoParecida(fala, expressao)

  return alvos.some((esperada) =>
    ditas.some(
      (dita) =>
        pareceA(dita, esperada) ||
        (dita.length >= 4 && dita.slice(0, 4) === esperada.slice(0, 4)),
    ),
  )
}
