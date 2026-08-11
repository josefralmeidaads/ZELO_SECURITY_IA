import type { PedidoDeAutorizacao } from '@iron/contracts'
import { useEffect, useRef } from 'react'

import { cn } from './cn.js'

/**
 * Pede consentimento mostrando **o conteúdo exato** e o destino.
 *
 * `apps/web/CLAUDE.md`, e a regra é literal:
 *
 * - "Negar" tão acessível quanto "permitir" — nada de botão de aceitar em
 *   destaque e recusar escondido. Aqui os dois têm o mesmo tamanho, o mesmo
 *   peso de fonte e a mesma borda; o que difere é a cor, e é **negar** que
 *   recebe o foco inicial.
 * - A autorização vale para aquela requisição, não para a sessão. Não existe
 *   "não perguntar de novo", e isso é intencional.
 * - Negar não trava nada: a resposta vem do modelo local.
 *
 * O payload aparece integral, em fonte mono e rolável. Resumir esconderia
 * justamente o que a pessoa precisa ver para decidir.
 */
export function DialogoDeAutorizacao({
  pedido,
  aoResponder,
}: {
  pedido: PedidoDeAutorizacao
  aoResponder: (concedida: boolean) => void
}): React.JSX.Element {
  const temAlta = pedido.fatos.some((fato) => fato.sensibilidade === 'alta')

  /**
   * Move o foco para "Negar" quando o diálogo abre.
   *
   * Feito por `ref` e não por `autoFocus`: o `jsx-a11y` reprova o atributo, e
   * com razão — ele é ruim em página carregando. Num modal, porém, mover o
   * foco para dentro é o comportamento acessível esperado, e mandá-lo para a
   * opção conservadora é o que impede um Enter distraído de autorizar um
   * envio.
   */
  const negar = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    negar.current?.focus()
  }, [pedido.interacaoId])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="titulo-autorizacao"
    >
      {/* Deliberadamente sem partícula, brilho ou cantoneira animada, ao
          contrário do resto do painel: aqui se decide dado pessoal saindo da
          máquina, e efeito nenhum deve competir com essa leitura. Ver
          docs/briefing-ui-jarvis.md §8. */}
      <div className="max-w-xl flex max-h-full w-full flex-col gap-3 overflow-auto border border-border-strong bg-surface p-5">
        <div className="flex items-center gap-2">
          <h2 id="titulo-autorizacao" className="font-semibold text-lg">
            Enviar para a nuvem?
          </h2>
          {temAlta && (
            <span className="font-semibold tracking-wide rounded-sm bg-state-error/15 px-1.5 py-0.5 text-2xs text-state-error ring-1 ring-state-error">
              SENSIBILIDADE ALTA
            </span>
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          Isto sai desta máquina e vai para <strong>{pedido.destino}</strong>. A
          autorização vale só para esta pergunta.
        </p>

        <section>
          <h3 className="font-medium tracking-wide mb-1 text-2xs text-muted-foreground">
            FATOS PESSOAIS ENVOLVIDOS
          </h3>
          <ul className="flex flex-col gap-1">
            {pedido.fatos.map((fato) => (
              <li
                key={fato.id}
                className="flex items-start gap-2 rounded-sm bg-surface-muted px-2 py-1 text-sm"
              >
                <span
                  className={cn(
                    'font-semibold tracking-wide mt-0.5 text-2xs',
                    fato.sensibilidade === 'alta'
                      ? 'text-state-error'
                      : 'text-muted-foreground',
                  )}
                >
                  {fato.sensibilidade.toUpperCase()}
                </span>
                <span>{fato.texto}</span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h3 className="font-medium tracking-wide mb-1 text-2xs text-muted-foreground">
            TEXTO EXATO QUE SERÁ ENVIADO
          </h3>
          <pre className="max-h-48 overflow-auto rounded-sm border border-border bg-background p-2 text-xs whitespace-pre-wrap">
            {pedido.payload}
          </pre>
        </section>

        {/* Mesmo tamanho, mesmo peso, mesma borda. Negar recebe o foco. */}
        <div className="flex gap-2 pt-1">
          <button
            type="button"
            ref={negar}
            onClick={() => {
              aoResponder(false)
            }}
            className="flex-1 cursor-pointer border border-border-strong px-3 py-2 text-sm transition-colors duration-150 hover:bg-surface-muted"
          >
            Negar
          </button>
          <button
            type="button"
            onClick={() => {
              aoResponder(true)
            }}
            className="flex-1 cursor-pointer border border-accent px-3 py-2 text-sm text-accent transition-colors duration-150 hover:bg-accent hover:text-background"
          >
            Permitir uma vez
          </button>
        </div>

        <p className="text-2xs text-muted-foreground">
          Negar não interrompe nada — a resposta vem do modelo local.
        </p>
      </div>
    </div>
  )
}
