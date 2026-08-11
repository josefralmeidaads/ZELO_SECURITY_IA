/**
 * Painel do IRON_MAN_IA — fase 5.
 *
 * apps/web/CLAUDE.md: "O agente é operado por voz. O painel existe para o que
 * voz faz mal." Daí a escolha do que existe aqui: linha do tempo (depuração),
 * escuta (feedback), badge de voz (salvaguarda) e diagnóstico (latência).
 *
 * Não há campo de comando: o painel não é uma segunda interface de comando.
 */
import {
  BadgeDeVoz,
  BarraDeEtapas,
  DialogoDeAutorizacao,
  IndicadorDeEscuta,
  LinhaDoTempo,
} from '@iron/ui'

import { Audio } from './Audio.js'
import { Memoria } from './Memoria.js'
import { Rotinas } from './Rotinas.js'
import { usePainel } from './use-painel.js'

export function App(): React.JSX.Element {
  const painel = usePainel()
  const diagnostico = painel.diagnostico

  return (
    <div className="min-h-screen bg-background text-foreground">
      {painel.autorizacao !== undefined && (
        <DialogoDeAutorizacao
          pedido={painel.autorizacao}
          aoResponder={painel.responder}
        />
      )}
      <header className="flex items-center gap-4 border-b border-border px-4 py-2">
        <span className="font-semibold text-lg">IRON_MAN_IA</span>

        <IndicadorDeEscuta
          estado={painel.escuta}
          {...(painel.confianca === undefined
            ? {}
            : { confianca: painel.confianca })}
        />

        <div className="ml-auto flex items-center gap-3">
          <span
            className="flex items-center gap-1.5 text-2xs text-muted-foreground"
            title={painel.conectado ? 'WebSocket ligado' : 'sem conexão'}
          >
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                painel.conectado ? 'bg-state-ok' : 'bg-state-error'
              }`}
            />
            {painel.conectado ? 'ao vivo' : 'desconectado'}
          </span>

          {/* Sempre visível, nunca colapsa. voice/CLAUDE.md §4. */}
          <BadgeDeVoz voz={painel.voz} />
        </div>
      </header>

      {painel.erro !== undefined && (
        <p className="border-b border-state-error/40 bg-state-error/10 px-4 py-2 text-xs text-state-error">
          {painel.erro} — a API está no ar?{' '}
          <code>pnpm --filter @iron/api dev</code>
        </p>
      )}

      <main className="max-w-6xl lg:grid-cols-[1fr_300px] mx-auto grid gap-6 p-4">
        <section>
          <h2 className="font-semibold mb-1 text-lg">Linha do tempo</h2>
          <p className="mb-3 text-xs text-muted-foreground">
            A cadeia de cada volta: o que ouviu, como entendeu, o que executou e
            o que respondeu. Quando ele errar, é aqui que se vê onde.
          </p>
          <LinhaDoTempo interacoes={painel.interacoes} />
        </section>

        <aside className="flex flex-col gap-6">
          <section>
            <h2 className="font-semibold mb-1 text-lg">Diagnóstico</h2>
            {diagnostico === undefined ? (
              <p className="text-xs text-muted-foreground">carregando…</p>
            ) : (
              <dl className="flex flex-col gap-1.5 rounded-md border border-border bg-surface p-3 text-xs">
                <Linha rotulo="fase" valor={String(diagnostico.fase)} />
                <Linha rotulo="modelo local" valor={diagnostico.modeloLocal} />
                <Linha
                  rotulo="nuvem"
                  valor={diagnostico.nuvemHabilitada ? 'ligada' : 'desligada'}
                  destaque={
                    diagnostico.nuvemHabilitada ? 'text-state-warn' : undefined
                  }
                />
                <Linha
                  rotulo="interações"
                  valor={String(diagnostico.interacoes)}
                />
                {/* D8: exibe de onde veio a decisão de voz — e não oferece troca. */}
                <Linha
                  rotulo={diagnostico.voz.variavel}
                  valor={diagnostico.voz.valorLido}
                />
                <Linha
                  rotulo="voz ativa"
                  valor={diagnostico.voz.ativa ?? 'pipeline offline'}
                />
                {/* D1: qual portão está ativo. Com a nuvem ligada e este
                    valor em `negada-por-omissao`, nada sai — e é bom que
                    isso seja visível em vez de virar mistério. */}
                <Linha
                  rotulo="autorização"
                  valor={diagnostico.apresentadorDeAutorizacao}
                />
                {/* D10: acima de 0,4 a recuperação apertou errado. */}
                <Linha
                  rotulo="com fato pessoal"
                  valor={`${(diagnostico.taxaComFatoPessoal * 100).toFixed(0)}%`}
                  destaque={
                    diagnostico.taxaComFatoPessoal > 0.4
                      ? 'text-state-warn'
                      : undefined
                  }
                />
              </dl>
            )}
          </section>

          <Audio
            audio={painel.audio}
            escolha={painel.escolhaDeAudio}
            aoEscolher={painel.escolherDispositivo}
          />

          <Rotinas />

          <Memoria />

          <section>
            <h2 className="font-semibold mb-1 text-lg">Latência</h2>
            <p className="mb-2 text-xs text-muted-foreground">
              Mediana por etapa. Média esconderia a carga a frio do modelo, que
              acontece uma vez e desloca tudo.
            </p>
            {diagnostico === undefined ||
            diagnostico.medianasMs.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                sem medições ainda
              </p>
            ) : (
              <div className="rounded-md border border-border bg-surface p-3">
                <BarraDeEtapas
                  etapas={diagnostico.medianasMs}
                  className="flex-col items-start gap-1"
                />
                <p className="mt-2 border-t border-border pt-2 text-2xs text-muted-foreground">
                  orçamento total{' '}
                  <span data-numerico>{diagnostico.orcamentoTotalMs}ms</span>
                </p>
              </div>
            )}
          </section>
        </aside>
      </main>
    </div>
  )
}

function Linha({
  rotulo,
  valor,
  destaque,
}: {
  rotulo: string
  valor: string
  // `| undefined` explícito: com exactOptionalPropertyTypes, "ausente" e
  // "presente valendo undefined" são coisas diferentes, e aqui passamos a
  // segunda.
  destaque?: string | undefined
}): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{rotulo}</dt>
      <dd className={destaque ?? ''} data-numerico>
        {valor}
      </dd>
    </div>
  )
}
