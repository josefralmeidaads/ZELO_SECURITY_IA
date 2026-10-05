import type { PassagemDaCamera } from '@zelo/contracts'
import { useState } from 'react'

import { enderecoHttp } from './api.js'
import { SituacaoDoEnvio } from './SituacaoDoEnvio.js'
import { useEnvio, type Enviar } from './use-notificacoes.js'

type NaFoto = NonNullable<NonNullable<PassagemDaCamera['veiculo']>['naFoto']>

const TIPO: Record<NaFoto[number]['tipo'], string> = {
  carro: 'Carro',
  moto: 'Moto',
  veiculo: 'Veículo',
}

/**
 * Os outros veículos da mesma foto, cada um com o próprio nome — pedido do
 * Jose em 2026-10-05: o caminhão e o Palio no mesmo quadro, e só dava para
 * nomear o Palio.
 *
 * Cada veículo tem a sua passagem (a ponte separa um por um); aqui ele
 * aparece com o recorte dele na foto, a foto ampliada que a ponte tirou e o
 * campo do nome. Com placa lida com certeza, o nome vai para a placa; sem
 * ela, fica só naquela passagem — o Zelo não reconhece veículo pela cor.
 */
export function VeiculosDaFoto({
  naFoto,
  fotoInteira,
  enviar,
}: {
  naFoto: NaFoto
  /** A foto inteira desta passagem — de onde sai o recorte de cada um. */
  fotoInteira: string
  enviar: Enviar
}): React.JSX.Element | null {
  const outros = naFoto
    .filter((veiculo) => !veiculo.esta)
    .toSorted((a, b) => a.caixa.x - b.caixa.x)
  if (outros.length === 0) return null
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-3">
      <h4 className="rotulo-hud text-accent">
        {outros.length === 1
          ? 'outro veículo nesta foto'
          : `outros ${String(outros.length)} veículos nesta foto`}
      </h4>
      <ul className="flex flex-col gap-2">
        {outros.map((veiculo) => (
          <CartaoDoOutro
            key={veiculo.id}
            veiculo={veiculo}
            fotoInteira={fotoInteira}
            enviar={enviar}
          />
        ))}
      </ul>
    </section>
  )
}

function CartaoDoOutro({
  veiculo,
  fotoInteira,
  enviar,
}: {
  veiculo: NaFoto[number]
  fotoInteira: string
  enviar: Enviar
}): React.JSX.Element {
  const { estado, mandar } = useEnvio(enviar)
  const [nome, setNome] = useState(veiculo.nome ?? '')
  const [semAmpliada, setSemAmpliada] = useState(false)
  const ampliada = enderecoHttp(
    `/camera/fotos/${encodeURIComponent(veiculo.id)}/placa`,
  )
  const { x, y, w, h, confianca } = veiculo.caixa
  const posicao = (inicio: number, tamanho: number): string =>
    tamanho >= 1 ? '0%' : `${String((inicio / (1 - tamanho)) * 100)}%`
  const quem = [
    TIPO[veiculo.tipo],
    confianca === undefined
      ? undefined
      : `${String(Math.round(confianca * 100))}%`,
    veiculo.placaCerta && veiculo.placa !== undefined
      ? veiculo.placa
      : 'placa não lida',
    veiculo.cor,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <li className="flex flex-wrap gap-2 border border-border p-2">
      <div
        role="img"
        aria-label={`${TIPO[veiculo.tipo]} na foto`}
        className="h-20 w-28 shrink-0 border border-border bg-no-repeat"
        style={{
          backgroundImage: `url("${fotoInteira}")`,
          backgroundSize: `${String(100 / Math.max(0.01, w))}% ${String(100 / Math.max(0.01, h))}%`,
          backgroundPosition: `${posicao(x, w)} ${posicao(y, h)}`,
        }}
      />
      {veiculo.temAmpliada && !semAmpliada && (
        <img
          src={ampliada}
          alt={
            veiculo.ampliadaEPlaca
              ? `A placa ${veiculo.placa ?? ''} ampliada`
              : `${TIPO[veiculo.tipo]} ampliado`
          }
          className="h-20 w-auto max-w-40 shrink-0 border border-border object-contain"
          loading="lazy"
          onError={() => {
            setSemAmpliada(true)
          }}
        />
      )}
      <form
        className="flex min-w-48 flex-1 flex-col gap-1.5"
        onSubmit={(evento) => {
          evento.preventDefault()
          if (nome.trim() === '' || estado === 'salvando') return
          mandar({
            tipo: 'passagem.nomear',
            id: veiculo.id,
            conhece: true,
            nome: nome.trim(),
          })
        }}
      >
        <span className="text-xs">
          {quem}
          {veiculo.nome === undefined ? '' : ` · ${veiculo.nome}`}
        </span>
        {!veiculo.placaCerta && (
          <span className="text-2xs text-muted-foreground">
            sem placa lida: o nome fica só nesta passagem
          </span>
        )}
        <div className="flex flex-wrap gap-2">
          <input
            value={nome}
            onChange={(evento) => {
              setNome(evento.target.value)
            }}
            maxLength={40}
            placeholder={`nome do ${TIPO[veiculo.tipo].toLowerCase()}`}
            aria-label={`Nome do ${TIPO[veiculo.tipo].toLowerCase()}`}
            className="min-w-0 flex-1 border border-border bg-surface-muted px-2 py-1 text-base outline-none focus-visible:border-accent"
          />
          <button
            type="submit"
            disabled={
              nome.trim() === '' ||
              nome.trim() === veiculo.nome ||
              estado === 'salvando'
            }
            className="rotulo-hud cursor-pointer border border-accent-dim px-3 py-1 text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            salvar
          </button>
        </div>
        <SituacaoDoEnvio estado={estado} />
      </form>
    </li>
  )
}
