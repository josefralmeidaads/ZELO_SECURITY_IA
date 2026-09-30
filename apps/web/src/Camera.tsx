import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'

/**
 * A câmera da Entrada, ao vivo, com as pessoas marcadas, o som, o PTZ e o
 * zoom digital.
 *
 * **Decode no navegador por WebCodecs, preferindo hardware.** O H.264 chega
 * cru, um quadro por mensagem, e vai direto para o `VideoDecoder` — sem
 * `<video>`, sem MSE e sem o buffer que o Chrome infla quando a chegada é
 * irregular (o "piora com o tempo" medido no SAFE_HOUSE). O quadro decodificado
 * é desenhado assim que sai, e a caixa da pessoa em cima dele.
 *
 * **A caixa é do mesmo quadro.** As detecções viajam na mesma mensagem do
 * vídeo, então o que se desenha é a pessoa onde ela estava *naquela* imagem.
 *
 * Montado só com a camada aberta: fechar desmonta, o socket cai, e a ponte
 * devolve a câmera e a GPU depois de alguns segundos sem ninguém assistindo.
 */
export function Camera(): React.JSX.Element {
  const tela = useRef<HTMLCanvasElement>(null)
  const moldura = useRef<HTMLDivElement>(null)
  const socketRef = useRef<WebSocket | undefined>(undefined)
  const [estado, setEstado] = useState<EstadoDaCamera>({
    fase: 'conectando',
    mensagem: 'conectando à câmera da entrada…',
  })
  const [pessoas, setPessoas] = useState(0)
  const [semWebCodecs] = useState(() => typeof VideoDecoder === 'undefined')
  const som = useSom()
  const zoom = useZoom(moldura)

  const mover = useCallback((direcao: Direcao) => {
    const socket = socketRef.current
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ tipo: 'ptz', direcao }))
    }
  }, [])
  const segurada = usePtz(mover)

  const aoAudio = som.aoQuadro

  useEffect(() => {
    const canvas = tela.current
    const contexto = canvas?.getContext('2d')
    if (canvas === null || !contexto || semWebCodecs) return

    const cores = lerCores()
    const deteccoes = new Map<number, PessoaVista[]>()
    const leitor = new TextDecoder()
    let decodificador: VideoDecoder | undefined
    let vistas = 0
    let encerrado = false

    const socket = new WebSocket(enderecoDoSocket('/camera'))
    socket.binaryType = 'arraybuffer'
    socketRef.current = socket

    function pedirQuadroChave(): void {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ tipo: 'quadro-chave' }))
      }
    }

    function desenhar(quadro: VideoFrame): void {
      if (canvas === null || !contexto) return
      const largura = quadro.displayWidth
      const altura = quadro.displayHeight
      if (canvas.width !== largura || canvas.height !== altura) {
        canvas.width = largura
        canvas.height = altura
      }
      contexto.drawImage(quadro, 0, 0, largura, altura)

      const daqui = deteccoes.get(quadro.timestamp) ?? []
      // O mapa só precisa do que ainda não saiu do decodificador.
      for (const instante of deteccoes.keys()) {
        if (instante <= quadro.timestamp) deteccoes.delete(instante)
      }
      desenharPessoas(contexto, daqui, largura, altura, cores)

      if (daqui.length !== vistas) {
        vistas = daqui.length
        setPessoas(vistas)
      }
    }

    function criarDecodificador(codec: string): VideoDecoder {
      const novo = new VideoDecoder({
        output: (quadro) => {
          if (!encerrado) desenhar(quadro)
          quadro.close()
        },
        error: () => {
          // Perdeu o fio (um delta sem referência, uma troca de resolução).
          // Recomeça do próximo IDR em vez de mostrar lixo.
          decodificador = undefined
          pedirQuadroChave()
        },
      })
      novo.configure({
        codec,
        optimizeForLatency: true,
        hardwareAcceleration: 'prefer-hardware',
      })
      return novo
    }

    socket.onmessage = (mensagem: MessageEvent<ArrayBuffer | string>) => {
      if (typeof mensagem.data === 'string') {
        const evento = JSON.parse(mensagem.data) as EventoDaCamera
        if (evento.tipo === 'estado') setEstado(evento)
        return
      }

      const bytes = new Uint8Array(mensagem.data)
      const visao = new DataView(mensagem.data)
      const flags = bytes[0] ?? 0
      const instante = visao.getUint32(1) * 1000 // ms → µs
      const tamanhoDoJson = visao.getUint16(5)
      const dado = bytes.subarray(7 + tamanhoDoJson)

      if ((flags & AUDIO) !== 0) {
        aoAudio(dado, instante)
        return
      }

      const chave = (flags & QUADRO_CHAVE) !== 0
      if (decodificador === undefined || decodificador.state === 'closed') {
        if (!chave) return
        const codec = codecDoSps(dado)
        if (codec === undefined) return
        decodificador = criarDecodificador(codec)
      }

      // Fila crescendo é o navegador ficando para trás. Ao vivo, mais vale
      // pular para o próximo IDR que mostrar tudo atrasado.
      if (decodificador.decodeQueueSize > 8 && !chave) return

      deteccoes.set(
        instante,
        JSON.parse(
          leitor.decode(bytes.subarray(7, 7 + tamanhoDoJson)),
        ) as PessoaVista[],
      )
      decodificador.decode(
        new EncodedVideoChunk({
          type: chave ? 'key' : 'delta',
          timestamp: instante,
          data: dado,
        }),
      )
    }

    socket.onclose = () => {
      if (encerrado) return
      setEstado({
        fase: 'erro',
        mensagem: 'a conexão com a API caiu — reabra a câmera',
      })
    }

    return () => {
      encerrado = true
      socketRef.current = undefined
      socket.close()
      if (decodificador !== undefined && decodificador.state !== 'closed') {
        decodificador.close()
      }
    }
  }, [semWebCodecs, aoAudio])

  const aoVivo = estado.fase === 'ao_vivo'

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={moldura}
        className="aspect-video relative w-full touch-none overflow-hidden border border-border bg-background select-none"
        style={{
          cursor:
            zoom.escala > 1
              ? zoom.arrastando
                ? 'grabbing'
                : 'grab'
              : undefined,
        }}
        onPointerDown={zoom.aoApertar}
      >
        <div
          className="h-full w-full"
          style={{
            transform: `translate(${String(zoom.x)}px, ${String(zoom.y)}px) scale(${String(zoom.escala)})`,
            transition: zoom.arrastando ? 'none' : 'transform 120ms ease-out',
          }}
        >
          <canvas ref={tela} className="h-full w-full object-contain" />
        </div>

        {!aoVivo && (
          <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground">
            {semWebCodecs
              ? 'Este navegador não tem WebCodecs. Abra o painel por localhost ou por HTTPS.'
              : estado.mensagem}
          </p>
        )}

        {pessoas > 0 && (
          <span
            className="font-semibold text-white absolute top-3 left-3 px-3 py-1.5 text-base"
            style={{ background: AZUL }}
            aria-live="assertive"
          >
            {pessoas === 1
              ? 'Pessoa identificada'
              : `${String(pessoas)} pessoas identificadas`}
          </span>
        )}

        {/* Os controles ficam sobre a imagem, e não embaixo dela: cada linha
            abaixo do vídeo é altura que o vídeo perde. */}
        <div
          className="absolute top-3 right-3 flex items-center gap-1.5"
          onPointerDown={(evento) => {
            evento.stopPropagation()
          }}
        >
          <Controle
            rotulo={som.ligado ? 'mudo' : 'ouvir'}
            titulo={som.ligado ? 'Silenciar a câmera' : 'Ouvir o som da câmera'}
            ativo={som.ligado}
            aoClicar={som.alternar}
          />
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={som.volume}
            onChange={(evento) => {
              som.definirVolume(Number(evento.target.value))
            }}
            aria-label="Volume da câmera"
            className="w-24 accent-(--color-accent)"
          />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <Controle
            rotulo="−"
            titulo="Afastar o zoom"
            aoClicar={zoom.afastar}
          />
          <span className="rotulo-hud w-10 text-center" data-numerico>
            {zoom.escala.toFixed(1)}×
          </span>
          <Controle
            rotulo="+"
            titulo="Aproximar o zoom"
            aoClicar={zoom.aproximar}
          />
          {zoom.escala > 1 && (
            <Controle
              rotulo="1×"
              titulo="Voltar ao quadro inteiro"
              aoClicar={zoom.reiniciar}
            />
          )}
        </div>

        <PadDeDirecao
          segurada={segurada.direcao}
          aoApertar={segurada.segurar}
          aoSoltar={segurada.soltar}
        />
      </div>

      <p className="rotulo-hud flex flex-wrap gap-x-4 gap-y-1">
        <span>{aoVivo ? 'ao vivo' : estado.fase}</span>
        {estado.resolucao != null && <span>{estado.resolucao}</span>}
        {aoVivo && estado.fps !== undefined && (
          <span data-numerico>{estado.fps.toFixed(1)} fps</span>
        )}
        {estado.decodificador != null && estado.codificador != null && (
          <span>
            {estado.decodificador} → {estado.codificador} → webcodecs
          </span>
        )}
        {estado.modelo != null && (
          <span>
            {estado.modelo} · só pessoa
            {estado.inferenciaMs
              ? ` · ${estado.inferenciaMs.toFixed(0)}ms`
              : ''}
          </span>
        )}
        {som.erro !== undefined && (
          <span className="text-state-warn">{som.erro}</span>
        )}
        <span className="ml-auto">
          setas ou W A S D movem · roda do mouse aproxima
        </span>
      </p>
    </div>
  )
}

