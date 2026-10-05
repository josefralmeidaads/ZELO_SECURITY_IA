import type {
  AlertaDeAviso,
  EventoDeNotificacao,
  ModeloDeAviso,
  PedidoDeNotificacao,
  RegrasDeAviso as Regras,
} from '@zelo/contracts'
import { useEffect, useState } from 'react'

import { Botao } from './Botao.js'

type Avisos = NonNullable<
  Extract<EventoDeNotificacao, { tipo: 'estado' }>['avisos']
>

const CAMPO =
  'w-full border border-border bg-surface-muted px-2 py-1.5 text-sm transition-colors duration-150 outline-none hover:border-border-strong focus-visible:border-accent'

const ROTULO_DO_CANAL: Record<ModeloDeAviso['canal'], string> = {
  fala: 'o Zelo e a Alexa dizem',
  titulo: 'título do push e do WhatsApp',
  texto: 'texto do push e do WhatsApp',
}

/** Quanto esperar depois da última tecla para pedir os alertas do rascunho. */
const ESPERA_DA_CONFERENCIA_MS = 400

/**
 * As regras de aviso: quantas vezes o Zelo avisa da mesma pessoa e do mesmo
 * veículo, com que intervalo e atraso, e com que palavras — pedido do Jose em
 * 2026-10-05.
 *
 * **Nada muda até salvar, e o padrão é o Zelo de sempre.** O que está na tela
 * é um rascunho: a cada mudança a API confere o rascunho contra o perfil desta
 * máquina e devolve os alertas, que aparecem embaixo do campo que os causou —
 * antes de salvar. Alerta não impede de salvar: quem escolhe viu o motivo.
 */
