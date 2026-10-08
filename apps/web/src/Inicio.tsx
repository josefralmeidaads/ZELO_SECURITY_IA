import {
  EventoDaMaquinaSchema,
  type EventoDaMaquina,
  type LimitesDoPerfil,
  type PedidoDaMaquina,
  type PerfilDeMaquina,
  type VideoNa,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'
import { Botao } from './Botao.js'

type Estado = Extract<EventoDaMaquina, { tipo: 'estado' }>

const NOME_DO_PERFIL: Record<PerfilDeMaquina, string> = {
  essencial: 'Essencial',
  baixo: 'Só YOLO',
  medio: 'YOLO + escuta',
  alto: 'Completo leve',
  ultra: 'Completo',
}

const RESUMO_DO_PERFIL: Record<PerfilDeMaquina, string> = {
  essencial:
    'Pessoa, carro e moto no vídeo, campainha, invasão e avisos com foto — sem reconhecer rosto, roupa ou placa. O mais leve.',
  baixo:
    'Câmeras, campainha, invasão e todos os avisos, reconhecendo rosto, roupa e placa. Sem Ollama, sem wake word e sem Whisper.',
  medio:
    'O de cima, mais comandos por voz: wake word e Whisper. Sem Ollama — sem conversa livre.',
  alto: 'Tudo, com o Ollama num modelo menor (3B): conversa e comandos por voz.',
  ultra: 'Tudo, com o Ollama no modelo maior (8B) — o Zelo inteiro.',
}

/** O modelo do Ollama que o perfil `alto` usa. O do `ultra` vem da API. */
const MODELO_DO_ALTO = 'llama3.2:3b'

/** Quanto esperar a API voltar antes de tentar o socket de novo. */
const RECONEXAO_MS = 2_000
/**
 * Quanto a tela espera a primeira resposta da API antes de seguir para o
 * painel de sempre — que já sabe mostrar "API fora do ar" sozinho.
 */
const ESPERA_DA_API_MS = 2_500

const NESTA_MAQUINA = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
  window.location.hostname,
)

/**
 * A porta de entrada do painel — pedido do Jose em 2026-10-05.
 *
 * Aberto pelo atalho (`Zelo.bat`), o Zelo sobe só a API e o painel e **espera**:
 * a primeira tela é a verificação da máquina, e é nela que o dono decide se
 * sobe com Ollama, wake word e Whisper ou só com o YOLO. Escolhido o perfil,
 * a API grava, o `infra/dev.mjs` sobe o resto com ele, e o painel de sempre
 * aparece.
 *
 * Quem manda é a API (`aguardando`), e não o endereço da página: recarregar
 * no meio da espera volta à verificação, e um `pnpm dev` comum — que sobe
 * tudo direto — nunca passa por ela.
 */
export function Porteiro({
  children,
  aoSaberOPerfil,
}: {
  children: React.ReactNode
  /**
   * O perfil com que o Zelo subiu (`emVigor`), dito antes de liberar: é por
   * ele que a página escolhe o console do `essencial` ou o painel de sempre
   * (spec E5). Sem resposta da API, não é chamado.
   */
  aoSaberOPerfil?: (perfil: PerfilDeMaquina | null) => void
}): React.JSX.Element {
  const [liberado, setLiberado] = useState(false)
  const liberar = useCallback(() => {
    setLiberado(true)
  }, [])
  return liberado ? (
    <>{children}</>
  ) : (
    <Espera aoLiberar={liberar} aoSaberOPerfil={aoSaberOPerfil} />
  )
}

