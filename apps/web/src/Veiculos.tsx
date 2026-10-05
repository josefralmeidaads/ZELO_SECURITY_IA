import {
  EventoDeNotificacaoSchema,
  type CanaisDaCampainha,
  type PassagemDaCamera,
  type PedidoDeNotificacao,
  type VeiculoConhecidoDoPainel,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket, enderecoHttp } from './api.js'
import { VeiculosDaFoto } from './VeiculosDaFoto.js'

const TIPO: Record<VeiculoConhecidoDoPainel['tipo'], string> = {
  carro: 'Carro',
  moto: 'Moto',
  veiculo: 'Veículo',
}

const CANAIS: readonly { chave: keyof CanaisDaCampainha; rotulo: string }[] = [
  { chave: 'zelo', rotulo: 'Zelo (PC e navegadores)' },
  { chave: 'alexa', rotulo: 'Alexa' },
  { chave: 'push', rotulo: 'push' },
  { chave: 'whatsapp', rotulo: 'WhatsApp' },
]

/**
 * "Veículos" — a Biometria dos carros e motos (pedido do Jose em 2026-10-02).
 *
 * Cada placa lida com certeza vira um cartão: as fotos das passagens, a placa
 * ampliada, o que a consulta trouxe e quantas vezes passou. O nome é **da
 * placa**: dar nome aqui é o mesmo que responder "sim" no WhatsApp, e é por
 * ela, e só por ela, que o Zelo reconhece da próxima vez — dois carros cinza
 * nunca se confundem.
 *
 * Sem nome primeiro: é a fila do "você conhece este veículo?".
 */
