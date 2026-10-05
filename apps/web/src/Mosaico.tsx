import type { CameraConfigurada, LimitesDeCameras } from '@zelo/contracts'
import { useEffect, useMemo, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'
import {
  AUDIO,
  QUADRO_CHAVE,
  codecDoSps,
  desenharPessoas,
  lerCores,
  type EstadoDaCamera,
  type EventoDaCamera,
  type PessoaVista,
} from './camera-quadro.js'
import {
  escolherAbertas,
  repartirDeteccao,
  type CameraDoMosaico,
} from './conta-do-mosaico.js'

/**
 * Todas as câmeras salvas ao mesmo tempo, cada uma num azulejo — pedido do
 * Jose em 2026-10-05.
 *
 * **Nada novo no caminho do vídeo.** Cada azulejo é um espectador comum do
 * mesmo socket `/camera?id=…` da tela de uma câmera só: a mesma sessão com a
 * ponte (uma por câmera, RTSP por TCP ou UDP, ou a DLL da Yoosee), a mesma
 * senha guardada na API, o mesmo quadro com as caixas do YOLO.
 *
 * **O teto é o do perfil de máquina.** Num cliente de perfil baixo o YOLO não
 * dá para todas: as que passam do teto abrem **só com o vídeo** (`deteccao=0`
 * — a ponte nem carrega o YOLO delas), e o botão de cada azulejo escolhe em
 * quais ele fica ligado. A câmera da vigilância contínua detecta sempre: o
 * mosaico não desliga a campainha de ninguém.
 */
export function Mosaico({
  cameras,
  limites,
  aoAbrir,
}: {
  cameras: readonly CameraConfigurada[]
  limites: LimitesDeCameras | undefined
  /** Clicar no nome: abre a câmera sozinha, com PTZ, som e zona. */
  aoAbrir: (id: string) => void
}): React.JSX.Element {
  // As escolhas do dono nesta visita, a mais recente na frente.
  const [pedidas, setPedidas] = useState<string[]>([])
  const [ligadas, setLigadas] = useState<string[]>([])
  const [desligadas, setDesligadas] = useState<string[]>([])

  const doMosaico = useMemo(
    () =>
      cameras.map((camera): CameraDoMosaico => ({
        id: camera.id,
        vigiada: camera.vigiada === true,
        principal: camera.ativa,
        reconhece:
          camera.vigiarPessoas !== false || camera.vigiarVeiculos !== false,
      })),
    [cameras],
  )
  const tetoDeVideo = limites?.video ?? null
  const tetoDeYolo = limites?.deteccao ?? null
  const abertas = escolherAbertas(doMosaico, tetoDeVideo, pedidas)
  const detectam = repartirDeteccao(
    doMosaico.filter((camera) => abertas.has(camera.id)),
    tetoDeYolo,
    ligadas,
    desligadas,
  )

  const alternarYolo = (id: string, ligar: boolean): void => {
    setLigadas((antes) => [
      ...(ligar ? [id] : []),
      ...antes.filter((outro) => outro !== id),
    ])
    setDesligadas((antes) => [
      ...(ligar ? [] : [id]),
      ...antes.filter((outro) => outro !== id),
    ])
  }

  const perfil = limites?.perfil ?? null
  const resumo = [
    perfil === null ? 'sem perfil de máquina escolhido' : `perfil ${perfil}`,
    tetoDeVideo === null
      ? `${String(cameras.length)} câmeras`
      : `vídeo em até ${String(tetoDeVideo)} de ${String(cameras.length)}`,
    tetoDeYolo === null
      ? 'YOLO sem teto'
      : `YOLO em ${String(detectam.size)} de ${String(tetoDeYolo)} que o perfil aguenta`,
  ].join(' · ')

  return (
    <div className="flex flex-col gap-2">
      <p className="rotulo-hud text-muted-foreground">{resumo}</p>
      <div
        className={`grid gap-2 ${
          cameras.length <= 1
            ? 'grid-cols-1'
            : cameras.length <= 4
              ? 'sm:grid-cols-2 grid-cols-1'
              : 'sm:grid-cols-2 xl:grid-cols-3 grid-cols-1'
        }`}
      >
        {cameras.map((camera) => {
          const doCadastro = doMosaico.find((item) => item.id === camera.id)
          if (!abertas.has(camera.id)) {
            return (
              <Pausada
                key={camera.id}
                nome={camera.nome}
                teto={tetoDeVideo ?? 0}
                aoAssistir={() => {
                  setPedidas((antes) => [
                    camera.id,
                    ...antes.filter((outro) => outro !== camera.id),
                  ])
                }}
              />
            )
          }
          return (
            <Azulejo
              key={camera.id}
              camera={camera}
              detectar={detectam.has(camera.id)}
              reconhece={doCadastro?.reconhece !== false}
              aoAlternarYolo={(ligar) => {
                alternarYolo(camera.id, ligar)
              }}
              aoAbrir={() => {
                aoAbrir(camera.id)
              }}
            />
          )
        })}
      </div>
    </div>
  )
}

/** A câmera que ficou de fora do teto de vídeo do perfil. */
function Pausada({
  nome,
  teto,
  aoAssistir,
}: {
  nome: string
  teto: number
  aoAssistir: () => void
}): React.JSX.Element {
  return (
    <div className="aspect-video flex flex-col items-center justify-center gap-2 border border-border bg-background px-4 text-center">
      <span className="rotulo-hud text-accent">{nome}</span>
      <p className="text-xs text-muted-foreground">
        Fora do ar aqui: o perfil desta máquina aguenta {String(teto)}{' '}
        {teto === 1 ? 'vídeo' : 'vídeos'} ao mesmo tempo.
      </p>
      <button
        type="button"
        onClick={aoAssistir}
        className="rotulo-hud cursor-pointer border border-accent-dim px-3 py-1.5 text-accent transition-colors duration-150 hover:border-accent"
      >
        assistir esta
      </button>
    </div>
  )
}

/**
 * Uma câmera do mosaico: o vídeo e as caixas, sem PTZ, som nem zona — isso é
 * da tela da câmera sozinha, a um clique no nome.
 */
function Azulejo({
  camera,
  detectar,
  reconhece,
  aoAlternarYolo,
  aoAbrir,
}: {
  camera: CameraConfigurada
  detectar: boolean
  /** O cadastro manda reconhecer algo nesta câmera. */
  reconhece: boolean
  aoAlternarYolo: (ligar: boolean) => void
  aoAbrir: () => void
}): React.JSX.Element {
  const tela = useRef<HTMLCanvasElement>(null)
  const socketRef = useRef<WebSocket | undefined>(undefined)
  const detectarRef = useRef(detectar)
  const [estado, setEstado] = useState<EstadoDaCamera>({
    fase: 'conectando',
    mensagem: 'abrindo…',
  })
  const [tentativa, setTentativa] = useState(0)

  // O botão do YOLO muda de ideia com o vídeo aberto: um recado no mesmo
  // socket, sem reabrir a câmera.
  useEffect(() => {
    detectarRef.current = detectar
    const socket = socketRef.current
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ tipo: 'deteccao', ligar: detectar }))
    }
  }, [detectar])

  useEffect(() => {
    const canvas = tela.current
    const contexto = canvas?.getContext('2d')
    if (canvas === null || !contexto || typeof VideoDecoder === 'undefined') {
      return
    }
    const cores = lerCores()
    const deteccoes = new Map<number, PessoaVista[]>()
    const leitor = new TextDecoder()
    let decodificador: VideoDecoder | undefined
    let encerrado = false

    const socket = new WebSocket(
      enderecoDoSocket(
        `/camera?id=${encodeURIComponent(camera.id)}&deteccao=${detectarRef.current ? '1' : '0'}`,
      ),
    )
    socket.binaryType = 'arraybuffer'
    socketRef.current = socket

    const pedirQuadroChave = (): void => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ tipo: 'quadro-chave' }))
      }
    }

    const desenhar = (quadro: VideoFrame): void => {
      const largura = quadro.displayWidth
      const altura = quadro.displayHeight
      if (canvas.width !== largura || canvas.height !== altura) {
        canvas.width = largura
        canvas.height = altura
      }
      contexto.drawImage(quadro, 0, 0, largura, altura)
      const daqui = deteccoes.get(quadro.timestamp) ?? []
      for (const instante of deteccoes.keys()) {
        if (instante <= quadro.timestamp) deteccoes.delete(instante)
      }
      desenharPessoas(contexto, daqui, largura, altura, cores)
    }

    const criarDecodificador = (codec: string): VideoDecoder => {
      const novo = new VideoDecoder({
        output: (quadro) => {
          if (!encerrado) desenhar(quadro)
          quadro.close()
        },
        error: () => {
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

    socket.onopen = () => {
      // O botão pode ter mudado enquanto o socket abria.
      socket.send(
        JSON.stringify({ tipo: 'deteccao', ligar: detectarRef.current }),
      )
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
      // O som é da tela da câmera sozinha: vários tocando juntos é barulho.
      if ((flags & AUDIO) !== 0) return
      const instante = visao.getUint32(1) * 1000 // ms → µs
      const tamanhoDoJson = visao.getUint16(5)
      const dado = bytes.subarray(7 + tamanhoDoJson)
      const chave = (flags & QUADRO_CHAVE) !== 0
      if (decodificador === undefined || decodificador.state === 'closed') {
        if (!chave) return
        const codec = codecDoSps(dado)
        if (codec === undefined) return
        decodificador = criarDecodificador(codec)
      }
      // Navegador ficando para trás: pula para o próximo quadro-chave.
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

    let religar: ReturnType<typeof setTimeout> | undefined
    socket.onclose = () => {
      if (encerrado) return
      setEstado({ fase: 'conectando', mensagem: 'reconectando…' })
      religar = setTimeout(() => {
        setTentativa((atual) => atual + 1)
      }, 2_000)
    }

    return () => {
      encerrado = true
      clearTimeout(religar)
      socketRef.current = undefined
      socket.close()
      if (decodificador !== undefined && decodificador.state !== 'closed') {
        decodificador.close()
      }
    }
  }, [camera.id, tentativa])

  const aoVivo = estado.fase === 'ao_vivo'
  // O que a ponte diz que está fazendo — e não só o que o botão pediu: outra
  // tela ou a vigilância podem manter o YOLO desta câmera ligado.
  const detectando =
    aoVivo && (estado.vigiaPessoas === true || estado.vigiaVeiculos === true)
  const vigiada = camera.vigiada === true

  return (
    <div className="aspect-video relative overflow-hidden border border-border bg-background">
      <canvas ref={tela} className="h-full w-full object-contain" />
      {!aoVivo && (
        // Fundo escuro: o último quadro fica no canvas enquanto reconecta, e o
        // recado por cima dele não se lia.
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/80 px-4 text-center">
          {estado.fase !== 'erro' && (
            <span
              aria-hidden
              className="animate-spin h-6 w-6 rounded-full border-2 border-accent-dim border-t-accent"
            />
          )}
          <p
            className={`text-xs ${estado.fase === 'erro' ? 'text-state-warn' : 'text-muted-foreground'}`}
          >
            {estado.mensagem ?? estado.fase}
          </p>
        </div>
      )}
      <div className="absolute inset-x-0 top-0 flex items-center gap-2 bg-background/70 px-2 py-1">
        <button
          type="button"
          onClick={aoAbrir}
          title="Abrir esta câmera sozinha — com PTZ, som e zona"
          className="rotulo-hud cursor-pointer truncate text-accent hover:underline"
        >
          {camera.nome}
          {camera.ativa ? ' •' : ''}
        </button>
        {aoVivo && (
          <span className="rotulo-hud text-muted-foreground" data-numerico>
            {estado.resolucao ?? ''}
            {estado.fps === undefined ? '' : ` · ${estado.fps.toFixed(0)} fps`}
          </span>
        )}
        <button
          type="button"
          disabled={vigiada || !reconhece}
          aria-pressed={detectar}
          onClick={() => {
            aoAlternarYolo(!detectar)
          }}
          title={
            vigiada
              ? 'Na vigilância contínua: o YOLO desta câmera fica sempre ligado'
              : !reconhece
                ? 'Reconhecimento desligado no cadastro — ligue em PESSOAS ou VEÍCULOS, na tela desta câmera'
                : detectar
                  ? 'Desligar o YOLO desta câmera: fica só o vídeo'
                  : 'Ligar o YOLO nesta câmera'
          }
          className={`rotulo-hud ml-auto shrink-0 border px-2 py-0.5 transition-colors duration-150 ${
            detectando
              ? 'border-accent bg-accent text-background'
              : 'border-accent-dim text-accent'
          } ${vigiada || !reconhece ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:border-accent'}`}
        >
          {vigiada
            ? 'yolo · vigilância'
            : detectando
              ? 'yolo ligado'
              : 'só vídeo'}
        </button>
      </div>
    </div>
  )
}
