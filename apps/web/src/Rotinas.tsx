import type { Rotina } from '@iron/contracts'
import { useEffect, useState } from 'react'

import { buscarRotinas, criarRotina, esquecerRotina } from './api.js'

/**
 * As frases que o usuário ensina ao agente.
 *
 * Uma frase por linha no campo, e não separadas por vírgula: gatilho de voz
 * costuma ter vírgula dentro ("acorda, criança"), e o separador brigaria com
 * o conteúdo.
 *
 * A tela não oferece ações de dispositivo de propósito — as que existem hoje
 * ("cheguei", "boa noite") vieram da configuração da casa. Ensinar uma
 * resposta falada é o caso que o usuário pediu, e uma tela que faz uma coisa
 * bem vale mais que uma que faz duas pela metade.
 */
export function Rotinas(): React.JSX.Element {
  const [rotinas, setRotinas] = useState<readonly Rotina[]>([])
  const [recarga, setRecarga] = useState(0)
  const [frases, setFrases] = useState('')
  const [resposta, setResposta] = useState('')
  const [erro, setErro] = useState<string | undefined>()

  useEffect(() => {
    let vivo = true
    void buscarRotinas().then(
      (lista) => {
        if (vivo) setRotinas(lista)
      },
      () => {
        if (vivo) setRotinas([])
      },
    )
    return () => {
      vivo = false
    }
  }, [recarga])

  async function adicionar(
    evento: React.SyntheticEvent<HTMLFormElement>,
  ): Promise<void> {
    evento.preventDefault()
    setErro(undefined)

    const lista = frases
      .split('\n')
      .map((frase) => frase.trim())
      .filter((frase) => frase.length >= 2)

    if (lista.length === 0 || resposta.trim() === '') {
      setErro('Preciso de ao menos uma frase e uma resposta.')
      return
    }

    try {
      await criarRotina({
        // O nome sai da primeira frase: pedir um rótulo separado seria um
        // campo a mais para dizer o que a frase já diz.
        nome: lista[0] ?? 'nova',
        frases: lista,
        acoes: [],
        resposta: resposta.trim(),
      })
      setFrases('')
      setResposta('')
      setRecarga((n) => n + 1)
    } catch {
      setErro('Não consegui salvar. A API está no ar?')
    }
  }

  async function remover(id: string): Promise<void> {
    setErro(undefined)
    try {
      await esquecerRotina(id)
    } catch {
      // Um botão que não faz nada é pior que um que explica: o navegador
      // bloqueia o pedido antes de sair quando o CORS não anuncia o método, e
      // sem isto a tela só recarregava a mesma lista.
      setErro('Não consegui apagar. A API está no ar?')
      return
    }
    setRecarga((n) => n + 1)
  }

  return (
    <section>
      <h2 className="font-semibold mb-1 text-lg">Frases</h2>
      <p className="mb-2 text-xs text-muted-foreground">
        O que dizer, e o que ele responde. Uma frase por linha — todas disparam
        a mesma resposta.
      </p>

      <form
        onSubmit={(e) => void adicionar(e)}
        className="mb-3 flex flex-col gap-2"
      >
        <textarea
          value={frases}
          onChange={(evento) => {
            setFrases(evento.target.value)
          }}
          rows={2}
          placeholder={'acorda criança\nbora acordar'}
          className="w-full resize-y rounded-md border border-border bg-surface px-2 py-1.5 text-sm outline-none focus-visible:border-accent"
        />
        <input
          value={resposta}
          onChange={(evento) => {
            setResposta(evento.target.value)
          }}
          placeholder="Vamos ao trabalho, senhor."
          className="w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm outline-none focus-visible:border-accent"
        />
        <button
          type="submit"
          className="cursor-pointer self-start rounded-md border border-accent px-3 py-1.5 text-sm text-accent transition-colors duration-150 hover:bg-accent hover:text-background"
        >
          Ensinar
        </button>
      </form>

      {erro !== undefined && (
        <p className="mb-2 text-2xs text-state-error">{erro}</p>
      )}

      {rotinas.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nenhuma frase ensinada.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {rotinas.map((rotina) => (
            <li
              key={rotina.id}
              className="flex items-start gap-3 rounded-md border border-border bg-surface px-3 py-2"
            >
              <div className="flex-1">
                <p className="flex flex-wrap gap-1">
                  {rotina.frases.map((frase) => (
                    <span
                      key={frase}
                      className="rounded-sm bg-surface-muted px-1.5 py-0.5 text-2xs"
                    >
                      {frase}
                    </span>
                  ))}
                </p>
                {rotina.resposta !== undefined && (
                  <p className="mt-1 text-sm">
                    <span className="text-muted-foreground">responde </span>
                    {rotina.resposta}
                  </p>
                )}
                {rotina.acoes.length > 0 && (
                  <p className="mt-0.5 text-2xs text-muted-foreground">
                    {rotina.acoes.length} ação(ões) de dispositivo
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => void remover(rotina.id)}
                className="cursor-pointer rounded-sm border border-border-strong px-2 py-1 text-2xs transition-colors duration-150 hover:border-state-error hover:text-state-error"
                aria-label={`Apagar a frase ${rotina.nome}`}
              >
                apagar
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
