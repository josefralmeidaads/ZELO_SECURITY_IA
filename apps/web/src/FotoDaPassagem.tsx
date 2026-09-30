import {
  EventoDeNotificacaoSchema,
  type EventoDeNotificacao,
  type PedidoDeNotificacao,
} from '@iron/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket, enderecoHttp } from './api.js'

type Passagem = Extract<EventoDeNotificacao, { tipo: 'passagem' }>

/**
 * Uma passagem pela câmera: a foto inteira, o rosto de perto, e o nome.
 *
 * É o que o push abre quando é tocado. Nomear aqui faz o mesmo que responder
 * a pergunta do WhatsApp — um caminho só, `nomear` na API — e é o que ensina o
 * reconhecimento: da próxima vez que o rosto passar, o Jarvis diz o nome.
 */
export function FotoDaPassagem({ id }: { id: string }): React.JSX.Element {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [passagem, setPassagem] = useState<Passagem | undefined>()
  const [aviso, setAviso] = useState<string | undefined>()
  const [nome, setNome] = useState('')

  useEffect(() => {
    const aberto = new WebSocket(enderecoDoSocket('/notificacoes'))
    socket.current = aberto
    aberto.onopen = () => {
      aberto.send(
        JSON.stringify({
          tipo: 'passagem.ler',
          id,
        } satisfies PedidoDeNotificacao),
      )
    }
    aberto.onmessage = (mensagem: MessageEvent<string>) => {
      const evento = EventoDeNotificacaoSchema.safeParse(
        JSON.parse(mensagem.data),
      )
      if (!evento.success) return
      if (evento.data.tipo === 'passagem' && evento.data.id === id) {
        setPassagem(evento.data)
      } else if (evento.data.tipo === 'resultado') {
        setAviso(evento.data.mensagem)
      }
    }
    return () => {
      socket.current = undefined
      aberto.close()
    }
  }, [id])

  const nomear = useCallback(
    (escolhido: string | null) => {
      socket.current?.send(
        JSON.stringify({
          tipo: 'passagem.nomear',
          id,
          nome: escolhido,
        } satisfies PedidoDeNotificacao),
      )
    },
    [id],
  )

  const base = `/camera/fotos/${encodeURIComponent(id)}`

  return (
    <div className="flex flex-col gap-4">
      <div className="md:grid-cols-[2fr_1fr] grid gap-3">
        <figure className="flex flex-col gap-1">
          <img
            src={enderecoHttp(base)}
            alt="O quadro inteiro, com a pessoa marcada"
            className="w-full border border-border"
          />
          <figcaption className="rotulo-hud">foto original</figcaption>
        </figure>
        {passagem?.temRosto !== false && (
          <figure className="flex flex-col gap-1">
            <img
              src={enderecoHttp(`${base}/rosto`)}
              alt="O rosto da pessoa, ampliado"
              className="w-full border border-border"
            />
            <figcaption className="rotulo-hud">
              {passagem?.reconhecivel === false
                ? 'pessoa ampliada — o rosto não estava de frente'
                : 'rosto ampliado'}
            </figcaption>
          </figure>
        )}
      </div>

      {passagem !== undefined && (
        <p className="text-sm">
          {new Date(passagem.em).toLocaleString('pt-BR')} ·{' '}
          {Math.round(passagem.confianca * 100)}% de confiança
          {passagem.reconhecida !== null && (
            <>
              {' '}
              · reconhecida como <strong>{passagem.reconhecida.nome}</strong> (
              {Math.round(passagem.reconhecida.semelhanca * 100)}% de
              semelhança)
            </>
          )}
        </p>
      )}

      {passagem !== undefined && (
        <section className="flex flex-col gap-2 border-t border-border pt-3">
          <span className="rotulo-hud text-accent">quem é?</span>
          {passagem.nome !== undefined && (
            <p className="text-xs text-muted-foreground">
              {passagem.nome === null
                ? 'Marcada como anônima.'
                : `Nomeada como ${passagem.nome}.`}
            </p>
          )}
          {passagem.reconhecivel ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(evento) => {
                evento.preventDefault()
                if (nome.trim() !== '') nomear(nome.trim())
              }}
            >
              <input
                value={nome}
                onChange={(evento) => {
                  setNome(evento.target.value)
                }}
                maxLength={40}
                placeholder="nome, ex.: José"
                className="w-56 border border-border bg-surface-muted px-2 py-1.5 text-sm outline-none focus-visible:border-accent"
              />
              <button
                type="submit"
                className="rotulo-hud cursor-pointer border border-accent-dim px-3 py-1.5 text-accent hover:border-accent"
              >
                dar nome
              </button>
              <button
                type="button"
                onClick={() => {
                  nomear(null)
                }}
                className="rotulo-hud cursor-pointer border border-border px-3 py-1.5 text-muted-foreground hover:border-border-strong"
              >
                deixar anônimo
              </button>
            </form>
          ) : (
            <p className="text-xs text-muted-foreground">
              O rosto não estava de frente nesta foto — sem ele não há o que
              reconhecer depois.
            </p>
          )}
        </section>
      )}

      {aviso !== undefined && <p className="text-xs text-state-ok">{aviso}</p>}
    </div>
  )
}
