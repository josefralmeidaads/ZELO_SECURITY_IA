import type { EventoDeNotificacao } from '@zelo/contracts'
import { useState } from 'react'

import { enderecoHttp } from './api.js'
import { PessoasDaPassagem } from './PessoasDaPassagem.js'
import { SituacaoDoEnvio } from './SituacaoDoEnvio.js'
import { useEnvio, useNotificacoes } from './use-notificacoes.js'
import { VeiculoDaPassagem } from './VeiculoDaPassagem.js'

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
export function FotoDaPassagem({
  id,
  aoSaberOQueE,
  aoAbrirVeiculos,
}: {
  id: string
  /**
   * Pessoa ou veículo — o título da camada muda junto ("Carro na câmera").
   * O push é o mesmo `?foto=`; quem decide a tela é a passagem.
   */
  aoSaberOQueE?: (tipo: 'pessoa' | 'carro' | 'moto' | 'veiculo') => void
  aoAbrirVeiculos?: () => void
}): React.JSX.Element {
  const [passagem, setPassagem] = useState<Passagem | undefined>()
  const [aviso, setAviso] = useState<{ texto: string; ok: boolean }>()
  const [conhece, setConhece] = useState<'' | 'sim' | 'nao'>('')
  const [nome, setNome] = useState('')

  // O socket volta sozinho: o iPhone o fecha com a aba em segundo plano, e o
  // "ensinar" de quem volta ao push caía num socket morto (2026-10-05).
  const { enviar } = useNotificacoes({
    aoAbrir: (pedir) => {
      pedir({ tipo: 'passagem.ler', id })
    },
    aoEvento: (evento) => {
      if (evento.tipo === 'passagem' && evento.id === id) {
        setPassagem(evento)
        aoSaberOQueE?.(evento.veiculo?.tipo ?? 'pessoa')
      } else if (evento.tipo === 'resultado') {
        setAviso({ texto: evento.mensagem, ok: evento.ok })
      }
    },
  })
  const { estado, mandar } = useEnvio(enviar)
  const salvando = estado === 'salvando'

  const responder = (): void => {
    if (conhece === '') {
      setAviso({ texto: 'Escolha Sim ou Não.', ok: false })
      return
    }
    if (conhece === 'sim' && nome.trim() === '') {
      setAviso({ texto: 'Diga o nome da pessoa, ou escolha "Não".', ok: false })
      return
    }
    setAviso(undefined)
    mandar(
      conhece === 'sim'
        ? { tipo: 'passagem.nomear', id, conhece: true, nome: nome.trim() }
        : { tipo: 'passagem.nomear', id, conhece: false },
    )
  }

  // A versão muda quando a foto chega: sem ela, o navegador guardaria o 404
  // de quando a tela abriu antes da foto existir.
  const versao = passagem?.temFoto === true ? 'f' : 'p'
  const foto = (qual: string): string => {
    const base = enderecoHttp(`/camera/fotos/${encodeURIComponent(id)}${qual}`)
    return `${base}${base.includes('?') ? '&' : '?'}v=${versao}`
  }

  // Carro ou moto: a tela do veículo — nada de "pessoa" nem de rosto.
  if (passagem?.veiculo !== undefined) {
    return (
      <VeiculoDaPassagem
        passagem={passagem}
        veiculo={passagem.veiculo}
        enviar={enviar}
        aviso={aviso}
        {...(aoAbrirVeiculos === undefined ? {} : { aoAbrirVeiculos })}
      />
    )
  }

  // Perfil `essencial`: ninguém é reconhecido, a foto é só informativa.
  const nomeavel = passagem?.nomeavel !== false

  // Duas ou mais pessoas na passagem: cada uma com o próprio nome — no PC e
  // no celular que abriu pelo push (2026-10-05).
  if (
    passagem !== undefined &&
    nomeavel &&
    (passagem.pessoas?.length ?? 0) >= 2
  ) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm">
          {passagem.camera === undefined ? '' : `Câmera ${passagem.camera} · `}
          {new Date(passagem.em).toLocaleString('pt-BR')} ·{' '}
          {Math.round(passagem.confianca * 100)}% de confiança
        </p>
        <PessoasDaPassagem passagem={passagem} enviar={enviar} />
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

  return (
    <div className="flex flex-col gap-4">
      {passagem !== undefined && !passagem.temFoto ? (
        <p className="text-sm text-muted-foreground">
          Pessoa detectada — a foto sai quando ela entrar inteira no quadro…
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
                src={foto('/rosto')}
                alt="A pessoa de perto"
                className="w-full border border-border"
              />
              <figcaption className="rotulo-hud">
                {passagem?.rostoVisivel === true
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

      {passagem !== undefined && !nomeavel && (
        <p className="text-xs text-muted-foreground">
          Foto informativa — este Zelo está no perfil essencial, que não
          reconhece pessoas.
        </p>
      )}

      {passagem !== undefined && nomeavel && (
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
              você conhece esta pessoa?
            </span>
            <select
              value={conhece}
              onChange={(evento) => {
                const escolha = evento.target.value as '' | 'sim' | 'nao'
                setConhece(escolha)
                // Já tem nome — dado antes pelo dono, ou reconhecido, mesmo
                // com semelhança baixa ou só pela roupa: o Sim vem com ele
                // escrito. Do zero, só para quem o Zelo não conhece.
                const conhecido = passagem.nome ?? passagem.reconhecida?.nome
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
                placeholder="ex.: José"
                // 16px: abaixo disso o Safari do iPhone dá zoom ao focar.
                className="w-72 border border-border bg-surface-muted px-2 py-2 text-base outline-none focus-visible:border-accent"
              />
            </label>
          )}
          {!passagem.reconhecivel && passagem.temFoto && (
            <p className="text-xs text-muted-foreground">
              Esta foto não serve para reconhecer depois; o nome fica só nesta
              passagem.
            </p>
          )}
          <button
            type="submit"
            disabled={salvando}
            className="rotulo-hud w-fit cursor-pointer border border-accent-dim px-4 py-2 text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            ensinar ao Zelo
          </button>
          <SituacaoDoEnvio estado={estado} />
          {typeof estado === 'object' && estado.ok && (
            <p className="text-xs text-muted-foreground">
              Respondida: a passagem saiu da Chamada do PC.
            </p>
          )}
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
