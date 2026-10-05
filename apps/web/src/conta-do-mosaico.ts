/**
 * A conta do mosaico: quais câmeras abrem o vídeo e quais detectam, dado o
 * teto do perfil de máquina. Pura — a tela (`Mosaico.tsx`) só desenha.
 */

export interface CameraDoMosaico {
  readonly id: string
  /** Na vigilância contínua: aberta e detectando com ou sem o painel. */
  readonly vigiada: boolean
  /** A principal — a que a voz move. */
  readonly principal: boolean
  /** O cadastro manda reconhecer pessoas ou veículos nela. */
  readonly reconhece: boolean
}

/**
 * Quais câmeras ficam com o vídeo aberto. Sem teto (ou com folga), todas.
 * Com teto, entram primeiro as que o dono pediu (a mais recente na frente),
 * depois as vigiadas — que já estão abertas de qualquer jeito —, a principal
 * e, por fim, a ordem do cadastro.
 */
export function escolherAbertas(
  cameras: readonly CameraDoMosaico[],
  limite: number | null,
  pedidas: readonly string[],
): Set<string> {
  if (limite === null || cameras.length <= limite) {
    return new Set(cameras.map((camera) => camera.id))
  }
  const peso = (camera: CameraDoMosaico): number => {
    const pedida = pedidas.indexOf(camera.id)
    if (pedida >= 0) return pedida
    if (camera.vigiada) return 1_000
    return camera.principal ? 2_000 : 3_000
  }
  return new Set(
    cameras
      .toSorted((a, b) => peso(a) - peso(b))
      .slice(0, Math.max(1, limite))
      .map((camera) => camera.id),
  )
}

/**
 * Quais das abertas ficam com o YOLO ligado.
 *
 * - A **vigiada** detecta sempre: é a vigilância que a mantém assim, e o
 *   mosaico não desliga a campainha de ninguém.
 * - As outras disputam as vagas que sobram do teto: primeiro as que o dono
 *   ligou no azulejo (a mais recente na frente), depois a principal, depois a
 *   ordem do cadastro. Ligar uma com o teto cheio tira a última da fila.
 * - A que o dono desligou no azulejo fica desligada, e a que o cadastro não
 *   manda reconhecer nem entra.
 */
export function repartirDeteccao(
  abertas: readonly CameraDoMosaico[],
  limite: number | null,
  ligadas: readonly string[],
  desligadas: readonly string[],
): Set<string> {
  const vigiadas = abertas.filter(
    (camera) => camera.vigiada && camera.reconhece,
  )
  const candidatas = abertas.filter(
    (camera) =>
      !camera.vigiada && camera.reconhece && !desligadas.includes(camera.id),
  )
  const vagas =
    limite === null ? candidatas.length : Math.max(0, limite - vigiadas.length)
  const peso = (camera: CameraDoMosaico): number => {
    const ligada = ligadas.indexOf(camera.id)
    if (ligada >= 0) return ligada
    return camera.principal ? 1_000 : 2_000
  }
  return new Set(
    [
      ...vigiadas,
      ...candidatas.toSorted((a, b) => peso(a) - peso(b)).slice(0, vagas),
    ].map((camera) => camera.id),
  )
}
