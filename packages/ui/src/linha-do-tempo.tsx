import type { Interacao } from '@iron/contracts'

import { BarraDeEtapas } from './barra-de-etapas.js'
import { cn } from './cn.js'

const RESULTADO: Record<
  Interacao['resultado'],
  { rotulo: string; classe: string }
> = {
  sucesso: { rotulo: 'EXECUTADO', classe: 'text-state-ok' },
  ambigua: { rotulo: 'PERGUNTOU', classe: 'text-accent' },
  falha: { rotulo: 'FALHOU', classe: 'text-state-error' },
  abandonada: { rotulo: 'ABANDONADA', classe: 'text-muted-foreground' },
}

/**
 * Como a intenção resolvida aparece para quem está depurando.
 *
 * O nome interno (`pedir_desambiguacao`) é preciso mas ilegível numa lista
 * corrida. O rótulo curto responde "o que ele entendeu" de relance; o nome
 * técnico continua no `title` para quando a resposta for "não era isso".
 */
const INTENCAO: Record<string, string> = {
  comando: 'comando',
  conversa: 'conversa',
  pedir_repeticao: 'não entendeu',
  pedir_desambiguacao: 'ambíguo',
  resposta_de_erro: 'erro',
}

function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour12: false })
}

/**
 * A cadeia `áudio → transcrição → intenção → comando → resultado`.
 *
 * apps/web/CLAUDE.md: "A tela mais útil do projeto. (...) Quando o agente
 * errar (e vai errar), essa cadeia diz **onde**." Por isso a confiança do STT
 * aparece ao lado do que foi ouvido — é o que separa "transcreveu errado" de
 * "entendeu errado", e as duas correções são em lugares diferentes.
 */
export function LinhaDoTempo({
  interacoes,
  className,
}: {
  interacoes: readonly Interacao[]
  className?: string
}): React.JSX.Element {
  if (interacoes.length === 0) {
    return (
      <p className={cn('text-xs text-muted-foreground', className)}>
        Nada ainda. Diga &ldquo;hey jarvis&rdquo; ou mande um texto pela API.
      </p>
    )
  }

  return (
    <ol className={cn('flex flex-col gap-2', className)}>
      {interacoes.map((interacao) => {
        const resultado = RESULTADO[interacao.resultado]
        return (
          <li
            key={interacao.id}
            className="rounded-md border border-border bg-surface px-3 py-2"
          >
            <div className="flex items-center gap-2">
              <span
                className="text-2xs text-muted-foreground"
                data-numerico
                title={interacao.iniciadaEm}
              >
                {hora(interacao.iniciadaEm)}
              </span>

              <span
                className={cn(
                  'font-semibold tracking-wide text-2xs',
                  resultado.classe,
                )}
              >
                {resultado.rotulo}
              </span>

              {interacao.intencao !== undefined && (
                <span
                  className="rounded-sm bg-surface-muted px-1.5 py-0.5 text-2xs text-muted-foreground"
                  title={interacao.intencao}
                >
                  {INTENCAO[interacao.intencao] ?? interacao.intencao}
                </span>
              )}

              {/* Veio do modelo ou o domínio resolveu? É a diferença entre
                  "ele inventou" e "ele executou". */}
              <span
                className={cn(
                  'text-2xs',
                  interacao.origem === 'llm'
                    ? 'text-state-info'
                    : 'text-muted-foreground',
                )}
              >
                {interacao.origem === 'llm' ? 'llm' : 'domínio'}
              </span>
            </div>

            <p className="mt-1 text-sm">
              <span className="text-muted-foreground">ouviu </span>
              {interacao.enunciado}
              {interacao.confianca !== undefined && (
                <span
                  className="ml-2 text-2xs text-muted-foreground"
                  data-numerico
                >
                  conf. {interacao.confianca.toFixed(2)}
                </span>
              )}
            </p>

            <p className="text-sm text-muted-foreground">
              <span className="text-muted-foreground/70">respondeu </span>
              {interacao.resposta}
            </p>

            {interacao.comandos.length > 0 && (
              <ul className="mt-1 flex flex-wrap gap-2">
                {interacao.comandos.map((comando) => (
                  <li
                    key={`${comando.dispositivoId}-${comando.acao}`}
                    className="rounded-sm border border-border-strong px-1.5 py-0.5 text-2xs"
                  >
                    {comando.acao} · {comando.dispositivo}
                  </li>
                ))}
              </ul>
            )}

            <BarraDeEtapas etapas={interacao.etapas} className="mt-1.5" />
          </li>
        )
      })}
    </ol>
  )
}