// --- PTZ ------------------------------------------------------------------

type Direcao = 'CIMA' | 'BAIXO' | 'ESQUERDA' | 'DIREITA'

const TECLAS: Record<string, Direcao> = {
  ArrowUp: 'CIMA',
  ArrowDown: 'BAIXO',
  ArrowLeft: 'ESQUERDA',
  ArrowRight: 'DIREITA',
  w: 'CIMA',
  s: 'BAIXO',
  a: 'ESQUERDA',
  d: 'DIREITA',
}

/**
 * O mesmo ritmo do SAFE_HOUSE: um passo na hora (o toque parece imediato) e
 * outro a cada 200ms enquanto segura. O cronômetro é nosso e não o repetir do
 * teclado, para mouse e tecla se comportarem igual.
 */
const INTERVALO_DO_PTZ_MS = 200

function usePtz(mover: (direcao: Direcao) => void): {
  direcao: Direcao | undefined
  segurar: (direcao: Direcao) => void
  soltar: () => void
} {
  const [direcao, setDirecao] = useState<Direcao | undefined>()
  const cronometro = useRef<number | undefined>(undefined)

  const soltar = useCallback(() => {
    if (cronometro.current !== undefined) {
      window.clearInterval(cronometro.current)
      cronometro.current = undefined
    }
    setDirecao(undefined)
  }, [])

  const segurar = useCallback(
    (nova: Direcao) => {
      if (cronometro.current !== undefined) return
      mover(nova)
      setDirecao(nova)
      cronometro.current = window.setInterval(() => {
        mover(nova)
      }, INTERVALO_DO_PTZ_MS)
    },
    [mover],
  )

  useEffect(() => {
    const aoApertar = (evento: KeyboardEvent): void => {
      const alvo = evento.target
      if (
        alvo instanceof HTMLElement &&
        (alvo.tagName === 'INPUT' ||
          alvo.tagName === 'TEXTAREA' ||
          alvo.isContentEditable)
      ) {
        return
      }
      if (evento.ctrlKey || evento.altKey || evento.metaKey) return
      const nova =
        TECLAS[evento.key.length === 1 ? evento.key.toLowerCase() : evento.key]
      if (nova === undefined) return
      // Sem isto a seta rolaria a camada em vez de mover a câmera.
      evento.preventDefault()
      if (!evento.repeat) segurar(nova)
    }
    const aoSoltar = (evento: KeyboardEvent): void => {
      const tecla =
        evento.key.length === 1 ? evento.key.toLowerCase() : evento.key
      if (TECLAS[tecla] !== undefined) soltar()
    }
    window.addEventListener('keydown', aoApertar)
    window.addEventListener('keyup', aoSoltar)
    // Perder o foco com a tecla presa não pode deixar a câmera girando.
    window.addEventListener('blur', soltar)
    return () => {
      window.removeEventListener('keydown', aoApertar)
      window.removeEventListener('keyup', aoSoltar)
      window.removeEventListener('blur', soltar)
      soltar()
    }
  }, [segurar, soltar])

  return { direcao, segurar, soltar }
}