function Espera({
  aoLiberar,
  aoSaberOPerfil,
}: {
  aoLiberar: () => void
  aoSaberOPerfil: ((perfil: PerfilDeMaquina | null) => void) | undefined
}): React.JSX.Element {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [estado, setEstado] = useState<Estado | undefined>()
  const [falha, setFalha] = useState<string | undefined>()
  /** O perfil com que o dono mandou entrar: a API vai cair e voltar. */
  const [entrando, setEntrando] = useState<PerfilDeMaquina | undefined>()

  useEffect(() => {
    let viva = true
    let espera: ReturnType<typeof setTimeout> | undefined
    // Sem API em 2,5 s, o painel de sempre assume — a não ser que já se
    // saiba que ela está esperando a escolha (aí a queda é ela reiniciando).
    let jaEsperava = false
    const desistir = setTimeout(() => {
      if (viva && !jaEsperava) aoLiberar()
    }, ESPERA_DA_API_MS)

    const abrir = (): void => {
      const aberto = new WebSocket(enderecoDoSocket('/maquina'))
      socket.current = aberto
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
        if (novo.aguardando !== true) {
          // Tudo no ar (ou um `pnpm dev` comum): o painel do perfil.
          clearTimeout(desistir)
          aoSaberOPerfil?.(novo.emVigor)
          aoLiberar()
          return
        }
        jaEsperava = true
        setFalha(undefined)
        setEstado(novo)
        // Sem avaliação nesta execução da API: pede — é a primeira tela.
        if (novo.avaliacao === null && !novo.avaliando) {
          aberto.send(
            JSON.stringify({
              tipo: 'avaliar',
              emulada: null,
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
      clearTimeout(desistir)
      socket.current?.close()
    }
  }, [aoLiberar, aoSaberOPerfil])

  const pedir = useCallback((pedido: PedidoDaMaquina) => {
    if (socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify(pedido))
    }
  }, [])

  /** A escolha de vídeo desta tela; sem mexer, a da última vez. */
  const [videoEscolhido, setVideo] = useState<VideoNa | undefined>()

  // Antes da primeira resposta: nada na tela — em 2,5 s isto se resolve.
  if (estado === undefined) {
    return <div className="min-h-screen bg-background" />
  }

  return (
    <div className="flex min-h-screen justify-center bg-background px-4 py-8">
      <div className="max-w-3xl flex w-full flex-col gap-6">
        <header className="flex flex-col gap-1">
          <span className="rotulo-hud text-accent">
            zelo · verificação da máquina
          </span>
          <p className="text-sm text-muted-foreground">
            Antes de entrar, escolha com o que o Zelo sobe nesta máquina. Só o
            painel está no ar; a câmera, a voz e o resto sobem com o perfil
            escolhido. Dá para trocar depois, na camada máquina (atalho m).
          </p>
        </header>

        {entrando !== undefined ? (
          <Subindo perfil={entrando} />
        ) : !NESTA_MAQUINA ? (
          <p className="text-sm text-state-warn">
            O Zelo está esperando a escolha do perfil no computador onde ele
            roda. Esta tela abre sozinha quando ele entrar.
          </p>
        ) : (
          <Escolha
            estado={estado}
            falha={falha}
            video={videoEscolhido ?? estado.escolhido?.video ?? 'auto'}
            aoEscolherVideo={setVideo}
            aoAvaliar={() => {
              pedir({ tipo: 'avaliar', emulada: null, reler: true })
            }}
            aoEntrar={(perfil) => {
              setEntrando(perfil)
              pedir({
                tipo: 'escolher',
                perfil,
                emulada: null,
                video: videoEscolhido ?? estado.escolhido?.video ?? 'auto',
              })
            }}
          />
        )}
      </div>
    </div>
  )
}

/** O que a tela diz enquanto o resto do Zelo sobe com o perfil escolhido. */
function Subindo({ perfil }: { perfil: PerfilDeMaquina }): React.JSX.Element {
  const [segundos, setSegundos] = useState(0)
  useEffect(() => {
    const relogio = setInterval(() => {
      setSegundos((antes) => antes + 1)
    }, 1_000)
    return () => {
      clearInterval(relogio)
    }
  }, [])
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col gap-3 border border-accent-dim px-4 py-4"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="animate-spin h-5 w-5 shrink-0 rounded-full border-2 border-accent-dim border-t-accent"
        />
        <span className="text-sm">
          Subindo o Zelo — {NOME_DO_PERFIL[perfil]} ({perfil}).
        </span>
        <span className="rotulo-hud ml-auto" data-numerico>
          {String(segundos)}s
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        A API reinicia com o perfil e a câmera e a voz sobem em seguida: de 20 a
        60 segundos. O painel abre sozinho quando terminar — não precisa
        recarregar.
      </p>
    </div>
  )
}

const VIDEOS: readonly { id: VideoNa; rotulo: string }[] = [
  { id: 'auto', rotulo: 'automático' },
  { id: 'gpu', rotulo: 'placa' },
  { id: 'cpu', rotulo: 'processador' },
]

function Escolha({
  estado,
  falha,
  video,
  aoEscolherVideo,
  aoAvaliar,
  aoEntrar,
}: {
  estado: Estado
  falha: string | undefined
  video: VideoNa
  aoEscolherVideo: (video: VideoNa) => void
  aoAvaliar: () => void
  aoEntrar: (perfil: PerfilDeMaquina) => void
}): React.JSX.Element {
  const avaliacao = estado.avaliacao
  const ollama = estado.ollama ?? null

  /** O que falta no Ollama para este perfil conversar — ou nada. */
  const faltaNoOllama = (limites: LimitesDoPerfil): string | undefined => {
    if (!limites.componentes.conversa || ollama === null) return undefined
    if (!ollama.responde) {
      return 'O Ollama não respondeu nesta máquina: sobe sem conversa, e o resto funciona. Instale e abra o Ollama para ter conversa.'
    }
    const modelo =
      limites.perfil === 'ultra' ? ollama.modeloDoUltra : MODELO_DO_ALTO
    return ollama.modelos.includes(modelo)
      ? undefined
      : `O modelo ${modelo} não está baixado: sobe sem conversa. Para ter, rode "ollama pull ${modelo}".`
  }

  return (
    <>
      <section className="flex flex-col gap-2 border border-border px-4 py-3">
        <h2 className="rotulo-hud text-accent">esta máquina</h2>
        {falha !== undefined && (
          <p className="text-xs text-state-error">{falha}</p>
        )}
        {estado.avaliando || avaliacao === null ? (
          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="animate-spin h-4 w-4 shrink-0 rounded-full border-2 border-accent-dim border-t-accent"
            />
            <span className="text-xs text-muted-foreground">
              lendo o processador, a memória e a placa de vídeo…
            </span>
          </div>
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
            <dt className="text-muted-foreground">ollama</dt>
            <dd>
              {ollama === null
                ? 'não conferido'
                : !ollama.responde
                  ? 'não respondeu — sem ele não há conversa'
                  : ollama.modelos.length === 0
                    ? 'no ar, sem nenhum modelo baixado'
                    : `no ar · ${ollama.modelos.join(', ')}`}
            </dd>
          </dl>
        )}
        <div>
          <Botao desligado={estado.avaliando} aoClicar={aoAvaliar}>
            avaliar de novo
          </Botao>
        </div>
      </section>

      {/* À vista (2026-10-05): escondida aqui, a escolha "processador" de um
          teste antigo voltava a cada início — e a Câmera 5, de 6 megapixels,
          ia toda para a CPU numa máquina com RTX. */}
      <section className="flex flex-col gap-2 border border-border px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="rotulo-hud mr-2 text-accent">vídeo das câmeras</h2>
          {VIDEOS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={video === item.id}
              onClick={() => {
                aoEscolherVideo(item.id)
              }}
              className={`rotulo-hud cursor-pointer border px-2 py-1 transition-colors duration-150 ${
                video === item.id
                  ? 'border-accent bg-accent text-background'
                  : 'border-accent-dim text-accent hover:border-accent'
              }`}
            >
              {item.rotulo}
            </button>
          ))}
        </div>
        {video === 'cpu' && avaliacao?.placa != null ? (
          <p className="text-xs text-state-warn">
            Esta máquina tem placa ({avaliacao.placa.nome}), e o vídeo vai todo
            para o processador: mais CPU para cada câmera. Automático é o
            recomendado — o processador serve para testar uma máquina sem placa.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Automático: a placa quando houver, o processador quando não. Vale
            para o perfil que entrar agora.
          </p>
        )}
      </section>

      {avaliacao !== null && !estado.avaliando && (
        <EntradaAutomatica
          perfil={
            // O da última vez, se esta máquina ainda o aguenta; senão, o
            // recomendado pela avaliação.
            avaliacao.perfis.find(
              (limites) =>
                limites.perfil === estado.escolhido?.perfil && limites.cabe,
            )?.perfil ?? avaliacao.recomendado
          }
          daUltimaVez={
            estado.escolhido?.perfil !== undefined &&
            avaliacao.perfis.some(
              (limites) =>
                limites.perfil === estado.escolhido?.perfil && limites.cabe,
            )
          }
          aoEntrar={aoEntrar}
        />
      )}

      {avaliacao !== null && !estado.avaliando && (
        <section className="flex flex-col gap-3">
          <h2 className="rotulo-hud text-accent">com o que subir</h2>
          {/* Do mais completo ao mais leve: a escolha é "tudo" ou "só YOLO". */}
          {avaliacao.perfis.toReversed().map((limites) => (
            <Cartao
              key={limites.perfil}
              limites={limites}
              recomendado={limites.perfil === avaliacao.recomendado}
              daUltimaVez={estado.escolhido?.perfil === limites.perfil}
              faltaNoOllama={faltaNoOllama(limites)}
              aoEntrar={() => {
                aoEntrar(limites.perfil)
              }}
            />
          ))}
        </section>
      )}
    </>
  )
}

