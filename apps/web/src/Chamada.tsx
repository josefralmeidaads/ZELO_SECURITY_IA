import {
  EventoDeNotificacaoSchema,
  type PassagemDaCamera,
  type PedidoDeNotificacao,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket, enderecoHttp } from './api.js'
import { PessoasDaPassagem } from './PessoasDaPassagem.js'

/**
 * A "Chamada": quem passou pelas câmeras e ainda não tem nome — para o dono
 * nomear pelo PC, além do push e do WhatsApp (pedido do Jose em 2026-10-02).
 *
 * Cada passagem guarda a foto e todo rosto e roupa revistos enquanto a pessoa
 * estava em cena; nomear ensina todos à biometria de uma vez, e a roupa vira a
 * do dia. Nada sobrescreve nada: a pessoa só ganha amostras.
 *
 * Passagem pela roupa ainda aparece aqui: a roupa só sugere. Confirmar o nome
 * é o que transforma a sugestão em biometria.
 */
export function Chamada({
  aoAbrirFoto,
}: {
  /** Abre a tela da foto — a mesma que o push abre no celular. */
  aoAbrirFoto?: (passagemId: string) => void
}): React.JSX.Element {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [pendentes, setPendentes] = useState<PassagemDaCamera[] | undefined>()
  const [conhecidos, setConhecidos] = useState<string[]>([])
  const [resultado, setResultado] = useState<
    { mensagem: string; ok: boolean } | undefined
  >()

  useEffect(() => {
    const aberto = new WebSocket(enderecoDoSocket('/notificacoes'))
    socket.current = aberto
    aberto.onopen = () => {
      aberto.send(
        JSON.stringify({ tipo: 'chamada.ler' } satisfies PedidoDeNotificacao),
      )
    }
    aberto.onmessage = (mensagem: MessageEvent<string>) => {
      const evento = EventoDeNotificacaoSchema.safeParse(
        JSON.parse(mensagem.data),
      )
      if (!evento.success) return
      if (evento.data.tipo === 'chamada') setPendentes(evento.data.pendentes)
      else if (evento.data.tipo === 'estado') {
        setConhecidos(evento.data.conhecidos.map((pessoa) => pessoa.nome))
      } else if (evento.data.tipo === 'resultado') setResultado(evento.data)
    }
    return () => {
      socket.current = undefined
      aberto.close()
    }
  }, [])

  const pedir = useCallback((pedido: PedidoDeNotificacao) => {
    setResultado(undefined)
    socket.current?.send(JSON.stringify(pedido))
  }, [])

  if (pendentes === undefined) {
    return <p className="text-sm text-muted-foreground">Carregando…</p>
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {pendentes.length === 0
          ? 'Ninguém esperando nome. Quem passar sem ser reconhecido pelo rosto aparece aqui. Carros e motos ficam na tela Veículos (atalho v).'
          : `${String(pendentes.length)} ${pendentes.length === 1 ? 'passagem espera' : 'passagens esperam'} nome. Ensinar guarda todos os rostos e roupas da passagem — nada substitui o que já está na biometria.`}
      </p>
      {resultado !== undefined && (
        <p
          className={`text-sm ${resultado.ok ? 'text-state-ok' : 'text-state-warn'}`}
          aria-live="polite"
        >
          {resultado.mensagem}
        </p>
      )}
      <datalist id="nomes-conhecidos">
        {conhecidos.map((nome) => (
          <option key={nome} value={nome} />
        ))}
      </datalist>
      <ul className="md:grid-cols-2 xl:grid-cols-3 grid gap-3">
        {pendentes.map((passagem) => (
          <CartaoDaPassagem
            key={passagem.id}
            passagem={passagem}
            pedir={pedir}
            aoAbrirFoto={aoAbrirFoto}
          />
        ))}
      </ul>
    </div>
  )
}

