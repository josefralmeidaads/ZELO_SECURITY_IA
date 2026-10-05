import type {
  PassagemDaCamera,
  PedidoDeNotificacao,
  PessoaDaPassagem,
} from '@zelo/contracts'
import { useState } from 'react'

import { enderecoHttp } from './api.js'

/**
 * Cada pessoa de uma passagem, para o dono dar nome a uma por uma — pedido
 * do Jose em 2026-10-05: com duas pessoas atrás do balcão, a foto só deixava
 * nomear uma.
 *
 * A foto inteira vem com uma caixa numerada em cada pessoa; clicar na caixa
 * leva ao cartão dela, com o rosto (ou o corpo) de perto, o nome e os botões.
 * Nomear uma ensina à biometria **só as amostras dela**.
 */
export function PessoasDaPassagem({
  passagem,
  pedir,
}: {
  passagem: PassagemDaCamera
  pedir: (pedido: PedidoDeNotificacao) => void
}): React.JSX.Element {
  const pessoas = passagem.pessoas ?? []
  const [escolhida, setEscolhida] = useState(pessoas[0]?.chave)
  const versao = passagem.temFoto ? 'f' : 'p'
  const foto = (qual: string): string => {
    const base = enderecoHttp(
      `/camera/fotos/${encodeURIComponent(passagem.id)}${qual}`,
    )
    return `${base}${base.includes('?') ? '&' : '?'}v=${versao}`
  }

  return (
    <div className="flex flex-col gap-3">
      {passagem.temFoto && (
        <div className="relative w-full">
          <img
            src={foto('')}
            alt="O quadro inteiro, com as pessoas marcadas"
            className="block w-full border border-border"
          />
          {pessoas.map((pessoa, indice) =>
            pessoa.caixa === undefined ? null : (
              <button
                key={pessoa.chave}
                type="button"
                onClick={() => {
                  setEscolhida(pessoa.chave)
                  document
                    .getElementById(`pessoa-${passagem.id}-${pessoa.chave}`)
                    ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                }}
                title={`Pessoa ${String(indice + 1)} — dar nome`}
                className={`absolute cursor-pointer border-2 transition-colors duration-150 ${
                  escolhida === pessoa.chave
                    ? 'border-accent bg-accent/15'
                    : 'border-state-ok hover:bg-accent/10'
                }`}
                style={{
                  left: `${String(pessoa.caixa.x * 100)}%`,
                  top: `${String(pessoa.caixa.y * 100)}%`,
                  width: `${String(pessoa.caixa.w * 100)}%`,
                  height: `${String(pessoa.caixa.h * 100)}%`,
                }}
              >
                <span className="rotulo-hud absolute -top-0.5 left-0 -translate-y-full bg-accent px-1.5 whitespace-nowrap text-background">
                  {String(indice + 1)}
                  {pessoa.nome ? ` · ${pessoa.nome}` : ''}
                </span>
              </button>
            ),
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {String(pessoas.length)} pessoas nesta passagem. Clique numa caixa da
        foto, ou use o cartão de cada uma: o nome ensina ao Zelo só os rostos e
        roupas daquela pessoa.
      </p>
      <ul className="sm:grid-cols-2 grid grid-cols-1 gap-2">
        {pessoas.map((pessoa, indice) => (
          <CartaoDaPessoa
            key={pessoa.chave}
            id={`pessoa-${passagem.id}-${pessoa.chave}`}
            numero={indice + 1}
            pessoa={pessoa}
            escolhida={escolhida === pessoa.chave}
            foto={foto}
            temFoto={passagem.temFoto}
            aoEscolher={() => {
              setEscolhida(pessoa.chave)
            }}
            aoNomear={(nome) => {
              pedir({
                tipo: 'passagem.nomear',
                id: passagem.id,
                pessoa: pessoa.chave,
                ...(nome === null
                  ? { conhece: false }
                  : { conhece: true, nome }),
              })
            }}
          />
        ))}
      </ul>
    </div>
  )
}

function CartaoDaPessoa({
  id,
  numero,
  pessoa,
  escolhida,
  foto,
  temFoto,
  aoEscolher,
  aoNomear,
}: {
  id: string
  numero: number
  pessoa: PessoaDaPassagem
  escolhida: boolean
  foto: (qual: string) => string
  temFoto: boolean
  aoEscolher: () => void
  aoNomear: (nome: string | null) => void
}): React.JSX.Element {
  // O que já se sabe vem escrito: o nome dado, ou o reconhecido.
  const [nome, setNome] = useState(
    pessoa.nome ?? pessoa.reconhecida?.nome ?? '',
  )
  const retrato = pessoa.fotoDoRosto ?? pessoa.fotoDoCorpo
  const caixa = pessoa.caixa
  const situacao =
    pessoa.nome === null
      ? 'marcada como desconhecida'
      : pessoa.nome !== undefined
        ? `nomeada: ${pessoa.nome}`
        : pessoa.reconhecida?.por === 'rosto'
          ? `reconhecida pelo rosto: ${pessoa.reconhecida.nome}`
          : pessoa.reconhecida?.por === 'aparencia'
            ? `parece ${pessoa.reconhecida.nome}, pela roupa — confirme`
            : 'sem nome'

  return (
    <li
      id={id}
      onFocus={aoEscolher}
      onMouseEnter={aoEscolher}
      className={`flex gap-3 border p-2 ${escolhida ? 'border-accent' : 'border-border'}`}
    >
      <div className="flex shrink-0 gap-1">
        {/* O recorte desta pessoa na própria foto: toda pessoa da foto tem
            o seu — é o que diz quem é quem, mesmo sem rosto de frente. */}
        {caixa !== undefined && temFoto && (
          <Recorte
            src={foto('')}
            caixa={caixa}
            alt={`Pessoa ${String(numero)} na foto`}
          />
        )}
        {retrato !== undefined && (
          <img
            src={foto(`/${retrato}`)}
            alt={`Pessoa ${String(numero)} de perto`}
            className="h-24 w-20 border border-border object-cover"
            loading="lazy"
          />
        )}
        {retrato === undefined && (caixa === undefined || !temFoto) && (
          <div className="flex h-24 w-20 items-center justify-center border border-border text-2xs text-muted-foreground">
            sem foto
          </div>
        )}
      </div>
      <form
        className="flex min-w-0 flex-1 flex-col gap-1.5"
        onSubmit={(evento) => {
          evento.preventDefault()
          if (nome.trim() !== '') aoNomear(nome.trim())
        }}
      >
        <span className="rotulo-hud text-accent">
          pessoa {String(numero)}
          {caixa?.confianca === undefined
            ? ''
            : ` · ${String(Math.round(caixa.confianca * 100))}%`}
          {pessoa.daFoto ? ' · a da foto' : ''}
        </span>
        <span
          className={`text-xs ${pessoa.nome !== undefined || pessoa.reconhecida?.por === 'rosto' ? 'text-state-ok' : 'text-muted-foreground'}`}
        >
          {situacao} · {String(pessoa.rostos)}{' '}
          {pessoa.rostos === 1 ? 'rosto' : 'rostos'}, {String(pessoa.roupas)}{' '}
          {pessoa.roupas === 1 ? 'roupa' : 'roupas'}
        </span>
        <input
          value={nome}
          onChange={(evento) => {
            setNome(evento.target.value)
          }}
          list="nomes-conhecidos"
          maxLength={40}
          placeholder="quem é?"
          aria-label={`Nome da pessoa ${String(numero)}`}
          // 16px: abaixo disso o Safari do iPhone dá zoom ao focar.
          className="min-w-0 border border-border bg-surface-muted px-2 py-1.5 text-base outline-none focus-visible:border-accent"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={nome.trim() === ''}
            className="rotulo-hud cursor-pointer border border-accent-dim px-3 py-1 text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            ensinar
          </button>
          <button
            type="button"
            onClick={() => {
              aoNomear(null)
            }}
            className="rotulo-hud cursor-pointer border border-border px-3 py-1 text-muted-foreground hover:border-accent-dim"
          >
            não conheço
          </button>
        </div>
      </form>
    </li>
  )
}

/**
 * A pessoa recortada da foto inteira, pela caixa dela — sem baixar outra
 * imagem: a mesma foto, ampliada e deslocada.
 */
function Recorte({
  src,
  caixa,
  alt,
}: {
  src: string
  caixa: NonNullable<PessoaDaPassagem['caixa']>
  alt: string
}): React.JSX.Element {
  const w = Math.max(0.01, Math.min(1, caixa.w))
  const h = Math.max(0.01, Math.min(1, caixa.h))
  const posicao = (inicio: number, tamanho: number): string =>
    tamanho >= 1 ? '0%' : `${String((inicio / (1 - tamanho)) * 100)}%`
  return (
    <div
      role="img"
      aria-label={alt}
      className="h-24 w-20 border border-border bg-no-repeat"
      style={{
        backgroundImage: `url("${src}")`,
        backgroundSize: `${String(100 / w)}% ${String(100 / h)}%`,
        backgroundPosition: `${posicao(caixa.x, w)} ${posicao(caixa.y, h)}`,
      }}
    />
  )
}