export function RegrasDeAviso({
  avisos,
  alertasDoRascunho,
  pedir,
}: {
  avisos: Avisos
  /** Os alertas do que está na tela; ausentes até a primeira conferência. */
  alertasDoRascunho: readonly AlertaDeAviso[] | undefined
  pedir: (pedido: PedidoDeNotificacao) => void
}): React.JSX.Element {
  const salvas = JSON.stringify(avisos.regras)
  const [rascunho, setRascunho] = useState<Regras>(avisos.regras)
  // O que foi salvo (aqui ou noutra tela) passa a ser o rascunho.
  const [vistas, setVistas] = useState(salvas)
  if (vistas !== salvas) {
    setVistas(salvas)
    setRascunho(avisos.regras)
  }
  const mudou = JSON.stringify(rascunho) !== salvas

  useEffect(() => {
    if (!mudou) return
    const espera = setTimeout(() => {
      pedir({ tipo: 'avisos.avaliar', regras: rascunho })
    }, ESPERA_DA_CONFERENCIA_MS)
    return () => {
      clearTimeout(espera)
    }
  }, [rascunho, mudou, pedir])

  const alertas = mudou ? (alertasDoRascunho ?? []) : avisos.alertas
  const de = (campo: string): AlertaDeAviso[] =>
    alertas.filter((alerta) => alerta.campo === campo)
  const riscos = alertas.filter((alerta) => alerta.nivel === 'risco').length

  const mudarPessoa = (mudanca: Partial<Regras['pessoa']>): void => {
    setRascunho({ ...rascunho, pessoa: { ...rascunho.pessoa, ...mudanca } })
  }
  const mudarVeiculo = (mudanca: Partial<Regras['veiculo']>): void => {
    setRascunho({ ...rascunho, veiculo: { ...rascunho.veiculo, ...mudanca } })
  }
  const mudarTexto = (modelo: ModeloDeAviso, texto: string): void => {
    const { [modelo.chave]: _antigo, ...outros } = rascunho.textos
    setRascunho({
      ...rascunho,
      textos:
        texto.trim() === '' || texto === modelo.padrao
          ? outros
          : { ...outros, [modelo.chave]: texto },
    })
  }
  const faixa = (campo: string): readonly [number, number] =>
    avisos.faixas[campo] ?? [0, 9_999]

  const grupos = [...new Set(avisos.modelos.map((modelo) => modelo.grupo))]

  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4">
      <h3 className="rotulo-hud text-accent">regras de aviso</h3>
      <p className="text-xs text-muted-foreground">
        Quantas vezes o Zelo avisa da mesma pessoa e do mesmo veículo, com que
        intervalo e atraso, e com que palavras. O padrão é o de sempre; nada
        muda até salvar. A campainha e a sirene não entram nos máximos: tocam
        sempre. Os alertas consideram{' '}
        {avisos.perfil === null
          ? 'esta máquina sem perfil escolhido'
          : `o perfil ${avisos.perfil} desta máquina`}
        .
      </p>

      <Grupo titulo="pessoas">
        <div className="sm:grid-cols-2 grid grid-cols-1 gap-3">
          <Numero
            rotulo="repetir o mesmo nome só depois de"
            unidade="segundos (pelo rosto)"
            valor={rascunho.pessoa.intervaloS}
            faixa={faixa('intervaloS')}
            alertas={de('pessoa.intervaloS')}
            aoMudar={(intervaloS) => {
              mudarPessoa({ intervaloS })
            }}
          />
          <Numero
            rotulo="pela roupa, só depois de"
            unidade="segundos"
            valor={rascunho.pessoa.intervaloPelaRoupaS}
            faixa={faixa('intervaloPelaRoupaS')}
            alertas={de('pessoa.intervaloPelaRoupaS')}
            aoMudar={(intervaloPelaRoupaS) => {
              mudarPessoa({ intervaloPelaRoupaS })
            }}
          />
          <Numero
            rotulo="máximo de avisos da mesma pessoa"
            unidade="na janela · 0 = sem limite"
            valor={rascunho.pessoa.maximo}
            faixa={faixa('maximo')}
            alertas={de('pessoa.maximo')}
            aoMudar={(maximo) => {
              mudarPessoa({ maximo })
            }}
          />
          <Numero
            rotulo="máximo de avisos de gente sem nome"
            unidade="por câmera, na janela · 0 = sem limite"
            valor={rascunho.pessoa.maximoSemNome}
            faixa={faixa('maximo')}
            alertas={de('pessoa.maximoSemNome')}
            aoMudar={(maximoSemNome) => {
              mudarPessoa({ maximoSemNome })
            }}
          />
          <Numero
            rotulo="janela dos máximos"
            unidade="minutos"
            valor={rascunho.pessoa.janelaMin}
            faixa={faixa('janelaMin')}
            alertas={[]}
            aoMudar={(janelaMin) => {
              mudarPessoa({ janelaMin })
            }}
          />
          <Numero
            rotulo="esperar antes de avisar"
            unidade="segundos · 0 = na hora"
            valor={rascunho.pessoa.atrasoS}
            faixa={faixa('atrasoS')}
            alertas={de('pessoa.atrasoS')}
            aoMudar={(atrasoS) => {
              mudarPessoa({ atrasoS })
            }}
          />
        </div>
      </Grupo>

      <Grupo titulo="veículos">
        <label className="flex cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={rascunho.veiculo.repetirIdentificado}
            onChange={(evento) => {
              mudarVeiculo({ repetirIdentificado: evento.target.checked })
            }}
            className="h-4 w-4 accent-(--color-accent)"
          />
          <span className="text-xs">
            avisar de novo quando um veículo já identificado pela placa voltar
          </span>
        </label>
        <Alertas alertas={de('veiculo.repetirIdentificado')} />
        <div className="sm:grid-cols-2 grid grid-cols-1 gap-3">
          <Numero
            rotulo="e, voltando, só depois de"
            unidade="minutos da última vez · 0 = sempre"
            valor={rascunho.veiculo.intervaloDoIdentificadoMin}
            faixa={faixa('intervaloDoIdentificadoMin')}
            desligado={!rascunho.veiculo.repetirIdentificado}
            alertas={[]}
            aoMudar={(intervaloDoIdentificadoMin) => {
              mudarVeiculo({ intervaloDoIdentificadoMin })
            }}
          />
          <Numero
            rotulo="máximo de avisos do mesmo veículo"
            unidade="na janela · 0 = sem limite"
            valor={rascunho.veiculo.maximo}
            faixa={faixa('maximo')}
            alertas={de('veiculo.maximo')}
            aoMudar={(maximo) => {
              mudarVeiculo({ maximo })
            }}
          />
          <Numero
            rotulo="janela do máximo"
            unidade="minutos"
            valor={rascunho.veiculo.janelaMin}
            faixa={faixa('janelaMin')}
            alertas={[]}
            aoMudar={(janelaMin) => {
              mudarVeiculo({ janelaMin })
            }}
          />
          <Numero
            rotulo="esperar antes de avisar"
            unidade="segundos · 0 = na hora"
            valor={rascunho.veiculo.atrasoS}
            faixa={faixa('atrasoS')}
            alertas={de('veiculo.atrasoS')}
            aoMudar={(atrasoS) => {
              mudarVeiculo({ atrasoS })
            }}
          />
        </div>
      </Grupo>

      <Grupo titulo="campainha da porta">
        <div className="sm:grid-cols-2 grid grid-cols-1 gap-3">
          <Numero
            rotulo="campainha e frase depois de"
            unidade="segundos · 0 = imediato"
            valor={rascunho.porta.atrasoS}
            faixa={faixa('atrasoS')}
            alertas={de('porta.atrasoS')}
            aoMudar={(atrasoS) => {
              setRascunho({ ...rascunho, porta: { atrasoS } })
            }}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          A frase da campainha se reescreve logo abaixo, em “Campainha da
          porta”.
        </p>
      </Grupo>

      <Grupo titulo="zona de invasão">
        <div className="sm:grid-cols-2 grid grid-cols-1 gap-3">
          <Numero
            rotulo="sirene e frase depois de"
            unidade="segundos · 0 = imediato"
            valor={rascunho.invasao.atrasoS}
            faixa={faixa('atrasoS')}
            alertas={de('invasao.atrasoS')}
            aoMudar={(atrasoS) => {
              setRascunho({ ...rascunho, invasao: { atrasoS } })
            }}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          A frase da invasão se reescreve logo abaixo, em “Zona de invasão”.
        </p>
      </Grupo>

      <Grupo titulo="textos dos avisos">
        <p className="text-xs text-muted-foreground">
          Cada campo vem com a frase de sempre. Reescreva usando as variáveis
          entre chaves; com a primeira letra maiúscula — {'{Quem}'} — a variável
          começa a frase. A frase de sempre muda com a situação (com ou sem
          nome, pelo rosto ou pela roupa); a reescrita vale para todas.
        </p>
        {grupos.map((grupo) => (
          <details key={grupo} className="border border-border px-3 py-2">
            <summary className="rotulo-hud cursor-pointer text-accent">
              {grupo}
              {avisos.modelos.some(
                (modelo) =>
                  modelo.grupo === grupo &&
                  rascunho.textos[modelo.chave] !== undefined,
              )
                ? ' · reescrito'
                : ''}
            </summary>
            <div className="mt-3 flex flex-col gap-3">
              {avisos.modelos
                .filter((modelo) => modelo.grupo === grupo)
                .map((modelo) => (
                  <Texto
                    key={modelo.chave}
                    modelo={modelo}
                    proprio={rascunho.textos[modelo.chave]}
                    alertas={de(`textos.${modelo.chave}`)}
                    aoMudar={(texto) => {
                      mudarTexto(modelo, texto)
                    }}
                  />
                ))}
            </div>
          </details>
        ))}
      </Grupo>

      <div className="flex flex-wrap items-center gap-2">
        <Botao
          aoClicar={() => {
            pedir({ tipo: 'avisos.regras', regras: rascunho })
          }}
          desligado={!mudou}
        >
          salvar regras
        </Botao>
        <Botao
          aoClicar={() => {
            setRascunho(avisos.regras)
          }}
          desligado={!mudou}
        >
          desfazer
        </Botao>
        <Botao
          aoClicar={() => {
            setRascunho(avisos.padrao)
          }}
          desligado={JSON.stringify(rascunho) === JSON.stringify(avisos.padrao)}
        >
          voltar tudo ao padrão
        </Botao>
        <span
          className={`text-xs ${riscos > 0 ? 'text-state-error' : alertas.length > 0 ? 'text-state-warn' : 'text-muted-foreground'}`}
        >
          {mudou ? 'não salvo · ' : ''}
          {alertas.length === 0
            ? 'sem alertas'
            : `${String(alertas.length)} ${alertas.length === 1 ? 'alerta' : 'alertas'}${riscos === 0 ? '' : `, ${String(riscos)} de risco`}`}
        </span>
      </div>
    </section>
  )
}