/** Quanto a tela espera alguém escolher antes de entrar sozinha. */
const CONTAGEM_S = 20

/**
 * A autoavaliação: com a máquina avaliada, a tela entra sozinha em
 * `CONTAGEM_S` com o perfil que serve — o da última vez, se ainda couber,
 * ou o recomendado. É o que deixa o Zelo voltar sozinho depois de uma queda
 * de luz, sem ninguém na frente do computador. Qualquer escolha, ou o
 * "eu escolho", para a contagem.
 */
function EntradaAutomatica({
  perfil,
  daUltimaVez,
  aoEntrar,
}: {
  perfil: PerfilDeMaquina
  daUltimaVez: boolean
  aoEntrar: (perfil: PerfilDeMaquina) => void
}): React.JSX.Element {
  const [restam, setRestam] = useState<number | null>(CONTAGEM_S)
  // Num ref: o pai recria a função a cada mensagem do socket, e isso não
  // pode reiniciar o segundo da contagem.
  const entrar = useRef(aoEntrar)
  useEffect(() => {
    entrar.current = aoEntrar
  }, [aoEntrar])
  useEffect(() => {
    if (restam === null) return
    if (restam <= 0) {
      entrar.current(perfil)
      return
    }
    const passo = setTimeout(() => {
      setRestam((antes) => (antes === null ? null : antes - 1))
    }, 1_000)
    return () => {
      clearTimeout(passo)
    }
  }, [restam, perfil])

  return (
    <section
      role="status"
      aria-live="polite"
      className="flex flex-col gap-2 border border-accent px-4 py-3"
    >
      <h2 className="rotulo-hud text-accent">autoavaliação</h2>
      <p className="text-sm">
        {daUltimaVez
          ? 'O perfil da última vez'
          : 'O recomendado para esta máquina'}
        : <strong>{NOME_DO_PERFIL[perfil]}</strong> ({perfil}).{' '}
        {restam === null
          ? 'Escolha abaixo, ou entre com ele.'
          : `Entrando com ele em ${String(restam)} s.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Botao
          aoClicar={() => {
            aoEntrar(perfil)
          }}
        >
          entrar agora com este
        </Botao>
        {restam !== null && (
          <Botao
            aoClicar={() => {
              setRestam(null)
            }}
          >
            eu escolho
          </Botao>
        )}
      </div>
    </section>
  )
}

function Cartao({
  limites,
  recomendado,
  daUltimaVez,
  faltaNoOllama,
  aoEntrar,
}: {
  limites: LimitesDoPerfil
  recomendado: boolean
  daUltimaVez: boolean
  faltaNoOllama: string | undefined
  aoEntrar: () => void
}): React.JSX.Element {
  const pecas: { nome: string; sobe: boolean }[] = [
    { nome: 'YOLO (câmeras e avisos)', sobe: true },
    { nome: 'wake word', sobe: limites.componentes.escuta },
    { nome: 'Whisper', sobe: limites.componentes.escuta },
    {
      nome: `Ollama${limites.modeloDeConversa === null ? '' : ` ${limites.modeloDeConversa}`}`,
      sobe: limites.componentes.conversa,
    },
  ]
  return (
    <article
      className={`flex flex-col gap-2 border px-4 py-3 text-xs ${
        recomendado ? 'border-accent' : 'border-border'
      }`}
    >
      <header className="flex flex-wrap items-center gap-2">
        <span className="rotulo-hud text-accent">
          {NOME_DO_PERFIL[limites.perfil]}
        </span>
        <span className="text-muted-foreground">perfil {limites.perfil}</span>
        <span className={limites.cabe ? 'text-state-ok' : 'text-state-warn'}>
          · {limites.cabe ? 'esta máquina aguenta' : 'pesado para esta máquina'}
        </span>
        {recomendado && <span className="text-accent">· recomendado</span>}
        {daUltimaVez && (
          <span className="text-muted-foreground">· o da última vez</span>
        )}
      </header>
      <p>{RESUMO_DO_PERFIL[limites.perfil]}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1">
        {pecas.map((peca) => (
          <li
            key={peca.nome}
            className={peca.sobe ? 'text-state-ok' : 'text-muted-foreground'}
          >
            {peca.sobe ? '✓' : '—'} {peca.nome}
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">
        YOLO na {limites.ondeDetecta === 'gpu' ? 'placa' : 'processador'} ·{' '}
        {limites.deteccoesTotais === null
          ? `até ${String(limites.cameras)} câmera(s) com detecção`
          : `vídeo em até ${String(limites.cameras)} câmera(s), detecção em ${String(limites.camerasComDeteccao)}`}
      </p>
      {limites.motivos.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-muted-foreground">
          {limites.motivos.map((motivo) => (
            <li key={motivo}>— {motivo}</li>
          ))}
        </ul>
      )}
      {faltaNoOllama !== undefined && (
        <p className="text-state-warn">{faltaNoOllama}</p>
      )}
      <div>
        <Botao aoClicar={aoEntrar}>
          {limites.cabe ? 'entrar com este' : 'entrar mesmo assim'}
        </Botao>
      </div>
    </article>
  )
}
