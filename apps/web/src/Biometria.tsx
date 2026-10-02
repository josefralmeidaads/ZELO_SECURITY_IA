import {
  EventoDeNotificacaoSchema,
  type EventoDeNotificacao,
  type PedidoDeNotificacao,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket, enderecoHttp } from './api.js'

type Estado = Extract<EventoDeNotificacao, { tipo: 'estado' }>
type Cadastro = Extract<EventoDeNotificacao, { tipo: 'biometria' }>
type Pessoa = Estado['conhecidos'][number]
type Amostra = Pessoa['rostos'][number]

const ORIGEM: Record<Amostra['origem'], string> = {
  camera: 'cadastro · câmera',
  navegador: 'cadastro · navegador',
  passagem: 'nomeada na passagem',
  aprendida: 'aprendida sozinha',
}

/**
 * A biometria de quem o Zelo conhece: ver cada amostra, apagar a errada, e
 * cadastrar alguém de propósito.
 *
 * Pedido do Jose em 2026-10-01, depois de nomes errados. Uma biometria que só
 * cresce sozinha guarda o que vier — a mesma foto várias vezes, perfis de
 * 30 px —, e o erro de uma amostra vira o erro de todo reconhecimento dali em
 * diante. Aqui o dono vê o que está guardado e de onde veio.
 *
 * O cadastro vem de **uma câmera da casa** (a pessoa para diante dela; a
 * ponte junta rostos e as roupas de frente, de lado e de costas) ou da
 * **câmera do navegador** (foto a foto). As amostras aparecem na hora, e só o
 * que sobra depois de o dono descartar entra na biometria.
 */
export function Biometria(): React.JSX.Element {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [estado, setEstado] = useState<Estado | undefined>()
  const [cadastro, setCadastro] = useState<Cadastro | undefined>()
  const [resultado, setResultado] = useState<
    { mensagem: string; ok: boolean } | undefined
  >()

  useEffect(() => {
    const aberto = new WebSocket(enderecoDoSocket('/notificacoes'))
    socket.current = aberto
    aberto.onmessage = (mensagem: MessageEvent<string>) => {
      const evento = EventoDeNotificacaoSchema.safeParse(
        JSON.parse(mensagem.data),
      )
      if (!evento.success) return
      if (evento.data.tipo === 'estado') setEstado(evento.data)
      else if (evento.data.tipo === 'biometria') setCadastro(evento.data)
      else if (evento.data.tipo === 'resultado') setResultado(evento.data)
    }
    return () => {
      socket.current = undefined
      aberto.close()
    }
  }, [])

  const pedir = useCallback((pedido: PedidoDeNotificacao) => {
    if (socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify(pedido))
    }
  }, [])

  if (estado === undefined || cadastro === undefined) {
    return <p className="text-xs text-muted-foreground">conectando…</p>
  }

  return (
    <div className="flex flex-col gap-6">
      <NovoCadastro
        cadastro={cadastro}
        conhecidos={estado.conhecidos}
        pedir={pedir}
        aoComecar={() => {
          setResultado(undefined)
        }}
      />
      {resultado !== undefined && (
        <p
          className={`text-sm ${resultado.ok ? 'text-state-ok' : 'text-state-warn'}`}
        >
          {resultado.mensagem}
        </p>
      )}

      <section className="flex flex-col gap-4 border-t border-border pt-4">
        <h3 className="rotulo-hud text-accent">quem o Zelo conhece</h3>
        <p className="text-xs text-muted-foreground">
          De frente, vale o rosto — para sempre. De costas, vale a roupa do dia,
          confirmada por um rosto ou pelo cadastro, e o Zelo diz &quot;pela
          roupa&quot;. Apague a amostra que não for da pessoa: uma foto errada
          aqui é um nome errado no portão. Tudo fica só nesta máquina.
        </p>
        {estado.conhecidos.length === 0 ? (
          <p className="text-xs text-muted-foreground">ninguém ainda.</p>
        ) : (
          estado.conhecidos.map((pessoa) => (
            <FichaDaPessoa key={pessoa.nome} pessoa={pessoa} pedir={pedir} />
          ))
        )}
      </section>
    </div>
  )
}

