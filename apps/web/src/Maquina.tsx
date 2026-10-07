import {
  EventoDaMaquinaSchema,
  type EventoDaMaquina,
  type LimitesDoPerfil,
  type MaquinaEmulada,
  type PedidoDaMaquina,
  type PerfilDeMaquina,
  type VideoNa,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'
import { Botao } from './Notificacoes.js'

type Estado = Extract<EventoDaMaquina, { tipo: 'estado' }>

const ROTULO_DO_PERFIL: Record<PerfilDeMaquina, string> = {
  essencial: 'essencial — só YOLO, sem reconhecer',
  baixo: 'baixo — só YOLO',
  medio: 'médio — YOLO + escuta',
  alto: 'alto — + conversa (3B)',
  ultra: 'ultra — tudo (8B)',
}

const EMULACOES: readonly { id: MaquinaEmulada | null; rotulo: string }[] = [
  { id: null, rotulo: 'esta máquina' },
  { id: 'i5-com-placa', rotulo: 'i5 + GTX 1660 Super' },
  { id: 'i3-com-placa', rotulo: 'i3 + GTX 1660 Super' },
  { id: 'i3-sem-placa', rotulo: 'i3 sem placa' },
  { id: 'i3-antigo', rotulo: 'i3 antigo (4 threads, 8 GB)' },
]

const VIDEOS: readonly { id: VideoNa; rotulo: string }[] = [
  { id: 'auto', rotulo: 'automático (placa se houver)' },
  { id: 'gpu', rotulo: 'placa' },
  { id: 'cpu', rotulo: 'processador' },
]

/** Quanto esperar a API voltar antes de tentar o socket de novo. */
const RECONEXAO_MS = 2_000

/**
 * A camada "máquina" (atalho `m`, só no PC): quanto do Zelo esta máquina roda.
 *
 * Avaliar lê o hardware de verdade; emular finge ser a máquina de um cliente
 * (núcleos de um i3, sem placa) para ver o Zelo dela rodando aqui. Aplicar
 * grava o perfil, e o `pnpm dev` reinicia câmera, voz e API com ele — a câmera
 * (7) mostra, ao vivo, quantas detecções por segundo sobraram e onde o YOLO
 * roda.
 *
 * O socket se reconecta sozinho: aplicar derruba a API de propósito.
 */
export function Maquina(): React.JSX.Element {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [estado, setEstado] = useState<Estado | undefined>()
  const [falha, setFalha] = useState<string | undefined>()
  const [emulada, setEmulada] = useState<MaquinaEmulada | null>(null)
  const [video, setVideo] = useState<VideoNa>('auto')
  /** O perfil sendo aplicado e em qual conexão o pedido saiu. */
  const [aplicando, setAplicando] = useState<
    { perfil: PerfilDeMaquina; conexao: number } | undefined
  >()
  /** Quantas vezes o socket abriu — aplicar derruba a API, e ela volta. */
  const [conexoes, setConexoes] = useState(0)
  const escolhaLida = useRef(false)
  /** A emulação escolhida, para o socket ler sem recriar a conexão. */
  const emuladaAtual = useRef<MaquinaEmulada | null>(null)

  useEffect(() => {
    let viva = true
    let espera: ReturnType<typeof setTimeout> | undefined

    const abrir = (): void => {
      const aberto = new WebSocket(enderecoDoSocket('/maquina'))
      socket.current = aberto
      aberto.onopen = () => {
        setConexoes((antes) => antes + 1)
      }
      aberto.onmessage = (mensagem: MessageEvent<string>) => {
        const evento = EventoDaMaquinaSchema.safeParse(
          JSON.parse(mensagem.data),
        )
        if (!evento.success) return
        if (evento.data.tipo === 'falha') {
          setFalha(evento.data.mensagem)
          return
        }
        const novo = evento.data
        setFalha(undefined)
        setEstado(novo)

        // A escolha gravada vira o ponto de partida dos seletores — uma vez
        // só, para não brigar com o que o dono está mexendo agora.
        if (!escolhaLida.current) {
          escolhaLida.current = true
          emuladaAtual.current = novo.escolhido?.emulada ?? null
          setEmulada(emuladaAtual.current)
          setVideo(novo.escolhido?.video ?? 'auto')
        }
        // API recém-subida (aplicar a derruba) não tem avaliação: pede.
        const desatualizada =
          novo.avaliacao === null ||
          novo.avaliacao.emulada !== emuladaAtual.current
        if (desatualizada && !novo.avaliando) {
          aberto.send(
            JSON.stringify({
              tipo: 'avaliar',
              emulada: emuladaAtual.current,
              reler: false,
            } satisfies PedidoDaMaquina),
          )
        }
      }
      aberto.onclose = () => {
        if (socket.current === aberto) socket.current = undefined
        if (viva) espera = setTimeout(abrir, RECONEXAO_MS)
      }
    }
    abrir()

    return () => {
      viva = false
      clearTimeout(espera)
      socket.current?.close()
    }
  }, [])

  const pedir = useCallback((pedido: PedidoDaMaquina) => {
    if (socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify(pedido))
    }
  }, [])

  // A API caiu e voltou depois do pedido: o perfil novo está em vigor.
  const emAplicacao =
    aplicando !== undefined && conexoes <= aplicando.conexao
      ? aplicando
      : undefined

  if (estado === undefined) {
    return <p className="text-xs text-muted-foreground">conectando…</p>
  }

  const avaliacao = estado.avaliacao

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-1 text-xs">
        <p>
          <span className="rotulo-hud text-muted-foreground">em vigor </span>
          <span className="text-accent">
            {estado.emVigor === null
              ? 'nenhum perfil gravado — tudo ligado, como sempre (ultra)'
              : ROTULO_DO_PERFIL[estado.emVigor]}
          </span>
          {estado.escolhido?.emulada != null && (
            <span className="text-state-warn">
              {' '}
              · emulando{' '}
              {EMULACOES.find((item) => item.id === estado.escolhido?.emulada)
                ?.rotulo ?? estado.escolhido.emulada}
            </span>
          )}
          {estado.escolhido !== null && (
            <span className="text-muted-foreground">
              {' '}
              · vídeo{' '}
              {VIDEOS.find((item) => item.id === estado.escolhido?.video)
                ?.rotulo ?? estado.escolhido.video}
            </span>
          )}
        </p>
        {estado.reiniciando ? (
          <p className="text-state-warn">
            reiniciando o Zelo inteiro — o <code>pnpm dev</code> antigo fecha e
            um novo abre numa janela do terminal. O painel volta sozinho em 30 a
            60 s.
          </p>
        ) : (
          emAplicacao !== undefined && (
            <p className="text-state-warn">
              aplicando {ROTULO_DO_PERFIL[emAplicacao.perfil]} — o Zelo reinicia
              câmera, API e voz sozinho (uns 20 a 40 s). O painel volta quando
              terminar.
            </p>
          )
        )}
        {!estado.trocaAutomatica && !estado.reiniciando && (
          <p className="text-muted-foreground">
            Este <code>pnpm dev</code> é de antes da troca automática: aplicar
            um perfil reinicia o Zelo inteiro uma vez, sozinho. Depois disso, a
            troca é só de câmera, API e voz.
          </p>
        )}
        {falha !== undefined && <p className="text-state-error">{falha}</p>}
        <div className="pt-1">
          <Botao
            desligado={estado.reiniciando || emAplicacao !== undefined}
            aoClicar={() => {
              pedir({ tipo: 'reiniciar' })
            }}
          >
            reiniciar o Zelo agora
          </Botao>
        </div>
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-4">
        <h3 className="rotulo-hud text-accent">máquina</h3>
        <Opcoes
          titulo="avaliar como"
          opcoes={EMULACOES.map((item) => ({
            id: item.id ?? 'real',
            rotulo: item.rotulo,
          }))}
          escolhida={emulada ?? 'real'}
          aoEscolher={(id) => {
            const nova = id === 'real' ? null : (id as MaquinaEmulada)
            emuladaAtual.current = nova
            setEmulada(nova)
            pedir({ tipo: 'avaliar', emulada: nova, reler: false })
          }}
        />
        {emulada !== null && (
          <p className="text-2xs text-muted-foreground">
            Emular prende a câmera e a voz aos núcleos dessa máquina e, sem
            placa, esconde a GPU delas. Não emula a velocidade de cada núcleo
            (os daqui são ~1,4× mais rápidos que os de um i3) nem a da placa (a
            1660 emulada é a placa daqui) — o LLM também segue na placa real.
          </p>
        )}
        {estado.avaliando || avaliacao === null ? (
          <p className="text-xs text-muted-foreground">avaliando…</p>
        ) : (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            <dt className="text-muted-foreground">processador</dt>
            <dd>
              {avaliacao.hardware.processador} · {avaliacao.hardware.nucleos}{' '}
              núcleos / {avaliacao.hardware.threads} threads
            </dd>
            <dt className="text-muted-foreground">memória</dt>
            <dd>{avaliacao.hardware.ramGb} GB</dd>
            <dt className="text-muted-foreground">placa</dt>
            <dd>{avaliacao.sobreAPlaca}</dd>
            <dt className="text-muted-foreground">recomendado</dt>
            <dd className="text-accent">
              {ROTULO_DO_PERFIL[avaliacao.recomendado]}
            </dd>
          </dl>
        )}
        <div>
          <Botao
            desligado={estado.avaliando}
            aoClicar={() => {
              pedir({ tipo: 'avaliar', emulada, reler: true })
            }}
          >
            avaliar esta máquina de novo
          </Botao>
        </div>
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-4">
        <h3 className="rotulo-hud text-accent">vídeo da câmera</h3>
        <Opcoes
          titulo="decodificar e codificar na"
          opcoes={VIDEOS.map((item) => ({ id: item.id, rotulo: item.rotulo }))}
          escolhida={video}
          aoEscolher={(id) => {
            setVideo(id as VideoNa)
          }}
        />
        <p className="text-2xs text-muted-foreground">
          Automático é o de sempre: a placa (NVDEC/NVENC, ou a da AMD/Intel)
          quando houver, o processador quando não. Vale ao aplicar um perfil.
          Sem placa — ou emulando uma máquina sem placa — é sempre o
          processador.
        </p>
      </section>

      {avaliacao !== null && !estado.avaliando && (
        <section className="flex flex-col gap-3 border-t border-border pt-4">
          <h3 className="rotulo-hud text-accent">perfis</h3>
          {avaliacao.perfis.map((limites) => (
            <CartaoDoPerfil
              key={limites.perfil}
              limites={limites}
              recomendado={limites.perfil === avaliacao.recomendado}
              emVigor={
                estado.emVigor === limites.perfil ||
                (estado.emVigor === null && limites.perfil === 'ultra')
              }
              aplicando={emAplicacao !== undefined}
              aoAplicar={() => {
                setAplicando({ perfil: limites.perfil, conexao: conexoes })
                pedir({
                  tipo: 'escolher',
                  perfil: limites.perfil,
                  emulada,
                  video,
                })
              }}
            />
          ))}
          <p className="text-2xs text-muted-foreground">
            Números das bancadas em <code>docs/teste-performance.md</code>. Com
            o perfil aplicado, abra a câmera (7): a linha de baixo mostra as
            detecções por segundo e se o YOLO roda na placa ou no processador.
          </p>
        </section>
      )}
    </div>
  )
}

