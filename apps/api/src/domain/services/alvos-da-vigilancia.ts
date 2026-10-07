/** A vigilância contínua como o dono a deixou: ligada, e de quais câmeras. */
export interface EscolhaDaVigilancia {
  readonly ligada: boolean
  /** Por id. `null` = todas. */
  readonly cameras: readonly string[] | null
}

/** O que a câmera detecta, como está no cadastro. Ausente = detecta. */
interface AlvosDaCamera {
  readonly id: string
  readonly vigiarPessoas?: boolean | undefined
  readonly vigiarVeiculos?: boolean | undefined
}

export function estaVigiada(id: string, escolha: EscolhaDaVigilancia): boolean {
  return (
    escolha.ligada && (escolha.cameras === null || escolha.cameras.includes(id))
  )
}

/** Nem pessoas nem veículos: a câmera só mostra o vídeo, e o YOLO nem sobe. */
export function semAlvo(camera: AlvosDaCamera): boolean {
  return camera.vigiarPessoas === false && camera.vigiarVeiculos === false
}

/**
 * As câmeras que **acabaram de entrar** na vigilância contínua sem nada para
 * detectar. Vigiar sem alvo é não vigiar: a sessão fica aberta, o YOLO não
 * carrega e nenhum aviso sai — e o dono, que marcou a câmera, acha que está
 * coberto (2026-10-07, o Canal 3 marcado com "pessoas" e "veículos"
 * desligados). Quem marca a vigilância quer a detecção: estas voltam a
 * detectar os dois.
 *
 * Só as que entram agora — e abrir o Zelo é entrar (`antes` desligada). Quem
 * já estava vigiada e teve os alvos desligados depois foi avisado na hora, e
 * a escolha dele fica até o Zelo reabrir.
 */
export function entramSemAlvo<Camera extends AlvosDaCamera>(
  cameras: readonly Camera[],
  antes: EscolhaDaVigilancia,
  depois: EscolhaDaVigilancia,
): Camera[] {
  return cameras.filter(
    (camera) =>
      semAlvo(camera) &&
      estaVigiada(camera.id, depois) &&
      !estaVigiada(camera.id, antes),
  )
}