function Grupo({
  titulo,
  children,
}: {
  titulo: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-2 border border-border px-3 py-3">
      <h4 className="rotulo-hud">{titulo}</h4>
      {children}
    </div>
  )
}

function Alertas({
  alertas,
}: {
  alertas: readonly AlertaDeAviso[]
}): React.JSX.Element | null {
  if (alertas.length === 0) return null
  return (
    <ul className="flex flex-col gap-1">
      {alertas.map((alerta) => (
        <li
          key={alerta.texto}
          className={`text-xs ${alerta.nivel === 'risco' ? 'text-state-error' : 'text-state-warn'}`}
        >
          {alerta.nivel === 'risco' ? 'Risco: ' : 'Atenção: '}
          {alerta.texto}
        </li>
      ))}
    </ul>
  )
}

/**
 * Um número das regras. O que se digita fica como está enquanto se digita —
 * a faixa só é cobrada ao sair do campo, senão não dava para apagar o "8"
 * para escrever "30".
 */
function Numero({
  rotulo,
  unidade,
  valor,
  faixa,
  alertas,
  desligado = false,
  aoMudar,
}: {
  rotulo: string
  unidade: string
  valor: number
  faixa: readonly [number, number]
  alertas: readonly AlertaDeAviso[]
  desligado?: boolean
  aoMudar: (valor: number) => void
}): React.JSX.Element {
  const [texto, setTexto] = useState(String(valor))
  const [visto, setVisto] = useState(valor)
  if (visto !== valor) {
    setVisto(valor)
    setTexto(String(valor))
  }
  const [minimo, maximo] = faixa
  return (
    <label className="flex flex-col gap-1">
      <span className="rotulo-hud">{rotulo}</span>
      <input
        type="number"
        inputMode="numeric"
        min={minimo}
        max={maximo}
        value={texto}
        disabled={desligado}
        onChange={(evento) => {
          setTexto(evento.target.value)
          const numero = Number(evento.target.value)
          if (
            evento.target.value !== '' &&
            Number.isInteger(numero) &&
            numero >= minimo &&
            numero <= maximo
          ) {
            aoMudar(numero)
          }
        }}
        onBlur={() => {
          const numero = Math.round(Number(texto))
          const naFaixa = Number.isFinite(numero)
            ? Math.min(maximo, Math.max(minimo, numero))
            : valor
          setTexto(String(naFaixa))
          if (naFaixa !== valor) aoMudar(naFaixa)
        }}
        className={`${CAMPO} ${desligado ? 'opacity-50' : ''}`}
        data-numerico
      />
      <span className="text-xs text-muted-foreground">
        {unidade} · de {String(minimo)} a {String(maximo)}
      </span>
      <Alertas alertas={alertas} />
    </label>
  )
}

