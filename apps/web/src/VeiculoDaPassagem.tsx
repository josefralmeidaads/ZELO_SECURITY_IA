import type { PassagemDaCamera } from '@zelo/contracts'
import { useState } from 'react'

import { enderecoHttp } from './api.js'
import { SituacaoDoEnvio } from './SituacaoDoEnvio.js'
import { useEnvio, type Enviar } from './use-notificacoes.js'
import { VeiculosDaFoto } from './VeiculosDaFoto.js'

type Veiculo = NonNullable<PassagemDaCamera['veiculo']>

const NOME: Record<Veiculo['tipo'], { nome: string; este: string }> = {
  carro: { nome: 'carro', este: 'este carro' },
  moto: { nome: 'moto', este: 'esta moto' },
  veiculo: { nome: 'veículo', este: 'este veículo' },
}

/**
 * A passagem de um carro ou moto — o que o push de veículo abre (2026-10-02).
 *
 * A tela da pessoa tratava o carro como gente: "pessoa ampliada", "você
 * conhece esta pessoa?" e a foto do rosto, que veículo não tem. Aqui é a foto
 * e a **placa** ampliada, o que a consulta trouxe, e o nome — que vai para a
 * placa, como no WhatsApp e na tela Veículos.
 */
export function VeiculoDaPassagem({
  passagem,
  veiculo,
  enviar,
  aviso,
  aoAbrirVeiculos,
  aoRespondida,
}: {
  passagem: PassagemDaCamera
  veiculo: Veiculo
  enviar: Enviar
  aviso: { texto: string; ok: boolean } | undefined
  aoAbrirVeiculos?: () => void
  /** Numa lista: depois do "salvo", o veículo sai dela. */
  aoRespondida?: (() => void) | undefined
}): React.JSX.Element {
  const { estado, mandar } = useEnvio(enviar, aoRespondida)
  const salvando = estado === 'salvando'
  const { nome: tipo, este } = NOME[veiculo.tipo]
  const Tipo = `${tipo.charAt(0).toUpperCase()}${tipo.slice(1)}`
  const [conhece, setConhece] = useState<'' | 'sim' | 'nao'>('')
  const [nome, setNome] = useState('')
  const [erro, setErro] = useState<string | undefined>()

  const versao = passagem.temFoto ? 'f' : 'p'
  const foto = (qual: string): string => {
    const base = enderecoHttp(
      `/camera/fotos/${encodeURIComponent(passagem.id)}${qual}`,
    )
    return `${base}${base.includes('?') ? '&' : '?'}v=${versao}`
  }
  const conhecido = passagem.nome ?? veiculo.conhecido ?? undefined
  // Perfil `essencial`: ninguém lê a placa, e a foto é só informativa.
  const nomeavel = passagem.nomeavel !== false

  return (
    <div className="flex flex-col gap-4">
      {!passagem.temFoto ? (
        <p className="text-sm text-muted-foreground">
          {Tipo} detectado —{' '}
          {nomeavel
            ? 'a foto sai quando a placa for lida…'
            : 'a foto sai quando ele entrar inteiro no quadro…'}
        </p>
      ) : (
        <div className="md:grid-cols-[2fr_1fr] grid gap-3">
          <figure className="flex flex-col gap-1">
            <img
              src={foto('')}
              alt={`O quadro inteiro, com o ${tipo} marcado`}
              className="w-full border border-border"
            />
            <figcaption className="rotulo-hud">foto original</figcaption>
          </figure>
          {passagem.temRecorte && (
            <figure className="flex flex-col gap-1">
              <img
                src={foto('/placa')}
                alt={
                  veiculo.ampliadaEPlaca
                    ? `A placa ${veiculo.placa ?? ''} ampliada`
                    : `O ${tipo} ampliado`
                }
                className="w-full border border-border"
              />
              <figcaption className="rotulo-hud">
                {veiculo.ampliadaEPlaca
                  ? `placa ampliada${veiculo.placa === undefined ? '' : ` — lida: ${veiculo.placa}`}`
                  : nomeavel
                    ? `${tipo} ampliado — a placa não estava legível`
                    : `${tipo} ampliado`}
              </figcaption>
            </figure>
          )}
        </div>
      )}

      <div className="flex flex-col gap-0.5">
        <p className="font-semibold text-base">
          {Tipo}
          {veiculo.placa === undefined
            ? nomeavel
              ? ' · placa não legível'
              : ''
            : ` · ${veiculo.placa}${veiculo.placaCerta ? '' : ' (incerta)'}`}
          {conhecido == null ? '' : ` · ${conhecido}`}
        </p>
        {(veiculo.modelo !== undefined || veiculo.cor !== undefined) && (
          <p className="text-sm">
            {[
              veiculo.modelo,
              veiculo.cor === undefined ? undefined : `cor ${veiculo.cor}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        {veiculo.caracteristicas !== undefined && (
          <p className="text-xs text-muted-foreground">
            {veiculo.caracteristicas}
          </p>
        )}
        {veiculo.fipe !== undefined && (
          <p className="text-xs text-muted-foreground">FIPE {veiculo.fipe}</p>
        )}
        {nomeavel && (
          <p className="text-xs text-state-warn">
            ● situação não consultada — a fonte gratuita não diz roubo, furto
            nem licenciamento
          </p>
        )}
        <p className="text-sm">
          {passagem.camera === undefined ? '' : `Câmera ${passagem.camera} · `}
          {new Date(passagem.em).toLocaleString('pt-BR')} ·{' '}
          {Math.round(passagem.confianca * 100)}% de confiança
        </p>
      </div>

      {!nomeavel && (
        <p className="text-xs text-muted-foreground">
          Foto informativa — este Zelo está no perfil essencial, que não lê
          placas.
        </p>
      )}

      {nomeavel && (
        <form
          className="flex flex-col gap-3 border-t border-border pt-3"
          onSubmit={(evento) => {
            evento.preventDefault()
            if (conhece === '') {
              setErro('Escolha Sim ou Não.')
              return
            }
            if (conhece === 'sim' && nome.trim() === '') {
              setErro(
                `Diga o nome d${tipo === 'moto' ? 'a' : 'o'} ${tipo}, ou escolha "Não".`,
              )
              return
            }
            setErro(undefined)
            mandar(
              conhece === 'sim'
                ? {
                    tipo: 'passagem.nomear',
                    id: passagem.id,
                    conhece: true,
                    nome: nome.trim(),
                  }
                : { tipo: 'passagem.nomear', id: passagem.id, conhece: false },
            )
          }}
        >
          {passagem.nome !== undefined && (
            <p className="text-xs text-muted-foreground">
              {passagem.nome === null
                ? `Marcado como ${tipo} desconhecido.`
                : `Nomeado como ${passagem.nome}.`}
            </p>
          )}
          <label className="flex flex-col gap-1">
            <span className="rotulo-hud text-accent">você conhece {este}?</span>
            <select
              value={conhece}
              onChange={(evento) => {
                const escolha = evento.target.value as '' | 'sim' | 'nao'
                setConhece(escolha)
                if (escolha === 'sim' && nome === '' && conhecido != null) {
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
              <span className="rotulo-hud">
                nome d{tipo === 'moto' ? 'a' : 'o'} {tipo}
              </span>
              <input
                value={nome}
                onChange={(evento) => {
                  setNome(evento.target.value)
                }}
                maxLength={40}
                placeholder={
                  tipo === 'moto' ? 'ex.: Moto do Bruno' : 'ex.: Palio do José'
                }
                // 16px: abaixo disso o Safari do iPhone dá zoom ao focar.
                className="w-72 border border-border bg-surface-muted px-2 py-2 text-base outline-none focus-visible:border-accent"
              />
            </label>
          )}
          {!veiculo.placaCerta && (
            <p className="text-xs text-muted-foreground">
              A placa não foi lida com certeza: o nome fica só nesta passagem. O
              Zelo só reconhece {tipo === 'moto' ? 'a moto' : `o ${tipo}`} pela
              placa.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={salvando}
              className="rotulo-hud w-fit cursor-pointer border border-accent-dim px-4 py-2 text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              salvar
            </button>
            {aoAbrirVeiculos !== undefined && (
              <button
                type="button"
                onClick={aoAbrirVeiculos}
                className="rotulo-hud w-fit cursor-pointer border border-border px-4 py-2 text-muted-foreground hover:border-accent-dim"
              >
                abrir a tela Veículos
              </button>
            )}
          </div>
          <SituacaoDoEnvio estado={estado} />
        </form>
      )}

      {nomeavel && veiculo.naFoto !== undefined && passagem.temFoto && (
        <VeiculosDaFoto
          naFoto={veiculo.naFoto}
          fotoInteira={foto('')}
          enviar={enviar}
        />
      )}

      {(erro ?? aviso) !== undefined && (
        <p
          className={`text-sm ${erro === undefined && aviso?.ok === true ? 'text-state-ok' : 'text-state-warn'}`}
        >
          {erro ?? aviso?.texto}
        </p>
      )}
    </div>
  )
}
