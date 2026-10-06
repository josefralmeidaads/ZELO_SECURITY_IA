/** Um jeito de abrir o vídeo de uma câmera, medido por alguns segundos. */
export interface MedidaDeConexao {
  readonly transporte: 'udp' | 'tcp'
  readonly abriu: boolean
  readonly abreEmMs?: number | undefined
  readonly quadrosPorSegundo?: number | undefined
  readonly kbps?: number | undefined
  readonly perdas?: number | undefined
  readonly maiorBuracoMs?: number | undefined
}

/** Quanto um mede a mais que o outro para a diferença contar, e não ser ruído. */
const FOLGA_DE_QUADROS = 0.1
const FOLGA_DE_BURACO_MS = 150

/**
 * A melhor conexão de uma câmera, entre as medidas (pedido do Jose em
 * 2026-10-06: "a conexão em que ping, latência e fps sejam os melhores").
 *
 * Nesta ordem, porque é a ordem em que o defeito aparece na tela:
 *
 * 1. **Sem perda de pacote.** Pacote perdido é imagem pixelada — o DVR
 *    Intelbras por UDP, atrás de outro roteador, deu 54 erros de decode em
 *    15 s contra nenhum por TCP.
 * 2. **Mais quadros por segundo**, se a diferença passa de 10%.
 * 3. **Menos tranco**: o menor intervalo máximo entre dois quadros.
 * 4. Empate: **TCP**, que nunca pixela — o custo dele é atraso, não imagem.
 *
 * Devolve `undefined` quando nenhuma abriu.
 */
export function escolherConexao<T extends MedidaDeConexao>(
  medidas: readonly T[],
): T | undefined {
  const abertas = medidas.filter(
    (medida) => medida.abriu && (medida.quadrosPorSegundo ?? 0) > 0,
  )
  return abertas.toSorted((a, b) => {
    const perdas = (a.perdas ?? 0) - (b.perdas ?? 0)
    if (perdas !== 0) return perdas
    const quadrosA = a.quadrosPorSegundo ?? 0
    const quadrosB = b.quadrosPorSegundo ?? 0
    if (
      Math.abs(quadrosA - quadrosB) >
      Math.max(quadrosA, quadrosB) * FOLGA_DE_QUADROS
    ) {
      return quadrosB - quadrosA
    }
    const buraco = (a.maiorBuracoMs ?? 0) - (b.maiorBuracoMs ?? 0)
    if (Math.abs(buraco) > FOLGA_DE_BURACO_MS) return buraco
    return Number(b.transporte === 'tcp') - Number(a.transporte === 'tcp')
  })[0]
}
