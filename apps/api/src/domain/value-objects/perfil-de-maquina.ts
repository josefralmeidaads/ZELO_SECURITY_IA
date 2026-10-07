/**
 * Quanto do Zelo uma máquina roda — pedido do Jose em 2026-10-03, para
 * instalar o agente no computador de cada cliente.
 *
 * Os cinco degraus somam peças, nesta ordem:
 *
 * - `essencial` — **só o YOLO, sem reconhecer ninguém** (2026-10-07, notebook
 *   i5-1235U com Iris e 8 GB): pessoa, carro e moto no vídeo, campainha,
 *   invasão e os avisos com foto informativa. Sem rosto, roupa, placa e sem
 *   "você conhece?". Medido nesse notebook: a análise de rosto e roupa levava
 *   0,5–2,4 s no processador, na thread do YOLO, e derrubava a detecção de
 *   ~10/s para 1–4/s com gente em cena (`docs/performance/`).
 * - `baixo` — **só o YOLO**: câmeras, campainha, invasão, biometria, placas e
 *   todos os avisos (voz do Zelo, Alexa, push, WhatsApp). Não escuta.
 * - `medio` — + **wake word e Whisper**: comandos por voz que as regras
 *   reconhecem. Sem conversa livre.
 * - `alto` — + **Ollama com modelo de 3B**: conversa e o interpretador de D31.
 * - `ultra` — o Zelo inteiro como roda hoje: modelo de 8B e câmeras sem teto.
 *
 * Os números de cada degrau saem das bancadas em `docs/teste-performance.md`.
 */
export const PERFIS_DE_MAQUINA = [
  'essencial',
  'baixo',
  'medio',
  'alto',
  'ultra',
] as const

export type PerfilDeMaquina = (typeof PERFIS_DE_MAQUINA)[number]

export type FabricanteDePlaca = 'nvidia' | 'amd' | 'intel' | 'outra'

export interface PlacaDeVideo {
  readonly nome: string
  readonly fabricante: FabricanteDePlaca
  /** Memória da placa em MB. `null` quando o sistema não informou. */
  readonly vramMb: number | null
  /**
   * Geração do CUDA (`7.5` = série 16/20, `12.0` = série 50). Só NVIDIA, e só
   * quando o `nvidia-smi` respondeu.
   */
  readonly computeCapability: number | null
}

/** O que a máquina tem — lido do sistema, nunca digitado. */
export interface Hardware {
  readonly processador: string
  readonly nucleos: number
  readonly threads: number
  readonly ramGb: number
  readonly placas: readonly PlacaDeVideo[]
}

export type OndeRoda = 'gpu' | 'cpu'

/**
 * Máquinas de cliente que dá para **emular** nesta — pedido do Jose, para ver
 * com os próprios olhos o Zelo de um i3 rodando aqui.
 *
 * A emulação prende a ponte da câmera e a voz aos núcleos daquela máquina e,
 * sem placa, esconde a GPU do YOLO e do vídeo. O que ela não emula: a
 * velocidade de cada núcleo (os daqui são ~1,4× mais rápidos que os de um
 * i3-10100) e a velocidade da placa (a 1660 Super emulada é a 5070 daqui).
 */
export const MAQUINAS_EMULADAS = [
  'i5-com-placa',
  'i3-com-placa',
  'i3-sem-placa',
  'i3-antigo',
] as const

export type MaquinaEmulada = (typeof MAQUINAS_EMULADAS)[number]

/**
 * Onde o vídeo é decodificado e codificado. `auto` é o de sempre: placa se
 * houver, processador se não.
 */
export const VIDEO_NA = ['auto', 'gpu', 'cpu'] as const

export type VideoNa = (typeof VIDEO_NA)[number]

export type ModeloDeConversa = 'llama3.2:3b' | 'llama3.1:8b'

/**
 * `botsort` compensa o giro da câmera (seguir pessoa com PTZ) e custa ~20 ms
 * de CPU por quadro; `bytetrack` não compensa e custa quase nada. Nos vídeos
 * de erro, os dois deram os mesmos toques de campainha (`docs/teste-performance.md`).
 */