function CartaoDoPerfil({
  limites,
  recomendado,
  emVigor,
  aplicando,
  aoAplicar,
}: {
  limites: LimitesDoPerfil
  recomendado: boolean
  emVigor: boolean
  aplicando: boolean
  aoAplicar: () => void
}): React.JSX.Element {
  const deteccao =
    limites.deteccoesTotais === null
      ? `${String(limites.deteccoesPorCamera)} detecções/s por câmera (cada quadro, como hoje)`
      : `${String(limites.camerasComDeteccao)} câmera(s) com detecção a ~${String(limites.deteccoesPorCamera)}/s — teto de ${String(limites.deteccoesTotais)}/s somando todas`

  return (
    <article
      className={`flex flex-col gap-2 border px-3 py-2 text-xs ${
        emVigor ? 'border-accent' : 'border-border'
      }`}
    >
      <header className="flex flex-wrap items-center gap-2">
        <span className="rotulo-hud text-accent">
          {ROTULO_DO_PERFIL[limites.perfil]}
        </span>
        <span className={limites.cabe ? 'text-state-ok' : 'text-state-warn'}>
          {limites.cabe ? 'cabe' : 'não cabe'}
        </span>
        {recomendado && <span className="text-accent">· recomendado</span>}
        {emVigor && <span className="text-muted-foreground">· em vigor</span>}
      </header>
      <ul className="flex flex-col gap-0.5">
        <li>
          YOLO na {limites.ondeDetecta === 'gpu' ? 'placa' : 'processador'} ·{' '}
          {deteccao}
        </li>
        <li>
          até {limites.cameras} câmera(s) com vídeo fluido (15 fps)
          {limites.threadsDoYolo !== null &&
            ` · YOLO em ${String(limites.threadsDoYolo)} threads`}
        </li>
        <li>
          {limites.rastreador === 'botsort'
            ? 'rastreador BoT-SORT: compensa o giro ao seguir alguém'
            : 'rastreador ByteTrack: ~40% menos CPU; seguindo alguém com a câmera girando, o nome se perde mais'}
        </li>
        <li>
          {limites.componentes.escuta
            ? `escuta: wake word + Whisper na ${limites.ondeOuve === 'gpu' ? 'placa' : 'processador'}`
            : 'sem escuta — o Zelo só fala os avisos'}
        </li>
        <li>
          {limites.componentes.conversa
            ? `conversa: ${limites.modeloDeConversa ?? ''}`
            : 'sem conversa — sem Ollama'}
        </li>
        <li className="text-muted-foreground">
          avisos sempre: voz do Zelo, Alexa, push e WhatsApp
        </li>
      </ul>
      {limites.motivos.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-muted-foreground">
          {limites.motivos.map((motivo) => (
            <li key={motivo}>— {motivo}</li>
          ))}
        </ul>
      )}
      <div>
        <Botao desligado={aplicando} aoClicar={aoAplicar}>
          {limites.cabe ? 'aplicar' : 'aplicar mesmo assim'}
        </Botao>
      </div>
    </article>
  )
}

function Opcoes({
  titulo,
  opcoes,
  escolhida,
  aoEscolher,
}: {
  titulo: string
  opcoes: readonly { id: string; rotulo: string }[]
  escolhida: string
  aoEscolher: (id: string) => void
}): React.JSX.Element {
  return (
    <fieldset className="flex flex-wrap items-center gap-2 text-xs">
      <legend className="rotulo-hud mb-1 text-muted-foreground">
        {titulo}
      </legend>
      {opcoes.map((opcao) => (
        <button
          key={opcao.id}
          type="button"
          onClick={() => {
            aoEscolher(opcao.id)
          }}
          className={`cursor-pointer border px-2 py-1 transition-colors duration-150 ${
            opcao.id === escolhida
              ? 'border-accent text-accent'
              : 'border-border text-muted-foreground hover:border-accent-dim'
          }`}
        >
          {opcao.rotulo}
        </button>
      ))}
    </fieldset>
  )
}