export function Veiculos(): React.JSX.Element {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [veiculos, setVeiculos] = useState<
    VeiculoConhecidoDoPainel[] | undefined
  >()
  const [canais, setCanais] = useState<CanaisDaCampainha | undefined>()
  const [resultado, setResultado] = useState<
    { mensagem: string; ok: boolean } | undefined
  >()
  // As passagens lidas, pelo id: é delas que vêm os outros veículos da foto.
  const [lidas, setLidas] = useState<Record<string, PassagemDaCamera>>({})

  useEffect(() => {
    const aberto = new WebSocket(enderecoDoSocket('/notificacoes'))
    socket.current = aberto
    aberto.onmessage = (mensagem: MessageEvent<string>) => {
      const evento = EventoDeNotificacaoSchema.safeParse(
        JSON.parse(mensagem.data),
      )
      if (!evento.success) return
      if (evento.data.tipo === 'estado') {
        setVeiculos(evento.data.veiculos)
        setCanais(evento.data.veiculo)
      } else if (evento.data.tipo === 'resultado') {
        setResultado(evento.data)
      } else if (evento.data.tipo === 'passagem') {
        const lida = evento.data
        setLidas((antes) => ({ ...antes, [lida.id]: lida }))
      }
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

  if (veiculos === undefined) {
    return <p className="text-sm text-muted-foreground">Carregando…</p>
  }

  const semNome = veiculos.filter((veiculo) => veiculo.nome === undefined)
  const comNome = veiculos.filter((veiculo) => veiculo.nome !== undefined)

  return (
    <div className="flex flex-col gap-5">
      {canais !== undefined && (
        <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2 border border-border px-3 py-2">
          <legend className="rotulo-hud px-1 text-accent">
            o aviso de veículo sai em
          </legend>
          {CANAIS.map(({ chave, rotulo }) => (
            <label
              key={chave}
              className="flex cursor-pointer items-center gap-2 text-sm"
            >
              <input
                type="checkbox"
                checked={canais[chave]}
                onChange={(evento) => {
                  pedir({
                    tipo: 'veiculo.canais',
                    canais: { ...canais, [chave]: evento.target.checked },
                  })
                }}
                className="h-4 w-4 accent-[var(--color-accent)]"
              />
              {rotulo}
            </label>
          ))}
        </fieldset>
      )}

      {resultado !== undefined && (
        <p
          className={`text-sm ${resultado.ok ? 'text-state-ok' : 'text-state-warn'}`}
          aria-live="polite"
        >
          {resultado.mensagem}
        </p>
      )}

      {veiculos.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nenhuma placa ainda. Quando um carro ou moto passar com a placa
          legível, ele aparece aqui para você dar o nome.
        </p>
      )}

      {semNome.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="rotulo-hud text-accent">
            {semNome.length === 1
              ? '1 placa espera nome'
              : `${String(semNome.length)} placas esperam nome`}
          </h3>
          <ul className="md:grid-cols-2 xl:grid-cols-3 grid gap-3">
            {semNome.map((veiculo) => (
              <CartaoDoVeiculo
                key={veiculo.placa}
                veiculo={veiculo}
                pedir={pedir}
                lidas={lidas}
              />
            ))}
          </ul>
        </section>
      )}

      {comNome.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="rotulo-hud text-accent">conhecidos</h3>
          <ul className="md:grid-cols-2 xl:grid-cols-3 grid gap-3">
            {comNome.map((veiculo) => (
              <CartaoDoVeiculo
                key={veiculo.placa}
                veiculo={veiculo}
                pedir={pedir}
                lidas={lidas}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function CartaoDoVeiculo({
  veiculo,
  pedir,
  lidas,
}: {
  veiculo: VeiculoConhecidoDoPainel
  pedir: (pedido: PedidoDeNotificacao) => void
  lidas: Readonly<Record<string, PassagemDaCamera>>
}): React.JSX.Element {
  const [nome, setNome] = useState(veiculo.nome ?? '')
  const [vista, setVista] = useState(0)
  const passagem = veiculo.passagens[vista] ?? veiculo.passagens[0]
  // A passagem à vista, para saber quem mais estava na foto.
  const naFoto =
    passagem === undefined ? undefined : lidas[passagem]?.veiculo?.naFoto
  useEffect(() => {
    if (passagem !== undefined) pedir({ tipo: 'passagem.ler', id: passagem })
  }, [passagem, pedir])
  const foto = (qual: string): string =>
    enderecoHttp(`/camera/fotos/${encodeURIComponent(passagem ?? '')}${qual}`)
  const quando = (iso: string): string =>
    new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })

  return (
    <li
      className={`flex flex-col gap-2 border p-3 ${veiculo.nome === undefined ? 'border-border' : 'border-state-ok'}`}
    >
      {passagem === undefined ? (
        <p className="text-xs text-muted-foreground">
          As fotos desta placa já saíram do arquivo.
        </p>
      ) : (
        <div className="grid grid-cols-[2fr_1fr] gap-2">
          <img
            src={foto('')}
            alt={`${TIPO[veiculo.tipo]} ${veiculo.placa} na câmera`}
            className="w-full border border-border"
            loading="lazy"
          />
          <img
            src={foto('/placa')}
            alt={`A placa ${veiculo.placa} ampliada`}
            className="w-full self-center border border-border"
            loading="lazy"
          />
        </div>
      )}
      {veiculo.passagens.length > 1 && (
        <div className="flex flex-wrap gap-1" aria-label="Outras passagens">
          {veiculo.passagens.slice(0, 8).map((id, indice) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setVista(indice)
              }}
              className={`rotulo-hud cursor-pointer border px-2 py-0.5 ${indice === vista ? 'border-accent text-accent' : 'border-border text-muted-foreground'}`}
            >
              {indice + 1}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-0.5">
        <p className="font-semibold text-base">
          {TIPO[veiculo.tipo]} · {veiculo.placa}
          {veiculo.nome === undefined ? '' : ` · ${veiculo.nome}`}
        </p>
        <p className="text-sm">
          {[veiculo.modelo, veiculo.cor].filter(Boolean).join(' · ') ||
            'sem consulta'}
        </p>
        {veiculo.caracteristicas !== undefined && (
          <p className="text-xs text-muted-foreground">
            {veiculo.caracteristicas}
          </p>
        )}
        {veiculo.fipe !== undefined && (
          <p className="text-xs text-muted-foreground">FIPE {veiculo.fipe}</p>
        )}
        <p className="text-xs text-state-warn">
          ● situação não consultada — a fonte gratuita
          {veiculo.fonte === undefined ? '' : ` (${veiculo.fonte})`} não diz
          roubo, furto nem licenciamento
        </p>
        <p className="text-xs">
          {veiculo.avistamentos}{' '}
          {veiculo.avistamentos === 1 ? 'passagem' : 'passagens'} ·{' '}
          {veiculo.confirmacoes}{' '}
          {veiculo.confirmacoes === 1 ? 'confirmação' : 'confirmações'} · última{' '}
          {quando(veiculo.ultimaVez)}
          {veiculo.ultimaCamera === undefined
            ? ''
            : ` no ${veiculo.ultimaCamera}`}
        </p>
      </div>

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(evento) => {
          evento.preventDefault()
          if (nome.trim() === '') return
          pedir({
            tipo: 'veiculo.renomear',
            placa: veiculo.placa,
            nome: nome.trim(),
          })
        }}
      >
        <input
          value={nome}
          onChange={(evento) => {
            setNome(evento.target.value)
          }}
          maxLength={40}
          placeholder={`nome do ${TIPO[veiculo.tipo].toLowerCase()} — ex.: Palio do José`}
          aria-label={`Nome do veículo de placa ${veiculo.placa}`}
          className="min-w-0 flex-1 border border-border bg-surface-muted px-2 py-1.5 text-base outline-none focus-visible:border-accent"
        />
        <button
          type="submit"
          disabled={nome.trim() === '' || nome.trim() === veiculo.nome}
          className="rotulo-hud cursor-pointer border border-accent-dim px-3 py-1.5 text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
        >
          {veiculo.nome === undefined ? 'salvar' : 'renomear'}
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            pedir({ tipo: 'veiculo.consultar', placa: veiculo.placa })
          }}
          className="rotulo-hud cursor-pointer border border-border px-3 py-1.5 text-muted-foreground hover:border-accent-dim"
          title="Consultar a placa de novo — modelo, ano, cor"
        >
          consultar de novo
        </button>
        {veiculo.nome !== undefined && (
          <button
            type="button"
            onClick={() => {
              setNome('')
              pedir({
                tipo: 'veiculo.renomear',
                placa: veiculo.placa,
                nome: null,
              })
            }}
            className="rotulo-hud cursor-pointer border border-border px-3 py-1.5 text-muted-foreground hover:border-accent-dim"
          >
            tirar o nome
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            if (
              window.confirm(
                `Esquecer a placa ${veiculo.placa}? Nome, consulta e contagem somem; as fotos ficam nas passagens.`,
              )
            ) {
              pedir({ tipo: 'veiculo.esquecer', placa: veiculo.placa })
            }
          }}
          className="rotulo-hud cursor-pointer border border-border px-3 py-1.5 text-state-error hover:border-state-error"
        >
          esquecer
        </button>
      </div>
      {naFoto !== undefined && passagem !== undefined && (
        <VeiculosDaFoto naFoto={naFoto} fotoInteira={foto('')} pedir={pedir} />
      )}
    </li>
  )
}