export type Rastreador = 'botsort' | 'bytetrack'

/**
 * O que um perfil liga e até onde ele vai, **nesta** máquina.
 *
 * Os limites dependem do hardware e não do nome do perfil: o mesmo `baixo`
 * aguenta 4 câmeras com uma GTX 1660 e 1 câmera com detecção sem placa.
 */
export interface LimitesDoPerfil {
  readonly perfil: PerfilDeMaquina
  /** A máquina comporta este perfil. */
  readonly cabe: boolean
  /** Por que não cabe, ou o que pesa mesmo cabendo. Frases prontas para a tela. */
  readonly motivos: readonly string[]
  readonly componentes: {
    readonly yolo: true
    /**
     * Rosto, roupa e placa: quem é e qual veículo. Desligado só no
     * `essencial` — a foto do aviso vira informativa.
     */
    readonly reconhecimento: boolean
    /** Wake word + Whisper. */
    readonly escuta: boolean
    /** Ollama: conversa livre e interpretador. */
    readonly conversa: boolean
  }
  readonly modeloDeConversa: ModeloDeConversa | null
  /** Onde o Whisper roda. `null` sem escuta. */
  readonly ondeOuve: OndeRoda | null
  readonly ondeDetecta: OndeRoda
  /** Câmeras abertas ao mesmo tempo, com vídeo fluido (15 fps). */
  readonly cameras: number
  /** Dessas, quantas com detecção a ≥ 3/s — o que a campainha precisa. */
  readonly camerasComDeteccao: number
  /** Detecções por segundo de cada câmera com detecção. 15 = como hoje. */
  readonly deteccoesPorCamera: number
  /**
   * Teto de detecções por segundo **somando todas as câmeras**. `null` = sem
   * teto, cada câmera detecta a cada quadro (como hoje).
   */
  readonly deteccoesTotais: number | null
  /** Threads do torch para o YOLO na CPU. `null` = o padrão do torch. */
  readonly threadsDoYolo: number | null
  readonly rastreador: Rastreador
}

export interface AvaliacaoDaMaquina {
  /** A máquina emulada nesta avaliação; `null` = esta máquina, de verdade. */
  readonly emulada: MaquinaEmulada | null
  readonly hardware: Hardware
  /** A placa que roda a IA, se alguma servir. */
  readonly placa: PlacaDeVideo | null
  /** Por que essa placa — ou por que nenhuma. */
  readonly sobreAPlaca: string
  readonly recomendado: PerfilDeMaquina
  readonly perfis: readonly LimitesDoPerfil[]
}

/**
 * O perfil escolhido, do jeito que o `pnpm dev` precisa para subir as peças.
 *
 * Vive num arquivo e não no banco porque quem o lê primeiro é o `infra/dev.mjs`,
 * antes de a API existir.
 */
export interface PerfilGravado {
  readonly perfil: PerfilDeMaquina
  readonly escolhidoEm: string
  readonly recomendado: PerfilDeMaquina
  readonly componentes: LimitesDoPerfil['componentes']
  readonly modeloDeConversa: ModeloDeConversa | null
  readonly ondeOuve: OndeRoda | null
  readonly cameras: number
  /**
   * Em quantas câmeras o YOLO roda ao mesmo tempo, quando a avaliação tem um
   * teto próprio para isso (a placa Intel medida: 2). Ausente nos perfis
   * gravados antes de 2026-10-07 — aí vale a conta de `limitesDeCameras`.
   */
  readonly camerasComDeteccao?: number | undefined
  readonly deteccoesTotais: number | null
  readonly threadsDoYolo: number | null
  readonly rastreador: Rastreador
  readonly video: VideoNa
  readonly emulada: MaquinaEmulada | null
  /**
   * Processadores lógicos a que a câmera e a voz ficam presas. `null` = todos
   * (sem emulação).
   */
  readonly nucleosEmulados: number | null
  /** Esconde a GPU da câmera e da voz: o YOLO e o vídeo vão para a CPU. */
  readonly semPlaca: boolean
}