function PadDeDirecao({
  segurada,
  aoApertar,
  aoSoltar,
}: {
  segurada: Direcao | undefined
  aoApertar: (direcao: Direcao) => void
  aoSoltar: () => void
}): React.JSX.Element {
  const botao = (
    direcao: Direcao,
    seta: string,
    tecla: string,
    area: string,
  ): React.JSX.Element => (
    <button
      type="button"
      aria-label={direcao}
      title={`${direcao.toLowerCase()} — seta ou ${tecla}`}
      // pointerdown e não click: segurar começa ao apertar e para ao soltar.
      onPointerDown={(evento) => {
        evento.stopPropagation()
        if (evento.button !== 0) return
        evento.currentTarget.setPointerCapture(evento.pointerId)
        aoApertar(direcao)
      }}
      onPointerUp={aoSoltar}
      onPointerCancel={aoSoltar}
      onLostPointerCapture={aoSoltar}
      className="backdrop-blur-sm flex h-11 w-11 cursor-pointer flex-col items-center justify-center border bg-background/70 leading-none transition-colors duration-100"
      style={{
        gridArea: area,
        borderColor: segurada === direcao ? AZUL : 'var(--color-accent-dim)',
        color: segurada === direcao ? '#fff' : 'var(--color-accent)',
        background: segurada === direcao ? AZUL : undefined,
      }}
    >
      <span className="text-lg">{seta}</span>
      <span className="text-2xs opacity-70">{tecla}</span>
    </button>
  )

  return (
    <div
      className="absolute right-3 bottom-3 grid gap-1"
      style={{
        gridTemplateAreas: '". cima ." "esquerda . direita" ". baixo ."',
      }}
    >
      {botao('CIMA', '▲', 'W', 'cima')}
      {botao('ESQUERDA', '◀', 'A', 'esquerda')}
      {botao('DIREITA', '▶', 'D', 'direita')}
      {botao('BAIXO', '▼', 'S', 'baixo')}
    </div>
  )
}

