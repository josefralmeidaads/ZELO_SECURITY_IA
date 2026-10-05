import {
  EventoDeNotificacaoSchema,
  type PedidoDeNotificacao,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'

export interface Vigilancia {
  /** Ligada: alguma câmera vigiando. Desligada é o padrão. */
  readonly ligada: boolean
  /** As escolhidas, por id; `null` = todas, inclusive as que entrarem depois. */
  readonly vigiadas: readonly string[] | null
  readonly cameras: readonly { id: string; nome: string }[]
}

type Pedir = (ligada: boolean, cameras?: readonly string[] | null) => void

/**
 * Quais câmeras ficam na vigilância contínua — nenhuma, uma, várias ou
 * todas —, **sempre à vista** (pedido do Jose em 2026-10-05: a lista só
 * aparecia depois de ligar a vigilância, e parecia não existir).
 *
 * Sem caixa de "ligar" separada: nenhuma marcada é desligada, que é o
 * padrão. "Todas" é diferente de marcar uma por uma: a câmera cadastrada
 * depois entra sozinha.
 *
 * Usada na camada de avisos e na de câmeras — a mesma escolha nas duas.
 */
export function EscolhaDaVigilancia({
  vigilancia,
  pedir,
  compacta = false,
}: {
  vigilancia: Vigilancia
  pedir: Pedir
  /** Numa linha só, para a camada de câmeras. */
  compacta?: boolean
}): React.JSX.Element {
  const { ligada, vigiadas, cameras } = vigilancia
  const todas = ligada && vigiadas === null
  const marcada = (id: string): boolean =>
    ligada && (vigiadas === null || vigiadas.includes(id))
  const quantas = cameras.filter((camera) => marcada(camera.id)).length

  const alternar = (id: string, ligar: boolean): void => {
    const atuais = cameras.map((camera) => camera.id).filter(marcada)
    const novas = ligar
      ? [...atuais, id]
      : atuais.filter((outra) => outra !== id)
    if (novas.length === 0) {
      // A última desmarcada: desliga, e a escolha fica guardada vazia.
      pedir(false, [])
      return
    }
    pedir(true, novas)
  }

  const resumo = !ligada
    ? 'nenhuma — desligada'
    : todas
      ? `todas (${String(cameras.length)}), e as novas entram sozinhas`
      : cameras
          .filter((camera) => marcada(camera.id))
          .map((camera) => camera.nome)
          .join(', ')

  const botao = (
    rotulo: string,
    ativo: boolean,
    aoClicar: () => void,
    titulo: string,
  ): React.JSX.Element => (
    <button
      type="button"
      onClick={aoClicar}
      aria-pressed={ativo}
      title={titulo}
      className={`rotulo-hud cursor-pointer border px-2 py-1 transition-colors duration-150 ${
        ativo
          ? 'border-accent bg-accent text-background'
          : 'border-accent-dim text-accent hover:border-accent'
      }`}
    >
      {rotulo}
    </button>
  )

  return (
    <div
      className={`flex gap-2 ${compacta ? 'flex-wrap items-center' : 'flex-col'}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="rotulo-hud text-muted-foreground">
          vigilância contínua
        </span>
        {botao(
          'nenhuma',
          !ligada,
          () => {
            pedir(false, [])
          },
          'Desliga a vigilância: cada câmera só avisa com o painel dela aberto',
        )}
        {botao(
          'todas',
          todas,
          () => {
            pedir(true, null)
          },
          'Todas as câmeras, inclusive as cadastradas depois',
        )}
        {!compacta && (
          <span className="text-xs text-muted-foreground">
            {quantas === 0 ? '' : `${String(quantas)} · `}
            {resumo}
          </span>
        )}
      </div>
      <div
        className={`flex flex-wrap gap-x-4 gap-y-1 ${compacta ? '' : 'pl-1'}`}
      >
        {cameras.map((camera) => (
          <label
            key={camera.id}
            className="flex cursor-pointer items-center gap-2 text-xs"
          >
            <input
              type="checkbox"
              checked={marcada(camera.id)}
              onChange={(evento) => {
                alternar(camera.id, evento.target.checked)
              }}
              className="h-4 w-4 accent-(--color-accent)"
            />
            <span>{camera.nome}</span>
          </label>
        ))}
        {cameras.length === 0 && (
          <span className="text-xs text-muted-foreground">
            nenhuma câmera cadastrada — veja o Config. Câmera (9)
          </span>
        )}
      </div>
    </div>
  )
}

/**
 * A vigilância pelo socket da camada de avisos — para quem não está nela (a
 * camada de câmeras). Devolve o estado e o jeito de mudá-lo.
 */
export function useVigilancia(): {
  vigilancia: Vigilancia | undefined
  pedir: Pedir
} {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [vigilancia, setVigilancia] = useState<Vigilancia | undefined>()

  useEffect(() => {
    const aberto = new WebSocket(enderecoDoSocket('/notificacoes'))
    socket.current = aberto
    aberto.onmessage = (mensagem: MessageEvent<string>) => {
      const evento = EventoDeNotificacaoSchema.safeParse(
        JSON.parse(mensagem.data),
      )
      if (!evento.success || evento.data.tipo !== 'estado') return
      setVigilancia({
        ligada: evento.data.vigilancia,
        vigiadas: evento.data.vigiadas ?? null,
        cameras: evento.data.camerasSalvas ?? [],
      })
    }
    return () => {
      socket.current = undefined
      aberto.close()
    }
  }, [])

  const pedir = useCallback<Pedir>((ligada, cameras) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return
    socket.current.send(
      JSON.stringify({
        tipo: 'vigilancia',
        ligada,
        ...(cameras === undefined
          ? {}
          : { cameras: cameras === null ? null : [...cameras] }),
      } satisfies PedidoDeNotificacao),
    )
  }, [])

  return { vigilancia, pedir }
}
