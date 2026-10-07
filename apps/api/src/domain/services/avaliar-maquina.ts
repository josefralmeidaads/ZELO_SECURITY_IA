import type {
  AvaliacaoDaMaquina,
  Hardware,
  LimitesDoPerfil,
  MaquinaEmulada,
  ModeloDeConversa,
  PerfilDeMaquina,
  PlacaDeVideo,
  Rastreador,
} from '../value-objects/perfil-de-maquina.js'
import { PERFIS_DE_MAQUINA } from '../value-objects/perfil-de-maquina.js'

/*
 * Todos os números abaixo vêm das bancadas de 2026-10-03
 * (`docs/teste-performance.md`). Quando um deles mudar de verdade — placa nova
 * medida, modelo novo —, é aqui que se troca, e o teste diz o que mudou.
 */

/**
 * Série 16/20 em diante. A instalação de hoje usa torch cu128, que deixou de
 * fora as placas anteriores — a GTX 750 e a série 10 não rodam o YOLO na GPU.
 */
const CUDA_MINIMO = 7.5

/** O Windows desenha a tela na mesma placa. */
const VRAM_DO_SISTEMA_MB = 400
/**
 * Folga para não trabalhar no limite: buffers do NVENC, fragmentação, outro
 * programa abrindo. A conta da 1660 Super com 3 câmeras dava 5,7 de 6 GB, e o
 * relatório marcou "no limite — evitar".
 */
const VRAM_DE_FOLGA_MB = 500
/** Medido: 804 MB a primeira (leva o contexto CUDA), ~600 MB cada uma depois. */
const VRAM_PRIMEIRA_CAMERA_MB = 810
const VRAM_CAMERA_EXTRA_MB = 600
/** Whisper `small` em float16: 795 MB medidos. */
const VRAM_DO_WHISPER_MB = 800
/** `size_vram` do Ollama: 2.436 MB e 5.027 MB. */
const VRAM_DO_MODELO_MB: Record<ModeloDeConversa, number> = {
  'llama3.2:3b': 2_450,
  'llama3.1:8b': 5_050,
}
/** O 8B, o Whisper e câmeras com folga — a 5070 de 12 GB passa. */
const VRAM_DO_ULTRA_MB = 10_000

/**
 * Com placa, quem pesa na CPU é o rastreador: o BoT-SORT custa ~1 thread de i3
 * por câmera (0,94 medido); o ByteTrack, 0,65 (3 câmeras: 2,39 → 1,40 núcleos).
 */
const THREADS_POR_CAMERA_COM_PLACA: Record<Rastreador, number> = {
  botsort: 1,
  bytetrack: 0.65,
}

/**
 * O `ultra` é o Zelo de hoje: BoT-SORT, que compensa o giro ao seguir alguém.
 * Os outros trocam essa compensação por câmeras: nos vídeos de erro, o
 * ByteTrack deu os mesmos toques de campainha.
 */
const RASTREADOR_DO_PERFIL: Record<PerfilDeMaquina, Rastreador> = {
  essencial: 'bytetrack',
  baixo: 'bytetrack',
  medio: 'bytetrack',
  alto: 'bytetrack',
  ultra: 'botsort',
}
/**
 * Quanto da CPU as câmeras podem tomar. O resto é da API, do WhatsApp, do
 * Windows — e da voz e do LLM nos perfis que os têm.
 */
const FRACAO_DA_CPU: Record<PerfilDeMaquina, number> = {
  essencial: 0.6,
  baixo: 0.6,
  medio: 0.5,
  alto: 0.45,
  ultra: 0.45,
}

/** Sem placa: decodificar e codificar 1080p custa ~0,62 núcleo por câmera. */
const THREADS_DE_VIDEO_SEM_PLACA = 0.65
const FRACAO_DE_VIDEO_SEM_PLACA = 0.4
/** A campainha conta 2 quadros encostando; a chegada, 3. Abaixo disso, perde gente. */
export const DETECCOES_MINIMAS = 3
const FPS_DA_CAMERA = 15
/** Até onde a bancada foi. Acima disso não há medição. */
const CAMERAS_MEDIDAS = 5

