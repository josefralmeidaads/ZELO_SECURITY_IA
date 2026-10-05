import type { PassagemDaCamera } from '@zelo/contracts'
import { useState } from 'react'

import { enderecoHttp } from './api.js'
import { passagemRespondida } from './passagem-respondida.js'
import { PessoasDaPassagem } from './PessoasDaPassagem.js'
import { SituacaoDoEnvio } from './SituacaoDoEnvio.js'
import { useEnvio, useNotificacoes, type Enviar } from './use-notificacoes.js'
import { useRecentes } from './use-recentes.js'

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
  const [pendentes, setPendentes] = useState<PassagemDaCamera[] | undefined>()
  const [conhecidos, setConhecidos] = useState<string[]>([])
  const [resultado, setResultado] = useState<
    { mensagem: string; ok: boolean } | undefined
  >()
  // Respondidas aqui: saem da lista na hora, sem esperar a API mandar a nova.
  const [respondidas, setRespondidas] = useState<ReadonlySet<string>>(new Set())

  const { enviar } = useNotificacoes({
    // A cada (re)conexão: a API pode ter reiniciado, e a lista mudado.
    aoAbrir: (pedir) => {
      pedir({ tipo: 'chamada.ler' })
    },
    aoEvento: (evento) => {
      if (evento.tipo === 'chamada') setPendentes(evento.pendentes)
      else if (evento.tipo === 'estado') {
        setConhecidos(evento.conhecidos.map((pessoa) => pessoa.nome))
      } else if (evento.tipo === 'resultado') setResultado(evento)
    },
  })

  if (pendentes === undefined) {
    return <p className="text-sm text-muted-foreground">Carregando…</p>
  }

  const visiveis = pendentes.filter((passagem) => !respondidas.has(passagem.id))
  const marcar = (id: string): void => {
    setRespondidas((antes) => new Set([...antes, id]))
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {visiveis.length === 0
          ? 'Ninguém esperando nome. Quem passar sem ser reconhecido pelo rosto aparece aqui. Carros e motos ficam na tela Veículos (atalho v).'
          : `${String(visiveis.length)} ${visiveis.length === 1 ? 'passagem espera' : 'passagens esperam'} nome. Ensinar guarda todos os rostos e roupas da passagem — nada substitui o que já está na biometria. Respondida, a passagem sai da lista.`}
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
        {visiveis.map((passagem) => (
          <CartaoDaPassagem
            key={passagem.id}
            passagem={passagem}
            enviar={enviar}
            aoAbrirFoto={aoAbrirFoto}
            aoRespondida={() => {
              marcar(passagem.id)
            }}
          />
        ))}
      </ul>
      <Recentes
        aoAbrirFoto={aoAbrirFoto}
        naChamada={new Set(pendentes.map((passagem) => passagem.id))}
      />
    </div>
  )
}

/**
 * As outras passagens recentes de gente — as mesmas que o push e o WhatsApp
 * avisaram. Mostra as que ainda **não têm resposta** e não estão na lista de
 * cima; respondida, sai daqui também. "Mostrar as já respondidas" traz o
 * resto, para corrigir um nome errado.
 */
function Recentes({
  aoAbrirFoto,
  naChamada,
}: {
  aoAbrirFoto: ((passagemId: string) => void) | undefined
  /** As que já estão na lista de cima: não aparecem duas vezes. */
  naChamada: ReadonlySet<string>
}): React.JSX.Element {
  const [aberto, setAberto] = useState(false)
  const [todas, setTodas] = useState(false)
  const [respondidas, setRespondidas] = useState<ReadonlySet<string>>(new Set())
  const { passagens, enviar } = useRecentes('pessoa', aberto)
  const outras = (passagens ?? []).filter(
    (passagem) => !naChamada.has(passagem.id),
  )
  const semResposta = outras.filter(
    (passagem) =>
      !passagemRespondida(passagem) && !respondidas.has(passagem.id),
  )
  const visiveis = todas ? outras : semResposta
  const jaRespondidas = outras.length - semResposta.length
  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4">
      <button
        type="button"
        onClick={() => {
          setAberto((antes) => !antes)
        }}
        className="rotulo-hud w-fit cursor-pointer border border-accent-dim px-3 py-1.5 text-accent hover:border-accent"
      >
        {aberto
          ? 'esconder as passagens recentes'
          : 'todas as passagens recentes — as mesmas do push e do WhatsApp'}
      </button>
      {aberto && passagens === undefined && (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      )}
      {aberto && passagens !== undefined && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {semResposta.length === 0
                ? 'Nenhuma outra passagem sem resposta.'
                : `${String(semResposta.length)} ${semResposta.length === 1 ? 'passagem sem resposta' : 'passagens sem resposta'}, da mais nova para a mais velha. Respondida, sai da lista.`}
            </p>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={todas}
                onChange={(evento) => {
                  setTodas(evento.target.checked)
                }}
                className="h-4 w-4 accent-(--color-accent)"
              />
              {`mostrar as já respondidas (${String(jaRespondidas)}) — para corrigir`}
            </label>
          </div>
          <ul className="md:grid-cols-2 xl:grid-cols-3 grid gap-3">
            {visiveis.map((passagem) => (
              <CartaoDaPassagem
                key={passagem.id}
                passagem={passagem}
                enviar={enviar}
                aoAbrirFoto={aoAbrirFoto}
                aoRespondida={() => {
                  setRespondidas((antes) => new Set([...antes, passagem.id]))
                }}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function CartaoDaPassagem({
  passagem,
  enviar,
  aoAbrirFoto,
  aoRespondida,
}: {
  passagem: PassagemDaCamera
  enviar: Enviar
  aoAbrirFoto: ((passagemId: string) => void) | undefined
  /** Depois do "salvo": a passagem sai da lista. */
  aoRespondida: () => void
}): React.JSX.Element {
  const { estado, mandar } = useEnvio(enviar, aoRespondida)
  const salvando = estado === 'salvando'
  // A sugestão pela roupa já vem escrita: confirmar é um clique.
  const [nome, setNome] = useState(
    passagem.nome ??
      (passagem.reconhecida?.por === 'aparencia'
        ? passagem.reconhecida.nome
        : ''),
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
        <PessoasDaPassagem
          passagem={passagem}
          enviar={enviar}
          aoTodasRespondidas={aoRespondida}
        />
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
      {passagem.nome !== undefined && (
        <p className="text-xs text-state-ok">
          {passagem.nome === null
            ? 'marcada como desconhecida'
            : `nomeada: ${passagem.nome}`}
        </p>
      )}
      {passagem.nome === undefined && passagem.reconhecida?.por === 'rosto' && (
        <p className="text-xs text-state-ok">
          reconhecida pelo rosto: {passagem.reconhecida.nome}
        </p>
      )}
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
          if (nome.trim() === '' || salvando) return
          mandar({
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
          disabled={nome.trim() === '' || salvando}
          className="rotulo-hud cursor-pointer border border-accent-dim px-3 py-1.5 text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
        >
          ensinar
        </button>
        <button
          type="button"
          disabled={salvando}
          onClick={() => {
            mandar({ tipo: 'passagem.nomear', id: passagem.id, conhece: false })
          }}
          className="rotulo-hud cursor-pointer border border-border px-3 py-1.5 text-muted-foreground hover:border-accent-dim disabled:cursor-not-allowed disabled:opacity-40"
          title="Tira da chamada e continua tratando como desconhecida"
        >
          não conheço
        </button>
      </form>
      <SituacaoDoEnvio estado={estado} />
    </li>
  )
}
