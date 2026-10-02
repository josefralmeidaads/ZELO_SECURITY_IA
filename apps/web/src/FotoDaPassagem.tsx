import {
  EventoDeNotificacaoSchema,
  type EventoDeNotificacao,
  type PedidoDeNotificacao,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket, enderecoHttp } from './api.js'

type Passagem = Extract<EventoDeNotificacao, { tipo: 'passagem' }>

/**
 * Uma passagem pela câmera: a foto inteira, a pessoa de perto, e quem é.
 *
 * É o que o push abre quando é tocado. O push sai na detecção, e a foto só
 * quando a pessoa entra inteira no quadro — então a tela pode abrir antes da
 * foto existir, e ela aparece sozinha quando chega (a passagem é empurrada de
 * novo pelo socket).
 *
 * "Você conhece esta pessoa?" faz o mesmo que o SIM/NÃO do WhatsApp — um
 * caminho só, `nomear` na API. Com nome, o Zelo aprende: pelo rosto, para
 * sempre; pela roupa, por algumas horas.
 */
export function FotoDaPassagem({ id }: { id: string }): React.JSX.Element {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [passagem, setPassagem] = useState<Passagem | undefined>()
  const [aviso, setAviso] = useState<{ texto: string; ok: boolean }>()
  const [conhece, setConhece] = useState<'' | 'sim' | 'nao'>('')
  const [nome, setNome] = useState('')
  // Passagem de carro ou moto: a mesma tela, com placa no lugar do rosto.
  const veiculo = passagem?.veiculo
  const tipo =
    veiculo === undefined
      ? undefined
      : { carro: 'carro', moto: 'moto', veiculo: 'veículo' }[veiculo.tipo]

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
        setAviso({ texto: evento.data.mensagem, ok: evento.data.ok })
      }
    }
    return () => {
      socket.current = undefined
      aberto.close()
    }
  }, [id])

  const responder = useCallback(() => {
    if (conhece === '') {
      setAviso({ texto: 'Escolha Sim ou Não.', ok: false })
      return
    }
    const pedido: PedidoDeNotificacao =
      conhece === 'sim'
        ? { tipo: 'passagem.nomear', id, conhece: true, nome: nome.trim() }
        : { tipo: 'passagem.nomear', id, conhece: false }
    socket.current?.send(JSON.stringify(pedido))
  }, [conhece, id, nome])

  // A versão muda quando a foto chega: sem ela, o navegador guardaria o 404
  // de quando a tela abriu antes da foto existir.
  const versao = passagem?.temFoto === true ? 'f' : 'p'
  const foto = (qual: string): string => {
    const base = enderecoHttp(`/camera/fotos/${encodeURIComponent(id)}${qual}`)
    return `${base}${base.includes('?') ? '&' : '?'}v=${versao}`
  }

  return (
    <div className="flex flex-col gap-4">
      {passagem !== undefined && !passagem.temFoto ? (
        <p className="text-sm text-muted-foreground">
          {tipo === undefined
            ? 'Pessoa detectada — a foto sai quando ela entrar inteira no quadro…'
            : `${tipo.charAt(0).toUpperCase()}${tipo.slice(1)} detectado — a foto sai quando a placa for lida…`}
        </p>
      ) : (
        <div
          className={`grid gap-3 ${passagem?.temRostoIA === true ? 'md:grid-cols-[2fr_1fr_1fr]' : 'md:grid-cols-[2fr_1fr]'}`}
        >
          <figure className="flex flex-col gap-1">
            <img
              src={foto('')}
              alt="O quadro inteiro, com a pessoa marcada"
              className="w-full border border-border"
            />
            <figcaption className="rotulo-hud">foto original</figcaption>
          </figure>
          {passagem?.temRecorte !== false && (
            <figure className="flex flex-col gap-1">
              <img
                src={foto(veiculo === undefined ? '/rosto' : '/placa')}
                alt={
                  veiculo === undefined
                    ? 'A pessoa de perto'
                    : 'A placa de perto'
                }
                className="w-full border border-border"
              />
              <figcaption className="rotulo-hud">
                {veiculo !== undefined
                  ? veiculo.ampliadaEPlaca
                    ? `placa ampliada${veiculo.placa === undefined ? '' : ` — lida: ${veiculo.placa}`}`
                    : `${tipo ?? 'veículo'} ampliado — a placa não estava legível`
                  : passagem?.rostoVisivel === true
                    ? 'rosto ampliado'
                    : 'pessoa ampliada — o rosto não estava de frente'}
              </figcaption>
            </figure>
          )}
          {passagem?.temRostoIA === true && (
            <figure className="flex flex-col gap-1">
              <img
                src={foto('/rosto-ia')}
                alt="O rosto ampliado refeito por IA"
                className="w-full border border-state-warn"
              />
              <figcaption className="rotulo-hud text-state-warn">
                melhorada por IA — os detalhes do rosto são desenhados pelo
                modelo; confira na foto ampliada antes de dar o nome
              </figcaption>
            </figure>
          )}
        </div>
      )}

      {veiculo !== undefined && (
        <div className="flex flex-col gap-0.5 text-sm">
          <p className="font-semibold text-base">
            {tipo === undefined
              ? ''
              : `${tipo.charAt(0).toUpperCase()}${tipo.slice(1)}`}
            {veiculo.placa === undefined
              ? ' · placa não legível'
              : ` · ${veiculo.placa}${veiculo.placaCerta ? '' : ' (incerta)'}`}
            {veiculo.conhecido == null ? '' : ` · ${veiculo.conhecido}`}
          </p>
          <p>{[veiculo.modelo, veiculo.cor].filter(Boolean).join(' · ')}</p>
          {veiculo.caracteristicas !== undefined && (
            <p className="text-xs text-muted-foreground">
              {veiculo.caracteristicas}
            </p>
          )}
          {veiculo.fipe !== undefined && (
            <p className="text-xs text-muted-foreground">FIPE {veiculo.fipe}</p>
          )}
          <p className="text-xs text-state-warn">
            ● situação não consultada — a fonte gratuita não diz roubo, furto
            nem licenciamento
          </p>
        </div>
      )}

      {passagem !== undefined && (
        <p className="text-sm">
          {passagem.camera === undefined ? '' : `Câmera ${passagem.camera} · `}
          {new Date(passagem.em).toLocaleString('pt-BR')} ·{' '}
          {Math.round(passagem.confianca * 100)}% de confiança
          {passagem.reconhecida !== null && (
            <>
              {' '}
              · reconhecida como <strong>{passagem.reconhecida.nome}</strong>
              {passagem.reconhecida.por === 'aparencia' ? ' (pela roupa)' : ''}
            </>
          )}
        </p>
      )}

      {passagem !== undefined && (
        <form
          className="flex flex-col gap-3 border-t border-border pt-3"
          onSubmit={(evento) => {
            evento.preventDefault()
            responder()
          }}
        >
          {passagem.nome !== undefined && (
            <p className="text-xs text-muted-foreground">
              {passagem.nome === null
                ? 'Marcada como desconhecida.'
                : `Nomeada como ${passagem.nome}.`}
            </p>
          )}
          <label className="flex flex-col gap-1">
            <span className="rotulo-hud text-accent">
              {tipo === undefined
                ? 'você conhece esta pessoa?'
                : `você conhece est${tipo === 'moto' ? 'a moto' : `e ${tipo}`}?`}
            </span>
            <select
              value={conhece}
              onChange={(evento) => {
                const escolha = evento.target.value as '' | 'sim' | 'nao'
                setConhece(escolha)
                // Já tem nome — dado antes pelo dono, ou reconhecido, mesmo
                // com semelhança baixa ou só pela roupa: o Sim vem com ele
                // escrito. Do zero, só para quem o Zelo não conhece.
                const conhecido =
                  passagem.nome ??
                  passagem.veiculo?.conhecido ??
                  passagem.reconhecida?.nome
                if (escolha === 'sim' && nome === '' && conhecido) {
                  setNome(conhecido)
                }
              }}
              className="w-56 cursor-pointer border border-border bg-surface-muted px-2 py-2 text-base outline-none focus-visible:border-accent"
            >
              <option value="">escolha…</option>
              <option value="sim">Sim</option>
              <option value="nao">Não</option>
            </select>
          </label>
          {conhece === 'sim' && (
            <label className="flex flex-col gap-1">
              <span className="rotulo-hud">nome</span>
              <input
                value={nome}
                onChange={(evento) => {
                  setNome(evento.target.value)
                }}
                maxLength={40}
                placeholder={
                  veiculo === undefined ? 'ex.: José' : 'ex.: Palio do José'
                }
                // 16px: abaixo disso o Safari do iPhone dá zoom ao focar.
                className="w-72 border border-border bg-surface-muted px-2 py-2 text-base outline-none focus-visible:border-accent"
              />
            </label>
          )}
          {veiculo !== undefined && !veiculo.placaCerta && (
            <p className="text-xs text-muted-foreground">
              A placa não foi lida com certeza: o nome fica só nesta passagem. O
              Zelo só reconhece veículo pela placa.
            </p>
          )}
          {veiculo === undefined &&
            !passagem.reconhecivel &&
            passagem.temFoto && (
              <p className="text-xs text-muted-foreground">
                Esta foto não serve para reconhecer depois; o nome fica só nesta
                passagem.
              </p>
            )}
          <button
            type="submit"
            className="rotulo-hud w-fit cursor-pointer border border-accent-dim px-4 py-2 text-accent hover:border-accent"
          >
            ensinar ao Zelo
          </button>
        </form>
      )}

      {aviso !== undefined && (
        <p
          className={`text-sm ${aviso.ok ? 'text-state-ok' : 'text-state-warn'}`}
        >
          {aviso.texto}
        </p>
      )}
    </div>
  )
}