const RAM_MINIMA_GB: Record<PerfilDeMaquina, number> = {
  essencial: 6,
  baixo: 8,
  medio: 12,
  alto: 15,
  ultra: 15,
}
const THREADS_MINIMAS: Record<PerfilDeMaquina, number> = {
  essencial: 4,
  baixo: 4,
  medio: 4,
  alto: 8,
  ultra: 12,
}
/** Whisper `small` na CPU: ~1,9 s por comando num i3 de 8 threads. */
const THREADS_PARA_OUVIR_NA_CPU = 8

const MODELO_DO_PERFIL: Record<PerfilDeMaquina, ModeloDeConversa | null> = {
  essencial: null,
  baixo: null,
  medio: null,
  alto: 'llama3.2:3b',
  ultra: 'llama3.1:8b',
}

/** Wake word e Whisper: do `medio` para cima. */
function escutaDo(perfil: PerfilDeMaquina): boolean {
  return perfil !== 'essencial' && perfil !== 'baixo'
}

/**
 * Sem NVIDIA e com menos que isto de RAM, o recomendado é o `essencial`.
 *
 * Medido em 2026-10-07 no notebook i5-1235U + Iris Xe + 8 GB: rosto, roupa e
 * placa rodam no processador, que o firmware segura abaixo de 1 GHz quando a
 * Iris trabalha (os 15 W são divididos entre os dois), e cada análise levava
 * 0,5–2,4 s na thread do YOLO — a detecção caía de ~10/s para 1–4/s com gente
 * em cena. O `baixo` continua cabendo: quem quer os nomes escolhe ele.
 */
const RAM_PARA_RECONHECER_SEM_PLACA_GB = 12

/**
 * Detecções por segundo que a CPU inteira faz com o YOLO de hoje (`yolo26s`
 * a 960), somando as câmeras. Medido: i3 emulado 4,4/s e i5 4,8/s depois do
 * fator de velocidade. A velocidade por núcleo não se lê do sistema — por
 * isso degraus conservadores pelo número de threads.
 */
function deteccoesNaCpu(threads: number): number {
  if (threads <= 4) return 2
  if (threads <= 8) return 4
  if (threads <= 12) return 5
  return 7
}