// --- Som ------------------------------------------------------------------

/**
 * O som da câmera: AAC 16 kHz mono, decodificado pelo `AudioDecoder`.
 *
 * Nasce mudo, e não é escolha estética: o navegador não deixa tocar áudio sem
 * um gesto do usuário. O primeiro "ouvir" é esse gesto — ele cria o
 * `AudioContext`, e só a partir daí o som é decodificado. Mudo, os quadros de
 * áudio chegam e são jogados fora sem custo.
 *
 * Cada pedaço é agendado logo depois do anterior, com ~120ms de folga para a
 * rede irregular. Se a fila passar de 600ms (aba em segundo plano, rede
 * travada), ela recomeça do agora: som atrasado é pior que som que pulou.
 */
function useSom(): {
  ligado: boolean
  volume: number
  erro: string | undefined
  alternar: () => void
  definirVolume: (volume: number) => void
  aoQuadro: (adts: Uint8Array, instante: number) => void
} {
  const [ligado, setLigado] = useState(false)
  const [volume, setVolume] = useState(0.8)
  const [erro, setErro] = useState<string | undefined>()
  const contexto = useRef<AudioContext | undefined>(undefined)
  const ganho = useRef<GainNode | undefined>(undefined)
  const decodificador = useRef<AudioDecoder | undefined>(undefined)
  const proximo = useRef(0)
  const ligadoRef = useRef(false)

  const tocar = useCallback((dados: AudioData) => {
    const ctx = contexto.current
    const saida = ganho.current
    if (ctx === undefined || saida === undefined) {
      dados.close()
      return
    }
    const buffer = ctx.createBuffer(
      dados.numberOfChannels,
      dados.numberOfFrames,
      dados.sampleRate,
    )
    for (let canal = 0; canal < dados.numberOfChannels; canal++) {
      const amostras = new Float32Array(dados.numberOfFrames)
      dados.copyTo(amostras, { planeIndex: canal, format: 'f32-planar' })
      buffer.copyToChannel(amostras, canal)
    }
    dados.close()

    const fonte = ctx.createBufferSource()
    fonte.buffer = buffer
    fonte.connect(saida)
    const agora = ctx.currentTime
    if (proximo.current < agora + 0.03 || proximo.current > agora + 0.6) {
      proximo.current = agora + 0.12
    }
    fonte.start(proximo.current)
    proximo.current += buffer.duration
  }, [])

  const aoQuadro = useCallback(
    (adts: Uint8Array, instante: number) => {
      if (!ligadoRef.current || typeof AudioDecoder === 'undefined') return
      let dec = decodificador.current
      if (dec === undefined || dec.state === 'closed') {
        dec = new AudioDecoder({
          output: tocar,
          error: () => {
            decodificador.current = undefined
            setErro('som indisponível neste navegador')
          },
        })
        // Sem `description`, o decodificador espera AAC com cabeçalho ADTS —
        // exatamente o que a câmera manda.
        dec.configure({
          codec: 'mp4a.40.2',
          sampleRate: 16000,
          numberOfChannels: 1,
        })
        decodificador.current = dec
      }
      dec.decode(
        new EncodedAudioChunk({ type: 'key', timestamp: instante, data: adts }),
      )
    },
    [tocar],
  )

  const alternar = useCallback(() => {
    if (ligadoRef.current) {
      ligadoRef.current = false
      setLigado(false)
      void contexto.current?.suspend()
      return
    }
    if (contexto.current === undefined) {
      const ctx = new AudioContext()
      const saida = ctx.createGain()
      saida.gain.value = volume
      saida.connect(ctx.destination)
      contexto.current = ctx
      ganho.current = saida
    }
    void contexto.current.resume()
    proximo.current = 0
    ligadoRef.current = true
    setErro(undefined)
    setLigado(true)
  }, [volume])

  const definirVolume = useCallback((novo: number) => {
    setVolume(novo)
    if (ganho.current !== undefined) ganho.current.gain.value = novo
  }, [])

  useEffect(
    () => () => {
      ligadoRef.current = false
      if (decodificador.current?.state === 'configured')
        decodificador.current.close()
      void contexto.current?.close()
    },
    [],
  )

  return { ligado, volume, erro, alternar, definirVolume, aoQuadro }
}

