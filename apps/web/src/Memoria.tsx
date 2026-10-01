import type { FatoPessoal } from '@zelo/contracts'
import { ListaDeMemoria } from '@zelo/ui'
import { useState } from 'react'

/**
 * A tela de memória pessoal.
 *
 * `apps/web/CLAUDE.md`: lista com busca, ação de esquecer sem fricção e
 * destaque para sensibilidade alta.
 *
 * **Sem estado de dados próprio.** Os fatos chegam pelo socket e voltam por
 * ele; esta tela só desenha e avisa. Antes ela buscava sozinha por HTTP, e
 * cada tela com a própria busca era mais uma superfície para os defeitos de
 * CORS que quebraram o acesso pelo celular.
 */
export function Memoria({
  fatos,
  aoBuscar,
  aoEsquecer,
}: {
  fatos: readonly FatoPessoal[]
  aoBuscar: (termo: string) => void
  aoEsquecer: (id: string) => void
}): React.JSX.Element {
  const [busca, setBusca] = useState('')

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
          aoBuscar(evento.target.value)
        }}
        placeholder="buscar…"
        aria-label="Buscar na memória"
        className="mb-2 w-full border border-border bg-surface-muted px-2 py-1.5 text-sm transition-colors duration-150 outline-none hover:border-border-strong focus-visible:border-accent"
      />

      <ListaDeMemoria
        fatos={fatos}
        aoEsquecer={(fato) => {
          aoEsquecer(fato.id)
        }}
      />
    </div>
  )
}
