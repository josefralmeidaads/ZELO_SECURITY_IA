/**
 * O nome com que a câmera nasce: o que ela mesma escreve na imagem
 * ("Garagem", "Canal1" → "Canal 1"), sem repetir o de uma já salva — os dois
 * vídeos da mesma câmera viram "Garagem" e "Garagem 2". Sem nome na imagem,
 * "Câmera N".
 */
export function nomeSugerido(
  titulo: string | undefined,
  salvas: readonly string[],
): string {
  const base =
    titulo === undefined || titulo.trim() === ''
      ? `Câmera ${String(salvas.length + 1)}`
      : titulo.trim().replace(/^(canal|camera|câmera|cam)\s*(\d+)$/i, '$1 $2')
  const usados = new Set(salvas.map((nome) => nome.toLowerCase()))
  if (!usados.has(base.toLowerCase())) return base
  for (let numero = 2; ; numero += 1) {
    const tentativa = `${base} ${String(numero)}`
    if (!usados.has(tentativa.toLowerCase())) return tentativa
  }
}