// --- Zoom digital ---------------------------------------------------------

const ZOOM_MAXIMO = 6
const PASSO_DO_ZOOM = 0.25

/**
 * Zoom digital sobre a imagem: roda do mouse ou botões, e arrastar para andar
 * pelo quadro. A câmera não tem zoom óptico que a DLL exponha — o SAFE_HOUSE
 * procurou, e o `ezoom`/`ozoom` do SDK eram campos de preset.
 *
 * O deslocamento é preso à borda: com zoom Z, a imagem é Z vezes maior que a
 * moldura, e andar além disso mostraria fundo preto.
 */
function useZoom(moldura: React.RefObject<HTMLDivElement | null>): {
  escala: number
  x: number
  y: number
  arrastando: boolean
  aproximar: () => void
  afastar: () => void
  reiniciar: () => void
  aoApertar: (evento: React.PointerEvent<HTMLDivElement>) => void
} {
  const [vista, setVista] = useState({ escala: 1, x: 0, y: 0 })
  const [arrastando, setArrastando] = useState(false)

  const aplicar = (escala: number): void => {
    setVista((atual) => {
      const nova = Math.max(1, Math.min(ZOOM_MAXIMO, escala))
      // Mantém o mesmo ponto no centro ao mudar a escala.
      const razao = nova / atual.escala
      return prenderNaBorda(
        moldura.current,
        nova,
        atual.x * razao,
        atual.y * razao,
      )
    })
  }

  useEffect(() => {
    const elemento = moldura.current
    if (elemento === null) return
    // Não passivo: o `onWheel` do React é passivo e não consegue impedir a
    // página de rolar junto com o zoom.
    const aoRolar = (evento: WheelEvent): void => {
      evento.preventDefault()
      setVista((atual) => {
        const nova = Math.max(
          1,
          Math.min(
            ZOOM_MAXIMO,
            atual.escala + (evento.deltaY < 0 ? PASSO_DO_ZOOM : -PASSO_DO_ZOOM),
          ),
        )
        const razao = nova / atual.escala
        return prenderNaBorda(
          moldura.current,
          nova,
          atual.x * razao,
          atual.y * razao,
        )
      })
    }
    elemento.addEventListener('wheel', aoRolar, { passive: false })
    return () => {
      elemento.removeEventListener('wheel', aoRolar)
    }
  }, [moldura])

  const aoApertar = (evento: React.PointerEvent<HTMLDivElement>): void => {
    if (vista.escala <= 1 || evento.button !== 0) return
    const inicioX = evento.clientX
    const inicioY = evento.clientY
    const de = { x: vista.x, y: vista.y }
    setArrastando(true)
    const aoMover = (movimento: PointerEvent): void => {
      setVista((atual) =>
        prenderNaBorda(
          moldura.current,
          atual.escala,
          de.x + movimento.clientX - inicioX,
          de.y + movimento.clientY - inicioY,
        ),
      )
    }
    const aoSoltar = (): void => {
      setArrastando(false)
      window.removeEventListener('pointermove', aoMover)
      window.removeEventListener('pointerup', aoSoltar)
    }
    window.addEventListener('pointermove', aoMover)
    window.addEventListener('pointerup', aoSoltar)
  }

  return {
    ...vista,
    arrastando,
    aproximar: () => {
      aplicar(vista.escala + PASSO_DO_ZOOM * 2)
    },
    afastar: () => {
      aplicar(vista.escala - PASSO_DO_ZOOM * 2)
    },
    reiniciar: () => {
      setVista({ escala: 1, x: 0, y: 0 })
    },
    aoApertar,
  }
}