function CartaoDaPassagem({
  passagem,
  pedir,
  aoAbrirFoto,
}: {
  passagem: PassagemDaCamera
  pedir: (pedido: PedidoDeNotificacao) => void
  aoAbrirFoto: ((passagemId: string) => void) | undefined
}): React.JSX.Element {
  // A sugestão pela roupa já vem escrita: confirmar é um clique.
  const [nome, setNome] = useState(
    passagem.reconhecida?.por === 'aparencia' ? passagem.reconhecida.nome : '',
  )
  const foto = (qual: string): string => {
    const base = enderecoHttp(
      `/camera/fotos/${encodeURIComponent(passagem.id)}${qual}`,
    )
    return `${base}${base.includes('?') ? '&' : '?'}v=${passagem.temFoto ? 'f' : 'p'}`
  }
  const amostras = passagem.amostras

  // Duas ou mais pessoas: um cartão para cada, e a foto com as caixas.
  if ((passagem.pessoas?.length ?? 0) >= 2) {
    return (
      <li className="md:col-span-2 flex flex-col gap-2 border border-border p-3">
        <p className="text-xs">
          {passagem.camera === undefined ? '' : `Câmera ${passagem.camera} · `}
          {new Date(passagem.em).toLocaleString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          })}
          {aoAbrirFoto === undefined ? null : (
            <>
              {' · '}
              <button
                type="button"
                className="cursor-pointer text-accent underline"
                onClick={() => {
                  aoAbrirFoto(passagem.id)
                }}
              >
                ver as fotos grandes
              </button>
            </>
          )}
        </p>
        <PessoasDaPassagem passagem={passagem} pedir={pedir} />
      </li>
    )
  }

  return (
    <li className="flex flex-col gap-2 border border-border p-3">
      {/* As mesmas fotos do push do celular — a inteira, a de perto e, quando
          o rosto estava firme, a melhorada por IA (2026-10-03). Clicar abre a
          tela da foto, grande, como no celular. */}
      <button
        type="button"
        className={`grid cursor-pointer gap-2 text-left ${passagem.temRostoIA === true ? 'grid-cols-[2fr_1fr_1fr]' : 'grid-cols-[2fr_1fr]'}`}
        onClick={() => {
          aoAbrirFoto?.(passagem.id)
        }}
        title="ver as fotos grandes"
      >
        {passagem.temFoto ? (
          <img
            src={foto('')}
            alt="O quadro inteiro, com a pessoa marcada"
            className="w-full border border-border"
            loading="lazy"
          />
        ) : (
          <p className="text-xs text-muted-foreground">sem foto inteira</p>
        )}
        {passagem.temRecorte && (
          <img
            src={foto('/rosto')}
            alt="A pessoa de perto"
            className="w-full border border-border"
            loading="lazy"
          />
        )}
        {passagem.temRostoIA === true && (
          <img
            src={foto('/rosto-ia')}
            alt="O rosto melhorado por IA — só o miolo do rosto é redesenhado"
            className="w-full border border-state-warn"
            loading="lazy"
          />
        )}
      </button>
      {passagem.temRostoIA === true && (
        <p className="text-2xs text-state-warn">
          a terceira foto é melhorada por IA: confira na de perto antes de dar o
          nome
        </p>
      )}
      <p className="text-xs">
        {passagem.camera === undefined ? '' : `Câmera ${passagem.camera} · `}
        {new Date(passagem.em).toLocaleString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })}
        {amostras === undefined
          ? ''
          : ` · ${String(amostras.rostos)} ${amostras.rostos === 1 ? 'rosto' : 'rostos'}, ${String(amostras.roupas)} ${amostras.roupas === 1 ? 'roupa' : 'roupas'}`}
      </p>
      {passagem.reconhecida?.por === 'aparencia' && (
        <p className="text-xs text-state-warn">
          Parece ser {passagem.reconhecida.nome}, pela roupa (
          {Math.round(passagem.reconhecida.semelhanca * 100)}%) — confirme ou
          corrija.
        </p>
      )}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(evento) => {
          evento.preventDefault()
          if (nome.trim() === '') return
          pedir({
            tipo: 'passagem.nomear',
            id: passagem.id,
            conhece: true,
            nome: nome.trim(),
          })
        }}
      >
        <input
          value={nome}
          onChange={(evento) => {
            setNome(evento.target.value)
          }}
          list="nomes-conhecidos"
          maxLength={40}
          placeholder="quem é?"
          aria-label="Nome da pessoa"
          className="min-w-0 flex-1 border border-border bg-surface-muted px-2 py-1.5 text-base outline-none focus-visible:border-accent"
        />
        <button
          type="submit"
          disabled={nome.trim() === ''}
          className="rotulo-hud cursor-pointer border border-accent-dim px-3 py-1.5 text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
        >
          ensinar
        </button>
        <button
          type="button"
          onClick={() => {
            pedir({ tipo: 'passagem.nomear', id: passagem.id, conhece: false })
          }}
          className="rotulo-hud cursor-pointer border border-border px-3 py-1.5 text-muted-foreground hover:border-accent-dim"
          title="Tira da chamada e continua tratando como desconhecida"
        >
          não conheço
        </button>
      </form>
    </li>
  )
}