function Texto({
  modelo,
  proprio,
  alertas,
  aoMudar,
}: {
  modelo: ModeloDeAviso
  proprio: string | undefined
  alertas: readonly AlertaDeAviso[]
  aoMudar: (texto: string) => void
}): React.JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      <label className="flex flex-col gap-1">
        <span className="rotulo-hud">
          {ROTULO_DO_CANAL[modelo.canal]}
          {proprio === undefined ? ' · padrão' : ' · reescrito'}
        </span>
        <textarea
          rows={2}
          value={proprio ?? modelo.padrao}
          maxLength={300}
          onChange={(evento) => {
            aoMudar(evento.target.value)
          }}
          className={`${CAMPO} resize-none`}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        {modelo.variaveis.map((variavel, indice) => (
          <span key={variavel.nome} title={`Exemplo: ${variavel.exemplo}`}>
            {indice === 0 ? '' : ' · '}
            <span className="text-accent">{`{${variavel.nome}}`}</span>
          </span>
        ))}
        {proprio !== undefined && (
          <>
            {' · '}
            <button
              type="button"
              className="cursor-pointer text-muted-foreground underline hover:text-accent"
              onClick={() => {
                aoMudar(modelo.padrao)
              }}
            >
              voltar ao padrão
            </button>
          </>
        )}
      </p>
      <Alertas alertas={alertas} />
    </div>
  )
}