/**
 * Deslocamento preso à borda: com zoom Z, a imagem é Z vezes maior que a
 * moldura, e andar além disso mostraria fundo preto.
 */
function prenderNaBorda(
  elemento: HTMLElement | null,
  escala: number,
  x: number,
  y: number,
): { escala: number; x: number; y: number } {
  const caixa = elemento?.getBoundingClientRect()
  const limiteX = caixa === undefined ? 0 : (caixa.width * (escala - 1)) / 2
  const limiteY = caixa === undefined ? 0 : (caixa.height * (escala - 1)) / 2
  return {
    escala,
    x: Math.max(-limiteX, Math.min(limiteX, x)),
    y: Math.max(-limiteY, Math.min(limiteY, y)),
  }
}

function Controle({
  rotulo,
  titulo,
  ativo = false,
  aoClicar,
}: {
  rotulo: string
  titulo: string
  ativo?: boolean
  aoClicar: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      title={titulo}
      aria-label={titulo}
      aria-pressed={ativo}
      onClick={aoClicar}
      className="rotulo-hud backdrop-blur-sm min-w-8 cursor-pointer border bg-background/70 px-2 py-1 transition-colors duration-150 hover:border-accent"
      style={{
        borderColor: ativo ? AZUL : 'var(--color-accent-dim)',
        color: ativo ? '#fff' : undefined,
        background: ativo ? AZUL : undefined,
      }}
    >
      {rotulo}
    </button>
  )
}

