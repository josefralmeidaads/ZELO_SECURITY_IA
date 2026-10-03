import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'
import { useCameras } from './use-cameras.js'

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
  // Os selos de cima — pessoas, o nome em cena, os veículos —, cada um com a
  // conexão de onde veio. Selo de outra conexão não aparece: trocar do
  // Quintal para a Entrada deixava o "Carro … identificado" na tela, porque
  // nenhum quadro da Entrada tinha carro para mandar apagá-lo (2026-10-02).
  const [selos, setSelos] = useState<{
    conexao: string
    pessoas: number
    nomeEmCena: string | undefined
    veiculos:
      | {
          quantos: number
          tipo: TipoDeVeiculo
          nome: string | undefined
          identificado: boolean
        }
      | undefined
  }>({ conexao: '', pessoas: 0, nomeEmCena: undefined, veiculos: undefined })
  const [semWebCodecs] = useState(() => typeof VideoDecoder === 'undefined')
  const som = useSom()
  const zoom = useZoom(moldura)
  const cameras = useCameras()
  const principal = cameras.estado?.cameras.find((camera) => camera.ativa)

  // Qual câmera esta tela assiste: a escolhida na aba, ou a principal. A
  // escolha guarda qual era a principal quando foi feita — se a principal
  // muda (por voz: "abra a câmera do quintal"), a tela vai junto.
  const [escolhida, setEscolhida] = useState<
    { id: string; principal: string | undefined } | undefined
  >()
  const alvoId =
    escolhida !== undefined && escolhida.principal === principal?.id
      ? escolhida.id
      : principal?.id
  const ativa = cameras.estado?.cameras.find((camera) => camera.id === alvoId)
  const carregouLista = cameras.estado !== undefined

  // Cada nova tentativa reabre o socket com a API: a queda (a API reiniciando
  // a cada arquivo salvo) se resolve sozinha em dois segundos.
  const [tentativa, setTentativa] = useState(0)
  const conexao = `${alvoId ?? ''}|${String(tentativa)}`
  const daqui = selos.conexao === conexao
  const pessoas = daqui ? selos.pessoas : 0
  const nomeEmCena = daqui ? selos.nomeEmCena : undefined
  const veiculos = daqui ? selos.veiculos : undefined

  /** O botão "reiniciar": a ponte fecha e reabre esta câmera. */
  const pedirAsCamerasReinicio = cameras.pedir
  const reiniciar = (): void => {
    pedirAsCamerasReinicio({
      tipo: 'reiniciar',
      ...(alvoId === undefined ? {} : { id: alvoId }),
    })
    setEstado({ fase: 'conectando', mensagem: 'reiniciando a câmera…' })
    setTentativa((atual) => atual + 1)
  }

  // A zona sendo desenhada: os cantos clicados, de 0 a 1. O laço de desenho
  // lê pelo ref — ele não re-renderiza o React a cada quadro.
  const [rascunho, setRascunho] = useState<[number, number][] | undefined>()
  const rascunhoRef = useRef(rascunho)
  // Qual zona: a da campainha (âmbar) ou a de invasão (vermelha, sirene).
  const [tipoDaZona, setTipoDaZona] = useState<TipoDeZona>('porta')
  const tipoDaZonaRef = useRef(tipoDaZona)
  // Como desenhar (2026-10-02): **retas** — cada clique é um canto, e a
  // linha reta acompanha o mouse até o próximo, para ver o que vai sair antes
  // de clicar — ou **retângulo**, arrastando.
  const [ferramenta, setFerramenta] = useState<Ferramenta>('retas')
  // Onde o mouse está, para a reta de prévia; e onde o arraste começou.
  const cursorRef = useRef<[number, number] | undefined>(undefined)
  const arrasteRef = useRef<[number, number] | undefined>(undefined)
  useEffect(() => {
    rascunhoRef.current = rascunho
    tipoDaZonaRef.current = tipoDaZona
    if (rascunho === undefined) cursorRef.current = undefined
  }, [rascunho, tipoDaZona])

  const pedirAsCameras = cameras.pedir
  const salvarZona = (pontos: readonly [number, number][]): void => {
    if (ativa === undefined) return
    pedirAsCameras({
      tipo: 'zona',
      id: ativa.id,
      qual: tipoDaZona,
      zonaDaPorta: pontos
        .map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`)
        .join(';'),
    })
    setRascunho(undefined)
  }

  const mover = useCallback((direcao: Direcao) => {
    const socket = socketRef.current
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ tipo: 'ptz', direcao }))
    }
  }, [])
  const segurada = usePtz(mover)

  const seguindo = estado.seguindo === true
  const alternarSeguir = useCallback(() => {
    const socket = socketRef.current
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ tipo: 'seguir', ligar: !seguindo }))
    }
  }, [seguindo])

  const aoAudio = som.aoQuadro

  useEffect(() => {
    const canvas = tela.current
    const contexto = canvas?.getContext('2d')
    if (canvas === null || !contexto || semWebCodecs) return
    // Espera saber qual câmera abrir: conectar antes e trocar logo depois
    // custaria uma sessão inteira com a câmera errada.
    if (!carregouLista) return

    const cores = lerCores()
    const deteccoes = new Map<number, PessoaVista[]>()
    const leitor = new TextDecoder()
    let decodificador: VideoDecoder | undefined
    let vistas = 0
    let veiculosVistos = ''
    let nomeVisto: string | undefined
    let encerrado = false
    // Os selos desta conexão: os de antes ficam escondidos pela `conexao`.
    const minha = `${alvoId ?? ''}|${String(tentativa)}`
    const vazios: typeof selos = {
      conexao: minha,
      pessoas: 0,
      nomeEmCena: undefined,
      veiculos: undefined,
    }
    const mudarSelos = (
      mudanca: Partial<Omit<typeof selos, 'conexao'>>,
    ): void => {
      setSelos((atual) => ({
        ...(atual.conexao === minha ? atual : vazios),
        ...mudanca,
        conexao: minha,
      }))
    }
    // A zona da porta e se a câmera está na posição dela — chegam no `estado`.
    let zona: readonly (readonly number[])[] | null = null
    let zonaDeInvasao: readonly (readonly number[])[] | null = null
    let zonaNoLugar: boolean | null = null
    let deslocamento: readonly number[] = [0, 0]

    const socket = new WebSocket(
      enderecoDoSocket(
        alvoId === undefined
          ? '/camera'
          : `/camera?id=${encodeURIComponent(alvoId)}`,
      ),
    )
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
      const emEdicao = rascunhoRef.current
      if (emEdicao !== undefined) {
        desenharZona(contexto, emEdicao, largura, altura, cores, {
          tipo: tipoDaZonaRef.current,
          rascunho: true,
          cursor: cursorRef.current,
        })
      } else if (zonaNoLugar !== false) {
        // Presa ao chão: acompanha o pequeno desvio do motor. Com a câmera
        // girada (`zonaNoLugar` falso), não aparece — e a campainha cala.
        const [dx = 0, dy = 0] = deslocamento
        const noChao = (pontos: readonly (readonly number[])[]) =>
          pontos.map(([x = 0, y = 0]) => [x + dx, y + dy])
        if (zona !== null) {
          desenharZona(contexto, noChao(zona), largura, altura, cores, {
            tipo: 'porta',
          })
        }
        if (zonaDeInvasao !== null) {
          desenharZona(
            contexto,
            noChao(zonaDeInvasao),
            largura,
            altura,
            cores,
            {
              tipo: 'invasao',
            },
          )
        }
      }
      desenharPessoas(contexto, daqui, largura, altura, cores)

      const soPessoas = daqui.filter((caixa) => caixa.k === undefined)
      if (soPessoas.length !== vistas) {
        vistas = soPessoas.length
        mudarSelos({ pessoas: vistas })
      }
      const carros = daqui.filter((caixa) => caixa.k !== undefined)
      const primeiro = carros[0]
      const resumo =
        primeiro === undefined
          ? ''
          : `${String(carros.length)}|${primeiro.k ?? ''}|${primeiro.n ?? ''}|${primeiro.p ?? ''}`
      if (resumo !== veiculosVistos) {
        veiculosVistos = resumo
        mudarSelos({
          veiculos:
            primeiro?.k === undefined
              ? undefined
              : {
                  quantos: carros.length,
                  tipo: primeiro.k,
                  nome:
                    primeiro.p === undefined
                      ? undefined
                      : [primeiro.n ?? primeiro.m, primeiro.p]
                          .filter(Boolean)
                          .join(' · '),
                  identificado: primeiro.p !== undefined,
                },
        })
      }
      const nome = soPessoas.find((pessoa) => pessoa.n !== undefined)?.n
      if (nome !== nomeVisto) {
        nomeVisto = nome
        mudarSelos({ nomeEmCena: nome })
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
        if (evento.tipo === 'estado') {
          zona = evento.zonaDaPorta ?? null
          zonaDeInvasao = evento.zonaDeInvasao ?? null
          zonaNoLugar = evento.zonaNoLugar ?? null
          deslocamento = evento.zonaDeslocamento ?? [0, 0]
          setEstado(evento)
        }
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

    let religar: ReturnType<typeof setTimeout> | undefined
    socket.onclose = () => {
      if (encerrado) return
      setEstado({
        fase: 'conectando',
        mensagem: 'a conexão com a API caiu — reconectando…',
      })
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
  }, [semWebCodecs, aoAudio, alvoId, carregouLista, tentativa])

  const aoVivo = estado.fase === 'ao_vivo'

  // O que esta câmera vigia: pessoas, veículos, os dois ou nenhum.
  const vigiaPessoas = ativa?.vigiarPessoas !== false
  const vigiaVeiculos = ativa?.vigiarVeiculos !== false
  const vigiar = (pessoasLigadas: boolean, veiculosLigados: boolean): void => {
    if (ativa === undefined) return
    pedirAsCameras({
      tipo: 'alvos',
      id: ativa.id,
      pessoas: pessoasLigadas,
      veiculos: veiculosLigados,
    })
  }

  const lista = cameras.estado?.cameras ?? []

  return (
    <div className="flex flex-col gap-2">
      {lista.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5" role="tablist">
          {lista.map((camera) => (
            <button
              key={camera.id}
              type="button"
              role="tab"
              aria-selected={camera.id === alvoId}
              onClick={() => {
                setEscolhida({ id: camera.id, principal: principal?.id })
              }}
              className={`rotulo-hud cursor-pointer border px-3 py-1.5 transition-colors duration-150 ${
                camera.id === alvoId
                  ? 'border-accent bg-accent text-background'
                  : 'border-accent-dim text-accent hover:border-accent'
              }`}
              title={
                camera.ativa
                  ? 'Principal: a voz move esta'
                  : 'Assistir esta câmera'
              }
            >
              {camera.nome}
              {camera.ativa ? ' •' : ''}
            </button>
          ))}
        </div>
      )}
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
          className="relative h-full w-full"
          style={{
            transform: `translate(${String(zoom.x)}px, ${String(zoom.y)}px) scale(${String(zoom.escala)})`,
            transition: zoom.arrastando ? 'none' : 'transform 120ms ease-out',
          }}
        >
          <canvas ref={tela} className="h-full w-full object-contain" />
          {rascunho !== undefined && (
            // Dentro do mesmo transform do vídeo: com zoom, o clique continua
            // caindo no ponto certo da imagem.
            <div
              className="absolute inset-0 cursor-crosshair"
              onPointerDown={(evento) => {
                evento.stopPropagation()
                const ponto = pontoNaImagem(evento)
                if (ferramenta === 'retangulo') {
                  evento.currentTarget.setPointerCapture(evento.pointerId)
                  arrasteRef.current = ponto
                  setRascunho(retangulo(ponto, ponto))
                  return
                }
                setRascunho((atual) => {
                  const pontos = atual ?? []
                  // Clicar de novo no primeiro canto fecha a zona.
                  const primeiro = pontos[0]
                  if (
                    pontos.length >= 3 &&
                    primeiro !== undefined &&
                    Math.hypot(ponto[0] - primeiro[0], ponto[1] - primeiro[1]) <
                      FECHAR_NO_PRIMEIRO
                  ) {
                    return pontos
                  }
                  return [...pontos, ponto]
                })
              }}
              onPointerMove={(evento) => {
                const ponto = pontoNaImagem(evento)
                cursorRef.current = ponto
                const inicio = arrasteRef.current
                if (ferramenta === 'retangulo' && inicio !== undefined) {
                  setRascunho(retangulo(inicio, ponto))
                }
              }}
              onPointerUp={() => {
                arrasteRef.current = undefined
              }}
              onPointerLeave={() => {
                cursorRef.current = undefined
              }}
            />
          )}
        </div>

        {rascunho !== undefined && (
          <div
            className="absolute bottom-3 left-1/2 flex -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 bg-background/85 px-3 py-2"
            onPointerDown={(evento) => {
              evento.stopPropagation()
            }}
          >
            <Controle
              rotulo="campainha"
              titulo="Zona da campainha (âmbar): quem pisa toca a campainha"
              ativo={tipoDaZona === 'porta'}
              aoClicar={() => {
                setTipoDaZona('porta')
              }}
            />
            <Controle
              rotulo="invasão"
              titulo="Zona de invasão (vermelha): quem pisa dispara a sirene"
              ativo={tipoDaZona === 'invasao'}
              aoClicar={() => {
                setTipoDaZona('invasao')
              }}
            />
            <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
            <Controle
              rotulo="retas"
              titulo="Clique cada canto: a reta acompanha o mouse até o próximo"
              ativo={ferramenta === 'retas'}
              aoClicar={() => {
                setFerramenta('retas')
                setRascunho([])
              }}
            />
            <Controle
              rotulo="retângulo"
              titulo="Arraste para desenhar um retângulo"
              ativo={ferramenta === 'retangulo'}
              aoClicar={() => {
                setFerramenta('retangulo')
                setRascunho([])
              }}
            />
            <span className="text-xs">
              {ferramenta === 'retangulo'
                ? 'Arraste sobre o vídeo'
                : 'Clique os cantos; clicar no primeiro fecha'}
              {ativa === undefined ? '' : ` · ${ativa.nome}`} ·{' '}
              {rascunho.length} {rascunho.length === 1 ? 'ponto' : 'pontos'}
            </span>
            <Controle
              rotulo="desfazer"
              titulo="Tirar o último ponto"
              aoClicar={() => {
                setRascunho((atual) => atual?.slice(0, -1))
              }}
            />
            <Controle
              rotulo="salvar"
              titulo={
                rascunho.length < 3
                  ? 'Precisa de 3 pontos ou mais'
                  : 'Salvar e aplicar agora'
              }
              aoClicar={() => {
                if (rascunho.length >= 3) salvarZona(rascunho)
              }}
            />
            <Controle
              rotulo="apagar"
              titulo={
                tipoDaZona === 'invasao'
                  ? 'Apagar a zona de invasão desta câmera'
                  : 'Apagar a zona da porta desta câmera'
              }
              aoClicar={() => {
                salvarZona([])
              }}
            />
            <Controle
              rotulo="apagar todas"
              titulo="Apagar a zona da porta e a de invasão desta câmera"
              aoClicar={() => {
                if (ativa === undefined) return
                pedirAsCameras({
                  tipo: 'zona',
                  id: ativa.id,
                  qual: 'todas',
                  zonaDaPorta: '',
                })
                setRascunho(undefined)
              }}
            />
            <Controle
              rotulo="cancelar"
              titulo="Sair sem mudar a zona"
              aoClicar={() => {
                setRascunho(undefined)
              }}
            />
          </div>
        )}

        {!aoVivo &&
          (semWebCodecs ? (
            <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground">
              Este navegador não tem WebCodecs. Abra o painel por localhost ou
              por HTTPS.
            </p>
          ) : (
            <Carregando
              key={tentativa}
              fase={estado.fase}
              mensagem={estado.mensagem}
              aoReiniciar={reiniciar}
            />
          ))}

        {pessoas > 0 && (
          <span
            className="font-semibold text-white absolute top-3 left-3 px-3 py-1.5 text-base"
            style={{ background: AZUL }}
            aria-live="assertive"
          >
            {nomeEmCena !== undefined
              ? `${nomeEmCena} identificado`
              : pessoas === 1
                ? 'Pessoa identificada'
                : `${String(pessoas)} pessoas identificadas`}
          </span>
        )}

        {veiculos !== undefined && (
          <span
            className="font-semibold absolute left-3 px-3 py-1.5 text-base"
            style={{
              background: veiculos.identificado ? VERDE : '#ffffff',
              color: veiculos.identificado ? '#ffffff' : '#111827',
              top: pessoas > 0 ? '3.25rem' : '0.75rem',
            }}
            aria-live="assertive"
          >
            {veiculos.quantos > 1
              ? `${String(veiculos.quantos)} veículos identificados`
              : `${ROTULO_DO_VEICULO[veiculos.tipo]}${veiculos.nome === undefined ? '' : ` ${veiculos.nome}`} ${veiculos.tipo === 'moto' ? 'identificada' : 'identificado'}`}
          </span>
        )}

        {estado.zonaNoLugar === false && (
          <span
            className="rotulo-hud absolute top-3 left-1/2 -translate-x-1/2 bg-background/85 px-2 py-1 text-state-warn"
            aria-live="polite"
          >
            câmera fora da posição da zona · a campainha volta quando ela voltar
          </span>
        )}

        {seguindo && (
          <span
            className="rotulo-hud text-white absolute bottom-3 left-3 px-2 py-1"
            style={{ background: AZUL }}
          >
            seguindo a pessoa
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
            rotulo="reiniciar"
            titulo="Fechar e reabrir esta câmera na ponte — para imagem travada ou que não abre"
            aoClicar={reiniciar}
          />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <Controle
            rotulo="pessoas"
            titulo={
              vigiaPessoas
                ? 'Parar de reconhecer pessoas nesta câmera'
                : 'Reconhecer pessoas nesta câmera'
            }
            ativo={vigiaPessoas}
            aoClicar={() => {
              vigiar(!vigiaPessoas, vigiaVeiculos)
            }}
          />
          <Controle
            rotulo="veículos"
            titulo={
              vigiaVeiculos
                ? 'Parar de reconhecer veículos nesta câmera'
                : 'Reconhecer carros e motos nesta câmera, com a placa'
            }
            ativo={vigiaVeiculos}
            aoClicar={() => {
              vigiar(vigiaPessoas, !vigiaVeiculos)
            }}
          />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <Controle
            rotulo="zona"
            titulo="Desenhar uma zona: a da campainha (âmbar) ou a de invasão (vermelha, sirene)"
            ativo={rascunho !== undefined}
            aoClicar={() => {
              setRascunho((atual) => (atual === undefined ? [] : undefined))
            }}
          />
          {/* Cada zona desenhada liga e desliga sem perder o desenho: vigiar
              só a porta, só a invasão, ou as duas (2026-10-02). */}
          {(['porta', 'invasao'] as const).map((qual) => {
            const desenho =
              qual === 'porta' ? ativa?.zonaDaPorta : ativa?.zonaDeInvasao
            if (
              ativa === undefined ||
              desenho === undefined ||
              desenho === ''
            ) {
              return null
            }
            const ligada =
              qual === 'porta'
                ? ativa.zonaDaPortaDesligada !== true
                : ativa.zonaDeInvasaoDesligada !== true
            const nome = qual === 'porta' ? 'porta' : 'invasão'
            return (
              <Controle
                key={qual}
                rotulo={nome}
                titulo={
                  ligada
                    ? `Desligar a zona ${qual === 'porta' ? 'da porta' : 'de invasão'} (o desenho fica salvo)`
                    : `Ligar a zona ${qual === 'porta' ? 'da porta' : 'de invasão'}`
                }
                ativo={ligada}
                aoClicar={() => {
                  pedirAsCameras({
                    tipo: 'zonaLigada',
                    id: ativa.id,
                    qual,
                    ligada: !ligada,
                  })
                }}
              />
            )
          })}
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <Controle
            rotulo="seguir"
            titulo={
              seguindo
                ? 'Parar de seguir a pessoa'
                : 'Girar a câmera para manter a pessoa no centro'
            }
            ativo={seguindo}
            aoClicar={alternarSeguir}
          />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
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
            {estado.modelo} ·{' '}
            {[
              ...(estado.vigiaPessoas === false ? [] : ['pessoas']),
              ...(estado.vigiaVeiculos === false ? [] : ['veículos']),
            ].join(' e ') || 'sem reconhecimento'}
            {estado.leitorDePlacas === 'erro' ? ' (placa indisponível)' : ''}
            {estado.inferenciaMs
              ? ` · ${estado.inferenciaMs.toFixed(0)}ms`
              : ''}
            {aoVivo && estado.deteccoesPorSegundo !== undefined
              ? ` · ${estado.deteccoesPorSegundo.toFixed(1)} detecções/s`
              : ''}
            {estado.yoloNa != null ? ` na ${estado.yoloNa}` : ''}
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

/**
 * O verde do nome: a caixa azul diz que é **uma pessoa** (YOLO); o rótulo
 * verde diz **quem** (o reconhecimento). Cores diferentes porque são certezas
 * de origens diferentes.
 */
const VERDE = '#16a34a'

/** A zona da porta: âmbar, para não se confundir com a caixa de pessoa. */
const AMBAR = '#f59e0b'

/** A zona de invasão: vermelha — é a da sirene. */
const VERMELHO = '#dc2626'

type TipoDeZona = 'porta' | 'invasao'
type Ferramenta = 'retas' | 'retangulo'

/** Distância (de 0 a 1) do primeiro canto em que o clique fecha a zona. */
const FECHAR_NO_PRIMEIRO = 0.02

/** O ponto do evento em coordenadas de 0 a 1 da imagem. */
function pontoNaImagem(
  evento: React.PointerEvent<HTMLElement>,
): [number, number] {
  const caixa = evento.currentTarget.getBoundingClientRect()
  const x = (evento.clientX - caixa.left) / caixa.width
  const y = (evento.clientY - caixa.top) / caixa.height
  return [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]
}

/** Os quatro cantos do retângulo entre dois pontos. */
function retangulo(
  [x1, y1]: [number, number],
  [x2, y2]: [number, number],
): [number, number][] {
  return [
    [x1, y1],
    [x2, y1],
    [x2, y2],
    [x1, y2],
  ]
}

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
  /** Detecções por segundo de verdade, nos últimos 3 s — o perfil à vista. */
  deteccoesPorSegundo?: number
  /** Onde o YOLO roda: `placa` ou `processador`. */
  yoloNa?: string | null
  seguindo?: boolean
  /** O chão da porta, em pontos de 0 a 1 — ou nada. */
  zonaDaPorta?: number[][] | null
  /** A zona de invasão — a sirene. */
  zonaDeInvasao?: number[][] | null
  /** A câmera está onde a zona foi desenhada? `null`: ainda sem referência. */
  zonaNoLugar?: boolean | null
  /** Quanto a cena andou desde o desenho, de 0 a 1 — a zona acompanha. */
  zonaDeslocamento?: number[]
  vigiaPessoas?: boolean
  vigiaVeiculos?: boolean
  /** O OCR da placa: `null` antes do primeiro veículo. */
  leitorDePlacas?: 'pronto' | 'erro' | null
}

type TipoDeVeiculo = 'carro' | 'moto' | 'veiculo'

const ROTULO_DO_VEICULO: Record<TipoDeVeiculo, string> = {
  carro: 'Carro',
  moto: 'Moto',
  veiculo: 'Veículo',
}

type EventoDaCamera =
  | (EstadoDaCamera & { tipo: 'estado' })
  | { tipo: 'pessoa'; confianca: number }
  | { tipo: 'pessoa_saiu'; duracaoS: number }
  | { tipo: 'seguindo'; ligado: boolean; motivo?: string }

/**
 * Coordenadas de 0 a 1; `c` é a confiança do YOLO. `n` e `s` só existem
 * quando a API reconheceu a pessoa desta trilha: o nome e a semelhança.
 */
interface PessoaVista {
  x: number
  y: number
  w: number
  h: number
  c: number
  id: number | null
  n?: string
  s?: number
  /** Veículo: o tipo. Ausente, é pessoa. */
  k?: TipoDeVeiculo
  /** Veículo: a placa lida com certeza — com ela, o veículo está identificado. */
  p?: string
  /** Veículo: marca e modelo da consulta, ano, cor. */
  m?: string
  a?: string
  o?: string
  /** Veículo: situação, só quando uma fonte disse. */
  r?: 'regular' | 'irregular'
}

interface Cores {
  fonte: string
}

/** O canvas não lê `var(--...)`: a fonte do tema é resolvida uma vez. */
function lerCores(): Cores {
  const raiz = getComputedStyle(document.documentElement)
  return { fonte: raiz.getPropertyValue('--font-sans').trim() || 'sans-serif' }
}

/**
 * Enquanto a câmera não aparece: o que está acontecendo e há quanto tempo.
 *
 * Pedido do Jose em 2026-10-01, com a tela parada em "conectando": sem o
 * tempo e a etapa, não dá para saber se está vindo ou se travou. A ponte
 * manda cada etapa (conta Yoosee, procura da câmera, RTSP, primeiro quadro)
 * e desiste sozinha em 45s, dizendo o provável motivo.
 */
function Carregando({
  fase,
  mensagem,
  aoReiniciar,
}: {
  fase: string
  mensagem: string | undefined
  aoReiniciar: () => void
}): React.JSX.Element {
  const [inicio] = useState(() => Date.now())
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => {
    const relogio = setInterval(() => {
      setAgora(Date.now())
    }, 1_000)
    return () => {
      clearInterval(relogio)
    }
  }, [])
  const segundos = Math.floor((agora - inicio) / 1_000)
  const erro = fase === 'erro'

  return (
    <div
      className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center"
      role="status"
      aria-live="polite"
    >
      {erro ? (
        <span className="rotulo-hud text-state-error">não abriu</span>
      ) : (
        <span
          className="animate-spin h-8 w-8 rounded-full border-2 border-accent-dim border-t-accent"
          aria-hidden="true"
        />
      )}
      <p
        className={`max-w-xl text-sm ${erro ? 'text-state-error' : 'text-foreground'}`}
      >
        {mensagem ?? 'conectando…'}
      </p>
      <p className="rotulo-hud" data-numerico>
        {erro
          ? 'tentando de novo em instantes…'
          : `há ${String(segundos)}s · costuma abrir em 3 a 8s`}
      </p>
      {!erro && segundos >= 20 && (
        <p className="max-w-md text-xs text-muted-foreground">
          Está demorando. Confira se a câmera aparece online no app dela; aos
          45s o Zelo desiste e diz o motivo provável.
        </p>
      )}
      {(erro || segundos >= 20) && (
        <>
          <button
            type="button"
            onClick={aoReiniciar}
            className="rotulo-hud cursor-pointer border border-accent px-4 py-2 text-accent transition-colors duration-150 hover:bg-accent hover:text-background"
          >
            reiniciar a câmera
          </button>
          <p className="max-w-md text-xs text-muted-foreground">
            Ou diga: "Ei Zelo, reinicie as câmeras" — ele reinicia todas e diz
            como cada uma ficou. Fora do ar por mais de um minuto, o Zelo avisa
            no celular, e tocar no aviso reinicia.
          </p>
        </>
      )}
    </div>
  )
}

/**
 * A zona da porta, tracejada: quem pisa nela vindo da rua toca a campainha.
 *
 * Desenhada para o dono conferir se ela ainda cai na grade — só vale com a
 * câmera na posição de sempre, e girar o PTZ a tira do lugar.
 */
function desenharZona(
  contexto: CanvasRenderingContext2D,
  zona: readonly (readonly number[])[],
  largura: number,
  altura: number,
  cores: Cores,
  {
    tipo,
    rascunho = false,
    cursor,
  }: {
    tipo: TipoDeZona
    rascunho?: boolean
    /** Onde o mouse está: a reta de prévia até o próximo canto. */
    cursor?: readonly [number, number] | undefined
  },
): void {
  const escala = altura / 540
  const cor = tipo === 'invasao' ? VERMELHO : AMBAR
  contexto.save()
  contexto.strokeStyle = cor
  contexto.fillStyle = cor
  contexto.lineWidth = (rascunho ? 3 : 2) * escala
  contexto.setLineDash(rascunho ? [] : [8 * escala, 6 * escala])
  contexto.beginPath()
  zona.forEach(([x = 0, y = 0], indice) => {
    if (indice === 0) contexto.moveTo(x * largura, y * altura)
    else contexto.lineTo(x * largura, y * altura)
  })
  if (!rascunho || zona.length >= 3) contexto.closePath()
  contexto.stroke()
  if (!rascunho && tipo === 'invasao') {
    // Um véu vermelho por dentro: a de invasão se vê de longe.
    contexto.globalAlpha = 0.12
    contexto.fill()
    contexto.globalAlpha = 1
  }
  const ultimo = zona.at(-1)
  if (rascunho && cursor !== undefined && ultimo !== undefined) {
    // A reta que o próximo clique vai fazer, e a que fecharia a zona.
    const [ux = 0, uy = 0] = ultimo
    const [px = 0, py = 0] = zona[0] ?? ultimo
    contexto.setLineDash([4 * escala, 4 * escala])
    contexto.beginPath()
    contexto.moveTo(ux * largura, uy * altura)
    contexto.lineTo(cursor[0] * largura, cursor[1] * altura)
    if (zona.length >= 2) contexto.lineTo(px * largura, py * altura)
    contexto.stroke()
    contexto.setLineDash([])
  }
  if (rascunho) {
    // Os cantos, para ver onde cada clique caiu.
    for (const [x = 0, y = 0] of zona) {
      contexto.fillRect(
        x * largura - 5 * escala,
        y * altura - 5 * escala,
        10 * escala,
        10 * escala,
      )
    }
    contexto.restore()
    return
  }

  const [x = 0, y = 0] = zona[0] ?? []
  contexto.setLineDash([])
  contexto.fillStyle = cor
  contexto.font = `600 ${String(Math.round(13 * escala))}px ${cores.fonte}`
  contexto.textBaseline = 'bottom'
  contexto.fillText(
    tipo === 'invasao' ? 'invasão' : 'porta',
    x * largura + 4 * escala,
    y * altura - 3 * escala,
  )
  contexto.restore()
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
    if (pessoa.k !== undefined) {
      desenharVeiculo(contexto, pessoa, pessoa.k, largura, altura, escala)
      contexto.font = `600 ${String(tamanho)}px ${cores.fonte}`
      contexto.lineWidth = 2.5 * escala
      continue
    }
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

    if (pessoa.n !== undefined) {
      // Embaixo da caixa, nos pés: em cima já está o "Pessoa NN%".
      const nome = `${pessoa.n} ${String(Math.round((pessoa.s ?? 0) * 100))}%`
      const larguraDoNome = contexto.measureText(nome).width + margem * 2
      const baixo = Math.min(y + h, altura - alturaDoRotulo)
      const esquerdaDoNome = Math.max(
        0,
        Math.min(x - contexto.lineWidth / 2, largura - larguraDoNome),
      )
      contexto.fillStyle = VERDE
      contexto.fillRect(esquerdaDoNome, baixo, larguraDoNome, alturaDoRotulo)
      contexto.fillStyle = '#ffffff'
      contexto.fillText(nome, esquerdaDoNome + margem, baixo + margem)
    }
  }
}

/**
 * O veículo, pedido do Jose em 2026-10-02: caixa **branca** enquanto a placa
 * não foi lida com certeza, **verde** quando foi — e, identificado, um cartão
 * com tipo e placa, o nome que o dono deu, modelo e ano, cor e a situação.
 *
 * A situação é verde ("regular") ou vermelha ("irregular") só quando uma
 * fonte disse; a consulta gratuita não diz, e aí ela aparece em âmbar como
 * "situação não consultada" — nunca verde por omissão.
 */
function desenharVeiculo(
  contexto: CanvasRenderingContext2D,
  veiculo: PessoaVista,
  tipo: TipoDeVeiculo,
  largura: number,
  altura: number,
  escala: number,
): void {
  const x = veiculo.x * largura
  const y = veiculo.y * altura
  const w = veiculo.w * largura
  const h = veiculo.h * altura
  const identificado = veiculo.p !== undefined
  const cor = identificado ? VERDE : '#ffffff'
  const corDoTexto = identificado ? '#ffffff' : '#111827'

  contexto.lineWidth = (identificado ? 3.5 : 2.5) * escala
  contexto.strokeStyle = cor
  contexto.strokeRect(x, y, w, h)

  // Em cima: "Carro 98%", ou "Carro · HEO2C84" quando identificado.
  const tamanho = Math.round(17 * escala)
  contexto.font = `700 ${String(tamanho)}px ${lerCores().fonte}`
  const margem = 5 * escala
  const topoDoTitulo = identificado
    ? `${ROTULO_DO_VEICULO[tipo]} · ${veiculo.p ?? ''}`
    : `${ROTULO_DO_VEICULO[tipo]} ${String(Math.round(veiculo.c * 100))}%`
  const alturaDoRotulo = tamanho + margem * 2
  const larguraDoRotulo = contexto.measureText(topoDoTitulo).width + margem * 2
  const topo = y - alturaDoRotulo >= 0 ? y - alturaDoRotulo : y
  const esquerda = Math.max(
    0,
    Math.min(x - contexto.lineWidth / 2, largura - larguraDoRotulo),
  )
  contexto.fillStyle = cor
  contexto.fillRect(esquerda, topo, larguraDoRotulo, alturaDoRotulo)
  contexto.fillStyle = corDoTexto
  contexto.fillText(topoDoTitulo, esquerda + margem, topo + margem)
  if (!identificado) return

  // O cartão, dentro da caixa, no canto de baixo: nome, modelo e ano, cor,
  // situação. Fundo escuro para ler sobre qualquer lataria.
  const linhas: { texto: string; cor: string; negrito?: boolean }[] = []
  if (veiculo.n !== undefined) {
    linhas.push({ texto: veiculo.n, cor: '#ffffff', negrito: true })
  }
  const modelo = [veiculo.m, veiculo.a].filter(Boolean).join(' · ')
  if (modelo !== '') linhas.push({ texto: modelo, cor: '#e5e7eb' })
  if (veiculo.o !== undefined) {
    linhas.push({ texto: `cor ${veiculo.o}`, cor: '#e5e7eb' })
  }
  linhas.push(
    veiculo.r === 'regular'
      ? { texto: '● Regular', cor: '#4ade80', negrito: true }
      : veiculo.r === 'irregular'
        ? { texto: '● Irregular', cor: '#f87171', negrito: true }
        : { texto: '● situação não consultada', cor: AMBAR },
  )

  const tamanhoDoCartao = Math.round(15 * escala)
  const entrelinha = tamanhoDoCartao * 1.35
  const fonte = lerCores().fonte
  let maior = 0
  for (const linha of linhas) {
    contexto.font = `${linha.negrito === true ? '700' : '500'} ${String(tamanhoDoCartao)}px ${fonte}`
    maior = Math.max(maior, contexto.measureText(linha.texto).width)
  }
  const larguraDoCartao = maior + margem * 4
  const alturaDoCartao = linhas.length * entrelinha + margem * 2
  const cartaoX = Math.max(
    0,
    Math.min(x + contexto.lineWidth, largura - larguraDoCartao),
  )
  const cartaoY = Math.min(
    altura - alturaDoCartao,
    Math.max(0, y + h - alturaDoCartao - contexto.lineWidth),
  )
  contexto.fillStyle = 'rgba(3, 7, 18, 0.78)'
  contexto.fillRect(cartaoX, cartaoY, larguraDoCartao, alturaDoCartao)
  contexto.fillStyle = cor
  contexto.fillRect(cartaoX, cartaoY, 4 * escala, alturaDoCartao)
  linhas.forEach((linha, indice) => {
    contexto.font = `${linha.negrito === true ? '700' : '500'} ${String(tamanhoDoCartao)}px ${fonte}`
    contexto.fillStyle = linha.cor
    contexto.fillText(
      linha.texto,
      cartaoX + margem * 2.5,
      cartaoY + margem + indice * entrelinha,
    )
  })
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