function NovoCadastro({
  cadastro,
  conhecidos,
  pedir,
  aoComecar,
}: {
  cadastro: Cadastro
  conhecidos: readonly Pessoa[]
  pedir: (pedido: PedidoDeNotificacao) => void
  aoComecar: () => void
}): React.JSX.Element {
  const [nome, setNome] = useState('')
  const [fonte, setFonte] = useState<string>(
    cadastro.cameras[0]?.id ?? 'navegador',
  )
  const ativo = cadastro.estado !== 'parado'
  const navegador = ativo
    ? cadastro.origem === 'navegador'
    : fonte === 'navegador'

  return (
    <section className="flex flex-col gap-3">
      <h3 className="rotulo-hud text-accent">cadastrar biometria</h3>
      {!ativo ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(evento) => {
            evento.preventDefault()
            aoComecar()
            pedir(
              fonte === 'navegador'
                ? { tipo: 'biometria.comecar', nome, fonte: 'navegador' }
                : {
                    tipo: 'biometria.comecar',
                    nome,
                    fonte: 'camera',
                    camera: fonte,
                  },
            )
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="rotulo-hud">nome</span>
            <input
              value={nome}
              onChange={(evento) => {
                setNome(evento.target.value)
              }}
              list="biometria-nomes"
              maxLength={40}
              required
              placeholder="ex.: Bruno Toledo"
              // 16px: abaixo disso o Safari do iPhone dá zoom ao focar.
              className="w-64 border border-border bg-surface-muted px-2 py-2 text-base outline-none focus-visible:border-accent"
            />
            <datalist id="biometria-nomes">
              {conhecidos.map((pessoa) => (
                <option key={pessoa.nome} value={pessoa.nome} />
              ))}
            </datalist>
          </label>
          <label className="flex flex-col gap-1">
            <span className="rotulo-hud">de onde</span>
            <select
              value={fonte}
              onChange={(evento) => {
                setFonte(evento.target.value)
              }}
              className="w-56 cursor-pointer border border-border bg-surface-muted px-2 py-2 text-base outline-none focus-visible:border-accent"
            >
              {cadastro.cameras.map((camera) => (
                <option key={camera.id} value={camera.id}>
                  câmera {camera.nome}
                </option>
              ))}
              <option value="navegador">câmera deste aparelho</option>
            </select>
          </label>
          <button
            type="submit"
            className="rotulo-hud cursor-pointer border border-accent-dim px-4 py-2 text-accent hover:border-accent"
          >
            começar
          </button>
        </form>
      ) : (
        <p className="text-sm">
          Cadastrando <strong>{cadastro.nome}</strong>
          {cadastro.estado === 'coletando' &&
            cadastro.termina !== undefined && (
              <>
                {' '}
                · <Contagem ate={cadastro.termina} />
              </>
            )}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {cadastro.mensagem ??
          (navegador
            ? 'A câmera deste aparelho, foto a foto: de frente, perto, com luz.'
            : 'A pessoa para diante da câmera, perto e de frente; depois vira de lado e de costas, para a roupa. 20 segundos.')}
      </p>

      {ativo && navegador && <CameraDoNavegador pedir={pedir} />}

      {ativo && (
        <>
          <Amostras
            amostras={cadastro.amostras}
            aoDescartar={(indice) => {
              pedir({ tipo: 'biometria.descartar', indice })
            }}
          />
          <div className="flex gap-3">
            <button
              type="button"
              disabled={cadastro.amostras.length === 0}
              onClick={() => {
                pedir({ tipo: 'biometria.salvar' })
              }}
              className="rotulo-hud cursor-pointer border border-accent-dim px-4 py-2 text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              salvar {cadastro.amostras.length}{' '}
              {cadastro.amostras.length === 1 ? 'amostra' : 'amostras'}
            </button>
            <button
              type="button"
              onClick={() => {
                pedir({ tipo: 'biometria.cancelar' })
              }}
              className="rotulo-hud cursor-pointer border border-border px-4 py-2 text-muted-foreground hover:text-state-error"
            >
              cancelar
            </button>
          </div>
        </>
      )}
    </section>
  )
}

function Contagem({ ate }: { ate: string }): React.JSX.Element {
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => {
    const relogio = setInterval(() => {
      setAgora(Date.now())
    }, 500)
    return () => {
      clearInterval(relogio)
    }
  }, [])
  const resta = Math.max(0, Math.ceil((Date.parse(ate) - agora) / 1000))
  return <span className="text-accent">{resta} s</span>
}

/** A câmera do PC ou do celular: prévia ao vivo e uma foto por clique. */
function CameraDoNavegador({
  pedir,
}: {
  pedir: (pedido: PedidoDeNotificacao) => void
}): React.JSX.Element {
  const video = useRef<HTMLVideoElement>(null)
  const [erro, setErro] = useState<string | undefined>()

  useEffect(() => {
    let fluxo: MediaStream | undefined
    let fechado = false
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 } },
        audio: false,
      })
      .then((aberto) => {
        if (fechado) {
          for (const trilha of aberto.getTracks()) trilha.stop()
          return
        }
        fluxo = aberto
        if (video.current !== null) video.current.srcObject = aberto
      })
      .catch((motivo: unknown) => {
        setErro(
          motivo instanceof Error
            ? `A câmera não abriu: ${motivo.message}`
            : 'A câmera não abriu.',
        )
      })
    return () => {
      fechado = true
      for (const trilha of fluxo?.getTracks() ?? []) trilha.stop()
    }
  }, [])

  const fotografar = useCallback(() => {
    const elemento = video.current
    if (elemento === null || elemento.videoWidth === 0) return
    // 960 de largura: o rosto de quem está perto passa de 200 px, muito acima
    // do que a qualidade pede, e o JPEG fica em ~150KB pelo socket.
    const escala = Math.min(1, 960 / elemento.videoWidth)
    const tela = document.createElement('canvas')
    tela.width = Math.round(elemento.videoWidth * escala)
    tela.height = Math.round(elemento.videoHeight * escala)
    tela.getContext('2d')?.drawImage(elemento, 0, 0, tela.width, tela.height)
    const base64 = tela.toDataURL('image/jpeg', 0.88).split(',')[1]
    if (base64 !== undefined) pedir({ tipo: 'biometria.foto', jpeg: base64 })
  }, [pedir])

  if (erro !== undefined) {
    return <p className="text-sm text-state-warn">{erro}</p>
  }
  return (
    <div className="flex flex-col gap-2">
      <video
        ref={video}
        autoPlay
        playsInline
        muted
        className="max-w-md w-full -scale-x-100 border border-border"
      />
      <button
        type="button"
        onClick={fotografar}
        className="rotulo-hud w-fit cursor-pointer border border-accent-dim px-4 py-2 text-accent hover:border-accent"
      >
        tirar foto
      </button>
    </div>
  )
}