// --- Protocolo e desenho --------------------------------------------------

const QUADRO_CHAVE = 0x01
const AUDIO = 0x02

/** O azul do overlay — o mesmo da foto que vai pelo WhatsApp. */
const AZUL = '#2563eb'

interface EstadoDaCamera {
  tipo?: 'estado'
  fase: string
  mensagem?: string
  decodificador?: string | null
  codificador?: string | null
  modelo?: string | null
  resolucao?: string | null
  fps?: number
  inferenciaMs?: number
}

type EventoDaCamera =
  | (EstadoDaCamera & { tipo: 'estado' })
  | { tipo: 'pessoa'; confianca: number }
  | { tipo: 'pessoa_saiu'; duracaoS: number }

/** Coordenadas de 0 a 1; `c` é a confiança do YOLO. */
interface PessoaVista {
  x: number
  y: number
  w: number
  h: number
  c: number
  id: number | null
}

interface Cores {
  fonte: string
}

/** O canvas não lê `var(--...)`: a fonte do tema é resolvida uma vez. */
function lerCores(): Cores {
  const raiz = getComputedStyle(document.documentElement)
  return { fonte: raiz.getPropertyValue('--font-sans').trim() || 'sans-serif' }
}

function desenharPessoas(
  contexto: CanvasRenderingContext2D,
  pessoas: readonly PessoaVista[],
  largura: number,
  altura: number,
  cores: Cores,
): void {
  // Tudo proporcional à imagem: a 1080p um traço de 2px some quando o canvas
  // é reduzido para caber na camada.
  const escala = altura / 540
  contexto.lineWidth = 2.5 * escala
  const tamanho = Math.round(17 * escala)
  contexto.font = `600 ${String(tamanho)}px ${cores.fonte}`
  contexto.textBaseline = 'top'

  for (const pessoa of pessoas) {
    const x = pessoa.x * largura
    const y = pessoa.y * altura
    const w = pessoa.w * largura
    const h = pessoa.h * altura

    contexto.strokeStyle = AZUL
    contexto.strokeRect(x, y, w, h)

    const rotulo = `Pessoa ${String(Math.round(pessoa.c * 100))}%`
    const margem = 5 * escala
    const alturaDoRotulo = tamanho + margem * 2
    const larguraDoRotulo = contexto.measureText(rotulo).width + margem * 2
    // Acima da caixa; dentro dela quando a pessoa encosta no topo do quadro.
    const topo = y - alturaDoRotulo >= 0 ? y - alturaDoRotulo : y
    // Preso dentro da imagem: quem está na borda direita teria o rótulo cortado.
    const esquerda = Math.max(
      0,
      Math.min(x - contexto.lineWidth / 2, largura - larguraDoRotulo),
    )

    contexto.fillStyle = AZUL
    contexto.fillRect(esquerda, topo, larguraDoRotulo, alturaDoRotulo)
    contexto.fillStyle = '#ffffff'
    contexto.fillText(rotulo, esquerda + margem, topo + margem)
  }
}

/**
 * O `codec` que o `VideoDecoder` pede, lido do SPS do próprio quadro-chave.
 *
 * Lido em vez de fixo: o perfil e o nível dependem do codificador que a ponte
 * conseguiu abrir (NVENC, QSV, AMF ou, em último caso, x264).
 */
function codecDoSps(h264: Uint8Array): string | undefined {
  for (let i = 0; i + 7 < h264.length; i++) {
    const inicio =
      h264[i] === 0 && h264[i + 1] === 0 && h264[i + 2] === 1
        ? i + 3
        : undefined
    if (inicio === undefined) continue
    if (((h264[inicio] ?? 0) & 0x1f) !== 7) continue
    const hex = (valor: number | undefined): string =>
      (valor ?? 0).toString(16).padStart(2, '0')
    return `avc1.${hex(h264[inicio + 1])}${hex(h264[inicio + 2])}${hex(h264[inicio + 3])}`
  }
  return undefined
}
