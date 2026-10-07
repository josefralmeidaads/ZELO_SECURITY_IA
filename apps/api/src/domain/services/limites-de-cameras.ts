import type {
  PerfilDeMaquina,
  PerfilGravado,
} from '../value-objects/perfil-de-maquina.js'
import { DETECCOES_MINIMAS } from './avaliar-maquina.js'

/**
 * Quantas câmeras o perfil escolhido aguenta **abertas ao mesmo tempo** — o
 * que o mosaico do painel respeita (pedido do Jose em 2026-10-05: ver todas as
 * câmeras juntas sem derrubar a máquina do cliente).
 */
export interface LimitesDeCameras {
  readonly perfil: PerfilDeMaquina | null
  /** Com o vídeo fluido. `null` = sem teto. */
  readonly video: number | null
  /** Com o YOLO ligado. `null` = sem teto. As outras abrem só com o vídeo. */
  readonly deteccao: number | null
}

/**
 * Os tetos do mosaico, pelo perfil gravado.
 *
 * - **Sem perfil gravado**, nada muda: sem teto, como sempre foi.
 * - **YOLO na placa** (`deteccoesTotais` nulo): o vídeo passa pelos circuitos
 *   próprios da placa (NVDEC/NVENC, 4% e 25% da 5070 com 5 câmeras) e não tem
 *   teto aqui; o YOLO vai até as câmeras medidas para aquela placa.
 * - **YOLO no processador**: o vídeo vai até onde a bancada mediu fluido, e a
 *   detecção só nas que ficam com 3 por segundo ou mais — abaixo disso a
 *   campainha perde quem passa rápido.
 * - **Teto medido** (`camerasComDeteccao`, 2026-10-07): quando a avaliação
 *   gravou em quantas câmeras o YOLO roda junto, é ele que vale, e não a
 *   conta — o notebook i5 com Iris Xe faz 2, onde a conta dava 4.
 */
export function limitesDeCameras(
  gravado: PerfilGravado | null,
): LimitesDeCameras {
  if (gravado === null) return { perfil: null, video: null, deteccao: null }
  if (gravado.deteccoesTotais === null) {
    return { perfil: gravado.perfil, video: null, deteccao: gravado.cameras }
  }
  return {
    perfil: gravado.perfil,
    video: gravado.cameras,
    deteccao:
      gravado.camerasComDeteccao ??
      Math.max(
        1,
        Math.min(
          gravado.cameras,
          Math.floor(gravado.deteccoesTotais / DETECCOES_MINIMAS),
        ),
      ),
  }
}

/**
 * Qual vídeo da câmera cada perfil deve usar: o **principal** (a melhor
 * imagem) no `alto` e no `ultra`; o **secundário** no `baixo` e no `medio`,
 * onde decodificar 1080p custa ~0,6 núcleo por câmera e o YOLO divide o
 * processador com o resto. Sem perfil gravado é o Zelo de sempre: principal.
 */
export function qualidadeDoPerfil(
  perfil: PerfilDeMaquina | null,
): 'principal' | 'secundario' {
  return perfil === 'essencial' || perfil === 'baixo' || perfil === 'medio'
    ? 'secundario'
    : 'principal'
}

interface Fluxo {
  readonly canal?: number | undefined
  readonly serve: boolean
  readonly largura?: number | undefined
  readonly altura?: number | undefined
}

/**
 * Marca, em cada canal, o vídeo indicado para o perfil. Só entre os que a
 * ponte decodifica: o secundário em H264 do DVR não serve, e nele o indicado
 * é o principal em qualquer perfil.
 */
export function indicarFluxos<T extends Fluxo>(
  fluxos: readonly T[],
  perfil: PerfilDeMaquina | null,
): (T & { recomendado?: boolean })[] {
  const qualidade = qualidadeDoPerfil(perfil)
  const indicados = new Set<T>()
  const canais = new Set(fluxos.map((fluxo) => fluxo.canal ?? 1))
  for (const canal of canais) {
    const servem = fluxos.filter(
      (fluxo) => fluxo.serve && (fluxo.canal ?? 1) === canal,
    )
    const pixels = (fluxo: T): number =>
      (fluxo.largura ?? 0) * (fluxo.altura ?? 0)
    // Sem tamanho medido, vale a ordem da câmera: o principal vem primeiro.
    const medidos = servem.every((fluxo) => pixels(fluxo) > 0)
    const ordenados = medidos
      ? servem.toSorted((a, b) => pixels(b) - pixels(a))
      : servem
    const indicado = qualidade === 'principal' ? ordenados[0] : ordenados.at(-1)
    if (indicado !== undefined) indicados.add(indicado)
  }
  return fluxos.map((fluxo) =>
    indicados.has(fluxo) ? { ...fluxo, recomendado: true } : fluxo,
  )
}