function gb(mb: number): string {
  return (mb / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
}

/**
 * Detecções por segundo do YOLO **na placa Intel**, pelo OpenVINO, somando as
 * câmeras.
 *
 * É o **teto** que a ponte divide entre as câmeras, não o que a máquina
 * entrega: no i5-1235U com Iris Xe (2026-10-07) uma câmera fez 8,7/s e duas,
 * 5,0/s cada. A UHD e a HD, com um terço dos núcleos gráficos, seguem
 * estimadas.
 */
function deteccoesNaIntegrada(placa: PlacaDeVideo): number {
  return /iris.*xe|\barc\b/i.test(placa.nome) ? 12 : 6
}

/**
 * Em quantas câmeras o YOLO roda ao mesmo tempo numa placa Intel integrada.
 *
 * **Medido**, no notebook i5-1235U + Iris Xe + 8 GB do MR Despachante
 * (2026-10-07, `docs/performance/auditoria-notebook.md`): duas câmeras
 * vigiadas ficam em 5,0 detecções/s cada com o processador a 89% — quem
 * limita é ele, preso pelo firmware abaixo de 1 GHz, e não a placa. A terceira
 * levaria todas para perto das 3/s da campainha. Decisão do Jose: nesta
 * máquina, detecção simultânea em 2 câmeras.
 */
const CAMERAS_COM_DETECCAO_NA_INTEGRADA = 2

/**
 * A placa Intel em que o vídeo e o YOLO do Zelo rodam (2026-10-06): as
 * integradas da 6ª geração em diante — HEVC pelo Windows e OpenVINO. As HD
 * de quatro dígitos (4000, 4600) ficam de fora: não decodificam HEVC.
 */
function integradaQueServe(
  placas: readonly PlacaDeVideo[],
): PlacaDeVideo | undefined {
  return placas.find(
    (placa) =>
      placa.fabricante === 'intel' &&
      /iris|uhd|\barc\b|\bxe\b|hd graphics [56]\d\d\b/i.test(placa.nome),
  )
}

/** A placa que roda a IA, se alguma servir — e a frase que explica. */
export function escolherPlaca(placas: readonly PlacaDeVideo[]): {
  placa: PlacaDeVideo | null
  /** A Intel integrada, quando é ela (e não uma NVIDIA) que ajuda. */
  integrada: PlacaDeVideo | null
  sobreAPlaca: string
} {
  const nvidias = placas
    .filter((placa) => placa.fabricante === 'nvidia')
    .toSorted((a, b) => (b.vramMb ?? 0) - (a.vramMb ?? 0))

  const util = nvidias.find((placa) => serveParaIa(placa))
  if (util !== undefined) {
    return {
      placa: util,
      integrada: null,
      sobreAPlaca: `${util.nome}, ${gb(util.vramMb ?? 0)} GB: o YOLO roda na placa (CUDA).`,
    }
  }

  // Sem NVIDIA que sirva, a Intel integrada é quem ajuda — inclusive no
  // notebook que tem as duas e a NVIDIA é antiga demais.
  const integrada = integradaQueServe(placas)
  if (integrada !== undefined) {
    return {
      placa: null,
      integrada,
      sobreAPlaca: `${integrada.nome}: o vídeo é decodificado e codificado na placa, e o YOLO roda nela pelo OpenVINO (precisa dele instalado; sem ele, vai para o processador). Medido num notebook i5 com Iris Xe: detecção em até ${String(CAMERAS_COM_DETECCAO_NA_INTEGRADA)} câmeras ao mesmo tempo.`,
    }
  }

  const antiga = nvidias[0]
  if (antiga !== undefined) {
    return {
      placa: null,
      integrada: null,
      sobreAPlaca:
        `${antiga.nome} é anterior à série 16/20` +
        (antiga.computeCapability === null
          ? ''
          : ` (CUDA ${antiga.computeCapability.toFixed(1)})`) +
        ': a instalação de hoje não roda o YOLO nela. A IA vai para o processador.',
    }
  }

  const outra = placas.find(
    (placa) => placa.fabricante === 'amd' || placa.fabricante === 'intel',
  )
  if (outra !== undefined) {
    return {
      placa: null,
      integrada: null,
      sobreAPlaca:
        outra.fabricante === 'amd'
          ? `${outra.nome}: o vídeo usa a placa (pelo Windows), mas o YOLO do Zelo ainda não roda em AMD. A IA vai para o processador.`
          : `${outra.nome} é uma Intel antiga demais para o vídeo HEVC e o YOLO. A IA e o vídeo vão para o processador.`,
    }
  }

  return {
    placa: null,
    integrada: null,
    sobreAPlaca:
      'Sem placa de vídeo dedicada: a IA e o vídeo rodam no processador.',
  }
}

function serveParaIa(placa: PlacaDeVideo): boolean {
  if ((placa.vramMb ?? 0) < 2_000) return false
  if (placa.computeCapability !== null) {
    return placa.computeCapability >= CUDA_MINIMO
  }
  // Sem `nvidia-smi` não há geração: só o nome diz se é série 16 ou mais nova.
  return /\b(rtx|gtx\s*16\d\d)\b/i.test(placa.nome)
}

function comPlaca(
  perfil: PerfilDeMaquina,
  hardware: Hardware,
  placa: PlacaDeVideo,
): LimitesDoPerfil {
  const motivos: string[] = []
  const vram = placa.vramMb ?? 0
  const modelo = MODELO_DO_PERFIL[perfil]
  const escuta = escutaDo(perfil)

  let livre = vram - VRAM_DO_SISTEMA_MB - VRAM_DE_FOLGA_MB
  if (modelo !== null) livre -= VRAM_DO_MODELO_MB[modelo]

  let ondeOuve: LimitesDoPerfil['ondeOuve'] = null
  if (escuta) {
    ondeOuve =
      livre - VRAM_DO_WHISPER_MB >= VRAM_PRIMEIRA_CAMERA_MB ? 'gpu' : 'cpu'
    if (ondeOuve === 'gpu') livre -= VRAM_DO_WHISPER_MB
    else motivos.push('Sem espaço na placa para o Whisper: ele ouve pela CPU.')
  }

  const pelaPlaca =
    livre >= VRAM_PRIMEIRA_CAMERA_MB
      ? 1 + Math.floor((livre - VRAM_PRIMEIRA_CAMERA_MB) / VRAM_CAMERA_EXTRA_MB)
      : 0
  const rastreador = RASTREADOR_DO_PERFIL[perfil]
  const pelaCpu = Math.floor(
    (hardware.threads * FRACAO_DA_CPU[perfil]) /
      THREADS_POR_CAMERA_COM_PLACA[rastreador],
  )
  const cameras = Math.min(pelaPlaca, pelaCpu, CAMERAS_MEDIDAS)

  if (pelaPlaca === 0) {
    motivos.push(
      modelo === null
        ? `A placa de ${gb(vram)} GB não comporta nem uma câmera.`
        : `O modelo ${modelo} (${gb(VRAM_DO_MODELO_MB[modelo])} GB) não deixa espaço para câmera na placa de ${gb(vram)} GB.`,
    )
  } else if (cameras < CAMERAS_MEDIDAS) {
    motivos.push(
      pelaPlaca <= pelaCpu
        ? `A memória da placa limita a ${String(cameras)} câmera(s).`
        : `O processador limita a ${String(cameras)} câmera(s).`,
    )
  } else if (pelaPlaca > CAMERAS_MEDIDAS && pelaCpu > CAMERAS_MEDIDAS) {
    motivos.push('Acima de 5 câmeras não foi medido.')
  }

  if (perfil === 'ultra' && vram < VRAM_DO_ULTRA_MB) {
    motivos.push(
      `O modelo de 8B com Whisper e câmeras pede placa de 10 GB ou mais (esta tem ${gb(vram)} GB).`,
    )
  }

  return {
    perfil,
    cabe: cameras > 0 && (perfil !== 'ultra' || vram >= VRAM_DO_ULTRA_MB),
    motivos,
    componentes: {
      yolo: true,
      reconhecimento: perfil !== 'essencial',
      escuta,
      conversa: modelo !== null,
    },
    modeloDeConversa: modelo,
    ondeOuve,
    ondeDetecta: 'gpu',
    cameras,
    camerasComDeteccao: cameras,
    deteccoesPorCamera: FPS_DA_CAMERA,
    deteccoesTotais: null,
    threadsDoYolo: null,
    rastreador,
  }
}

/**
 * Sem NVIDIA. Com a Intel `integrada`, o vídeo sai do processador e o YOLO
 * vai para ela pelo OpenVINO — o notebook i5 com Iris do pedido de 2026-10-06.
 * O resto (Whisper e LLM no processador) é igual nos dois casos.
 */
function semPlaca(
  perfil: PerfilDeMaquina,
  hardware: Hardware,
  integrada: PlacaDeVideo | null = null,
): LimitesDoPerfil {
  const motivos: string[] = []
  const modelo = MODELO_DO_PERFIL[perfil]
  const escuta = escutaDo(perfil)
  const { threads } = hardware

  // Com o decode e o encode na placa, o vídeo deixa de ser conta de
  // processador: vale o teto da bancada.
  const cameras =
    integrada !== null
      ? CAMERAS_MEDIDAS
      : Math.max(
          1,
          Math.min(
            CAMERAS_MEDIDAS,
            Math.floor(
              (threads * FRACAO_DE_VIDEO_SEM_PLACA) /
                THREADS_DE_VIDEO_SEM_PLACA,
            ),
          ),
        )
  const deteccoes =
    integrada !== null
      ? Math.max(deteccoesNaIntegrada(integrada), deteccoesNaCpu(threads))
      : deteccoesNaCpu(threads)
  const camerasComDeteccao = Math.max(
    1,
    Math.min(
      cameras,
      Math.floor(deteccoes / DETECCOES_MINIMAS),
      integrada !== null ? CAMERAS_COM_DETECCAO_NA_INTEGRADA : cameras,
    ),
  )
  const deteccoesPorCamera =
    Math.round(Math.min(FPS_DA_CAMERA, deteccoes / camerasComDeteccao) * 10) /
    10

  motivos.push(
    integrada !== null
      ? `Vídeo pela placa em até ${String(cameras)} câmera(s); YOLO na placa (OpenVINO) em ${String(camerasComDeteccao)}, a ~${String(deteccoesPorCamera)} por segundo — o teto de câmeras com detecção foi medido num notebook i5 com Iris Xe.`
      : `Vídeo fluido em até ${String(cameras)} câmera(s); detecção em ${String(camerasComDeteccao)}, a ~${String(deteccoesPorCamera)} por segundo.`,
  )
  if (deteccoesPorCamera < DETECCOES_MINIMAS) {
    motivos.push(
      'Menos de 3 detecções por segundo: a campainha pode não ver quem passa rápido.',
    )
  }

  let cabe = true
  if (modelo !== null) {
    cabe = false
    motivos.push(
      'Sem placa NVIDIA o LLM roda no processador: ~10 palavras por segundo e ~13 s na primeira resposta num i3 — lento demais para conversar.',
    )
  }
  if (escuta && threads < THREADS_PARA_OUVIR_NA_CPU) {
    cabe = false
    motivos.push(
      `Whisper no processador com ${String(threads)} threads levaria ~4 s por comando (estimado).`,
    )
  } else if (escuta) {
    motivos.push(
      'Whisper no processador: ~2 s entre parar de falar e o Zelo agir.',
    )
  }

  return {
    perfil,
    cabe,
    motivos,
    componentes: {
      yolo: true,
      reconhecimento: perfil !== 'essencial',
      escuta,
      conversa: modelo !== null,
    },
    modeloDeConversa: modelo,
    ondeOuve: escuta ? 'cpu' : null,
    ondeDetecta: integrada !== null ? 'gpu' : 'cpu',
    cameras,
    camerasComDeteccao,
    deteccoesPorCamera,
    deteccoesTotais: deteccoes,
    // O torch toma todos os núcleos sozinho: medido a 96% da CPU, com a API e
    // a voz disputando o resto. Metade menos um deixa a máquina respirando.
    // Vale também com a placa Intel: se o OpenVINO não subir nela, o YOLO cai
    // no torch, e é este teto que impede o processador de saturar.
    threadsDoYolo: Math.max(1, Math.floor(threads / 2) - 1),
    rastreador: RASTREADOR_DO_PERFIL[perfil],
  }
}

/** A placa do cliente de referência do relatório — só vale emulada sobre uma NVIDIA de verdade. */
const GTX_1660_SUPER: PlacaDeVideo = {
  nome: 'GTX 1660 Super (emulada)',
  fabricante: 'nvidia',
  vramMb: 6_144,
  computeCapability: 7.5,
}

const EMULADAS: Record<
  MaquinaEmulada,
  {
    processador: string
    nucleos: number
    threads: number
    ramGb: number
    comPlaca: boolean
  }
> = {
  'i5-com-placa': {
    processador: 'i5-10400 (emulado)',
    nucleos: 6,
    threads: 12,
    ramGb: 16,
    comPlaca: true,
  },
  'i3-com-placa': {
    processador: 'i3-10100 (emulado)',
    nucleos: 4,
    threads: 8,
    ramGb: 16,
    comPlaca: true,
  },
  'i3-sem-placa': {
    processador: 'i3-10100 (emulado)',
    nucleos: 4,
    threads: 8,
    ramGb: 16,
    comPlaca: false,
  },
  'i3-antigo': {
    processador: 'i3-7100 (emulado)',
    nucleos: 2,
    threads: 4,
    ramGb: 8,
    comPlaca: false,
  },
}

/**
 * O hardware de uma máquina de cliente, como esta máquina consegue fingir.
 *
 * Nunca mais do que existe: 8 threads emuladas num processador de 4 seriam 4.
 * E a 1660 Super emulada só existe sobre uma NVIDIA de verdade — sem ela, o
 * YOLO não tem placa nenhuma onde rodar.
 */
export function hardwareEmulado(
  real: Hardware,
  emulada: MaquinaEmulada,
): Hardware {
  const alvo = EMULADAS[emulada]
  const temPlacaReal = escolherPlaca(real.placas).placa !== null
  return {
    processador: alvo.processador,
    nucleos: Math.min(alvo.nucleos, real.nucleos),
    threads: Math.min(alvo.threads, real.threads),
    ramGb: Math.min(alvo.ramGb, real.ramGb),
    placas: alvo.comPlaca && temPlacaReal ? [GTX_1660_SUPER] : [],
  }
}

/**
 * Quais perfis esta máquina comporta, até onde vai cada um, e qual recomendar.
 *
 * Pura: o hardware entra lido, a avaliação sai. Quem lê o sistema é o adapter
 * (`LeitorDeHardware`); quem grava a escolha, outro. Com `emulada`, avalia a
 * máquina de cliente que esta finge ser.
 */
export function avaliarMaquina(
  real: Hardware,
  emulada: MaquinaEmulada | null = null,
): AvaliacaoDaMaquina {
  const hardware = emulada === null ? real : hardwareEmulado(real, emulada)
  const { placa, integrada, sobreAPlaca } = escolherPlaca(hardware.placas)

  const perfis = PERFIS_DE_MAQUINA.map((perfil) => {
    const limites =
      placa === null
        ? semPlaca(perfil, hardware, integrada)
        : comPlaca(perfil, hardware, placa)
    const faltas: string[] = []
    if (hardware.ramGb < RAM_MINIMA_GB[perfil]) {
      faltas.push(
        `Pede ${String(RAM_MINIMA_GB[perfil])} GB de RAM; a máquina tem ${String(hardware.ramGb)} GB.`,
      )
    }
    if (hardware.threads < THREADS_MINIMAS[perfil]) {
      faltas.push(
        `Pede ${String(THREADS_MINIMAS[perfil])} threads de processador; a máquina tem ${String(hardware.threads)}.`,
      )
    }
    return faltas.length === 0
      ? limites
      : { ...limites, cabe: false, motivos: [...faltas, ...limites.motivos] }
  })

  // Sem NVIDIA e com pouca RAM, reconhecer custa a detecção: o `essencial` é
  // o recomendado, e o `baixo` diz por quê — sem deixar de caber.
  const reconhecerPesa =
    placa === null && hardware.ramGb < RAM_PARA_RECONHECER_SEM_PLACA_GB
  const avaliados = reconhecerPesa
    ? perfis.map((limites) =>
        limites.perfil === 'baixo'
          ? {
              ...limites,
              motivos: [
                ...limites.motivos,
                'Rosto, roupa e placa rodam no processador: nesta máquina, cada análise trava a detecção por até ~2 s com gente em cena (medido num i5 de notebook com 8 GB). O "essencial" avisa sem reconhecer e mantém a detecção.',
              ],
            }
          : limites,
      )
    : perfis
  const essencial = avaliados.find((limites) => limites.perfil === 'essencial')
  const recomendado =
    reconhecerPesa && essencial?.cabe === true
      ? 'essencial'
      : (avaliados.findLast((limites) => limites.cabe)?.perfil ?? 'essencial')

  return {
    emulada,
    hardware,
    placa,
    sobreAPlaca,
    recomendado,
    perfis: avaliados,
  }
}
