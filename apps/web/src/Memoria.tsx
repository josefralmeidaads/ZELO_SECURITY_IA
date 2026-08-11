import type { FatoPessoal } from '@iron/contracts'
import { ListaDeMemoria } from '@iron/ui'
import { useEffect, useState } from 'react'

import { buscarMemoria, esquecerFato } from './api.js'

/**
 * A tela de memória pessoal.
 *
 * `apps/web/CLAUDE.md`: lista com busca, ação de esquecer sem fricção e
 * destaque para sensibilidade alta.
 *
 * O aviso depois de esquecer não é decoração: a cascata de D4 apaga o conteúdo
 * dos compartilhamentos que citavam o fato, e o usuário precisa saber que isso
 * aconteceu — "esqueci" tem que dizer o que realmente sumiu.
 */
export function Memoria(): React.JSX.Element {
  const [fatos, setFatos] = useState<readonly FatoPessoal[]>([])
  const [busca, setBusca] = useState('')
  const [aviso, setAviso] = useState<string | undefined>()

  const [recarga, setRecarga] = useState(0)

  useEffect(() => {
    // `vivo` evita que uma busca lenta sobrescreva o resultado de uma busca
    // mais nova — o usuário digitando rápido dispara várias em voo.
    let vivo = true

    async function carregar(): Promise<void> {
      try {
        const encontrados = await buscarMemoria(busca)
        if (vivo) setFatos(encontrados)
      } catch {
        if (vivo) setFatos([])
      }
    }

    void carregar()
    return () => {
      vivo = false
    }
  }, [busca, recarga])

  async function aoEsquecer(fato: FatoPessoal): Promise<void> {
    let payloadsApagados: number
    try {
      ;({ payloadsApagados } = await esquecerFato(fato.id))
    } catch {
      // Esquecer é a promessa mais séria desta tela. Falhar em silêncio faz o
      // usuário acreditar que o fato sumiu quando ele continua no banco — a
      // pior forma possível de errar aqui.
      setAviso('Não consegui esquecer. O fato continua guardado.')
      return
    }

    setAviso(
      payloadsApagados > 0
        ? `Esquecido. ${String(payloadsApagados)} registro(s) de envio perderam o conteúdo junto.`
        : 'Esquecido.',
    )
    setRecarga((n) => n + 1)
  }

  return (
    <div>
      <p className="mb-3 text-xs text-muted-foreground">
        O que ele sabe sobre você. Esquecer remove de verdade — não desativa.
        Por voz: &ldquo;lembre que…&rdquo;.
      </p>

      <input
        type="search"
        value={busca}
        onChange={(evento) => {
          setBusca(evento.target.value)
          setAviso(undefined)
        }}
        placeholder="buscar…"
        aria-label="Buscar na memória"
        className="mb-2 w-full border border-border bg-surface-muted px-2 py-1.5 text-sm transition-colors duration-150 outline-none hover:border-border-strong focus-visible:border-accent"
      />

      {aviso !== undefined && (
        <p className="mb-2 text-2xs text-state-ok" role="status">
          {aviso}
        </p>
      )}

      <ListaDeMemoria
        fatos={fatos}
        aoEsquecer={(fato) => {
          void aoEsquecer(fato)
        }}
      />
    </div>
  )
}