function Amostras({
  amostras,
  aoDescartar,
}: {
  amostras: Cadastro['amostras']
  aoDescartar: (indice: number) => void
}): React.JSX.Element {
  if (amostras.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">nenhuma amostra ainda…</p>
    )
  }
  return (
    <ul className="flex flex-wrap gap-2">
      {amostras.map((amostra) => (
        <li
          key={amostra.indice}
          className="flex w-24 flex-col items-center gap-1 border border-border p-1"
        >
          {amostra.foto !== null && (
            <img
              src={amostra.foto}
              alt={
                amostra.tipo === 'rosto' ? 'rosto coletado' : 'roupa coletada'
              }
              className={
                amostra.tipo === 'rosto'
                  ? 'h-20 w-20 object-cover'
                  : 'h-28 w-auto object-contain'
              }
            />
          )}
          <span className="text-[10px] text-muted-foreground">
            {amostra.tipo === 'rosto'
              ? `rosto ${String(Math.round((amostra.qualidade ?? 0) * 100))}%`
              : 'roupa'}
          </span>
          <button
            type="button"
            onClick={() => {
              aoDescartar(amostra.indice)
            }}
            className="cursor-pointer text-[10px] text-muted-foreground hover:text-state-error"
          >
            descartar
          </button>
        </li>
      ))}
    </ul>
  )
}

