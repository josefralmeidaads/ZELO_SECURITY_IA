import {
  EventoDoAlarmeSchema,
  type EventoDoAlarme,
  type PedidoDoAlarme,
} from '@zelo/contracts'
import { cn } from '@zelo/ui'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'

const RECONEXAO_MS = 2_000
/** Quanto o "confirmar desarme" fica à espera do segundo toque. */
const CONFIRMACAO_MS = 5_000

function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * O cartão do alarme: armar e desarmar a central do lugar (2026-10-07).
 *
 * **O que aparece é o que a central disse.** O toque em "armar" não muda o
 * estado na tela: põe o carregando, e o "armado" só vem quando a API volta
 * com a confirmação da central — ou a frase do motivo, se ela não armou.
 *
 * **Os dois botões mandam sempre** (pedido do Jose): o estado lido não trava
 * nenhum. E **armar é forçado**: com setor aberto, a API anula o setor e arma
 * — o cartão diz quais ficaram fora da proteção.
 *
 * Parado, não custa nada: um socket aberto e nenhum relógio. A central é lida
 * ao abrir o painel, ao voltar à aba e depois de cada comando.
 *
 * Desarmar pede um segundo toque: o cartão fica na tela de repouso, ao
 * alcance de um esbarrão no celular, e desarmar é o lado que abre a guarda.
 */
export function Alarme(): React.JSX.Element | null {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [estado, setEstado] = useState<EventoDoAlarme | undefined>()
  const [confirmando, setConfirmando] = useState(false)
  const desistir = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const pedir = useCallback((tipo: PedidoDoAlarme['tipo']) => {
    if (socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify({ tipo } satisfies PedidoDoAlarme))
    }
  }, [])

  useEffect(() => {
    let viva = true
    let espera: ReturnType<typeof setTimeout> | undefined

    const abrir = (): void => {
      const aberto = new WebSocket(enderecoDoSocket('/alarme'))
      socket.current = aberto
      aberto.onmessage = (mensagem: MessageEvent<string>) => {
        const evento = EventoDoAlarmeSchema.safeParse(JSON.parse(mensagem.data))
        if (evento.success) setEstado(evento.data)
      }
      aberto.onclose = () => {
        if (socket.current === aberto) socket.current = undefined
        if (viva) espera = setTimeout(abrir, RECONEXAO_MS)
      }
    }
    abrir()

    // De volta à aba: alguém pode ter armado no teclado da central.
    const aoVoltar = (): void => {
      if (document.visibilityState === 'visible') pedir('atualizar')
    }
    document.addEventListener('visibilitychange', aoVoltar)

    return () => {
      viva = false
      clearTimeout(espera)
      clearTimeout(desistir.current)
      document.removeEventListener('visibilitychange', aoVoltar)
      socket.current?.close()
    }
  }, [pedir])

  const desarmar = useCallback(() => {
    clearTimeout(desistir.current)
    if (!confirmando) {
      setConfirmando(true)
      desistir.current = setTimeout(() => {
        setConfirmando(false)
      }, CONFIRMACAO_MS)
      return
    }
    setConfirmando(false)
    pedir('desarmar')
  }, [confirmando, pedir])

  if (estado === undefined) return null

  const { situacao, aguardando, falha, lidaEm, setoresAnulados } = estado
  const ocupado = aguardando !== null
  const comando = aguardando === 'armar' || aguardando === 'desarmar'

  return (
    <section
      aria-label="Alarme"
      className="anima-entrar max-w-sm w-full border border-border bg-surface/40 px-4 py-3"
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            'h-2 w-2 shrink-0 rounded-full',
            situacao === 'armado' ? 'bg-state-ok' : 'bg-border-strong',
          )}
        />
        <h2 className="rotulo-hud">alarme</h2>
        <p
          role="status"
          aria-live="polite"
          className={cn(
            'ml-auto text-sm tracking-[0.18em] uppercase',
            situacao === 'armado' ? 'text-state-ok' : 'text-foreground',
          )}
        >
          {situacao ?? (ocupado ? 'lendo…' : '—')}
        </p>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <BotaoDoAlarme
          aoClicar={() => {
            pedir('armar')
          }}
          desligado={ocupado}
          carregando={aguardando === 'armar'}
        >
          {aguardando === 'armar' ? 'armando' : 'armar'}
        </BotaoDoAlarme>
        <BotaoDoAlarme
          aoClicar={desarmar}
          desligado={ocupado}
          carregando={aguardando === 'desarmar'}
          atencao={confirmando}
        >
          {aguardando === 'desarmar'
            ? 'desarmando'
            : confirmando
              ? 'confirmar desarme'
              : 'desarmar'}
        </BotaoDoAlarme>
      </div>

      {comando && (
        <p className="mt-2 text-2xs text-muted-foreground">
          aguardando a central responder…
        </p>
      )}

      {situacao === 'armado' && setoresAnulados.length > 0 && !comando && (
        <p role="status" className="mt-2 text-xs text-state-warn">
          {setoresAnulados.length === 1
            ? `Armado com o setor ${String(setoresAnulados[0])} anulado: estava aberto e fica fora da proteção até desarmar.`
            : `Armado com os setores ${setoresAnulados.join(', ')} anulados: estavam abertos e ficam fora da proteção até desarmar.`}
        </p>
      )}

      {falha !== null && !ocupado && (
        <p role="alert" className="mt-2 text-xs text-state-error">
          {falha}
        </p>
      )}

      {!comando && (
        <p className="mt-2 flex items-center gap-2 text-2xs text-muted-foreground">
          {lidaEm === null ? (
            <span>a central ainda não respondeu</span>
          ) : (
            <span data-numerico>central lida às {hora(lidaEm)}</span>
          )}
          <button
            type="button"
            onClick={() => {
              pedir('atualizar')
            }}
            disabled={ocupado}
            className="rotulo-hud ml-auto cursor-pointer text-accent disabled:cursor-wait disabled:opacity-60"
          >
            {aguardando === 'ler' ? 'lendo…' : 'atualizar'}
          </button>
        </p>
      )}
    </section>
  )
}

function BotaoDoAlarme({
  children,
  aoClicar,
  desligado,
  carregando,
  atencao = false,
}: {
  children: React.ReactNode
  aoClicar: () => void
  desligado: boolean
  carregando: boolean
  atencao?: boolean
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={aoClicar}
      disabled={desligado}
      aria-busy={carregando}
      className={cn(
        'rotulo-hud flex min-h-11 cursor-pointer items-center justify-center gap-2 border px-3 py-2 transition-colors duration-150 disabled:cursor-default disabled:opacity-50',
        atencao
          ? 'border-state-warn text-state-warn'
          : 'border-accent-dim text-accent hover:border-accent',
        carregando && 'disabled:cursor-wait disabled:opacity-100',
      )}
    >
      {carregando && (
        <span
          aria-hidden
          className="animate-spin h-3 w-3 shrink-0 rounded-full border-2 border-accent-dim border-t-accent"
        />
      )}
      {children}
    </button>
  )
}