function FichaDaPessoa({
  pessoa,
  pedir,
}: {
  pessoa: Pessoa
  pedir: (pedido: PedidoDeNotificacao) => void
}): React.JSX.Element {
  return (
    <article className="flex flex-col gap-2 border border-border p-3">
      <header className="flex items-center justify-between gap-3">
        <strong>{pessoa.nome}</strong>
        <span className="text-xs text-muted-foreground">
          {pessoa.rostos.length} rostos · {pessoa.roupas.length} roupas de hoje
        </span>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          as frases dizem
          <select
            value={pessoa.genero ?? ''}
            onChange={(evento) => {
              const valor = evento.target.value
              pedir({
                tipo: 'rosto.genero',
                nome: pessoa.nome,
                genero:
                  valor === 'masculino' || valor === 'feminino' ? valor : null,
              })
            }}
            className="border border-border bg-background px-1 py-0.5 text-foreground"
            title="Concordância das frases do Zelo: identificado ou identificada"
          >
            <option value="">pessoa … identificada</option>
            <option value="masculino">identificado (masculino)</option>
            <option value="feminino">identificada (feminino)</option>
          </select>
        </label>
        <button
          type="button"
          className="cursor-pointer text-xs text-muted-foreground hover:text-state-error"
          onClick={() => {
            if (
              window.confirm(
                `Esquecer ${pessoa.nome}? Apaga todos os rostos e roupas.`,
              )
            ) {
              pedir({ tipo: 'rosto.esquecer', nome: pessoa.nome })
            }
          }}
        >
          esquecer pessoa
        </button>
      </header>
      <GradeDeAmostras
        amostras={pessoa.rostos}
        tipo="rosto"
        aoApagar={(id) => {
          pedir({ tipo: 'rosto.esquecerAmostra', id })
        }}
      />
      {pessoa.roupas.length > 0 && (
        <GradeDeAmostras
          amostras={pessoa.roupas}
          tipo="roupa"
          aoApagar={(id) => {
            pedir({ tipo: 'rosto.esquecerAmostra', id })
          }}
        />
      )}
    </article>
  )
}

function GradeDeAmostras({
  amostras,
  tipo,
  aoApagar,
}: {
  amostras: readonly Amostra[]
  tipo: 'rosto' | 'roupa'
  aoApagar: (id: string) => void
}): React.JSX.Element {
  return (
    <ul className="flex flex-wrap gap-2">
      {amostras.map((amostra) => (
        <li
          key={amostra.id}
          title={ORIGEM[amostra.origem]}
          className="flex w-24 flex-col items-center gap-1 border border-border p-1"
        >
          {amostra.temFoto ? (
            <img
              src={enderecoHttp(
                `/camera/biometria/${encodeURIComponent(amostra.id)}`,
              )}
              alt={tipo === 'rosto' ? 'rosto guardado' : 'roupa guardada'}
              loading="lazy"
              className={
                tipo === 'rosto'
                  ? 'h-20 w-20 object-cover'
                  : 'h-28 w-auto object-contain'
              }
            />
          ) : (
            <span className="flex h-20 w-20 items-center justify-center text-center text-[10px] text-muted-foreground">
              sem foto (de antes da biometria)
            </span>
          )}
          <span className="text-center text-[10px] text-muted-foreground">
            {tipo === 'rosto' && amostra.qualidade !== null
              ? `${String(Math.round(amostra.qualidade * 100))}% · `
              : ''}
            {ORIGEM[amostra.origem]}
          </span>
          <button
            type="button"
            onClick={() => {
              aoApagar(amostra.id)
            }}
            className="cursor-pointer text-[10px] text-muted-foreground hover:text-state-error"
          >
            apagar
          </button>
        </li>
      ))}
    </ul>
  )
}
