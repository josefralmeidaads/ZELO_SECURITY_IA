/**
 * Folha de prova dos tokens — entrega da fase 0.
 *
 * Não é o painel. Serve para confirmar, no navegador, que os tokens de
 * design-system/iron_man_ia-painel/MASTER.md estão aplicados e legíveis
 * antes de qualquer componente real existir.
 */

type Estado = {
  readonly rotulo: string
  readonly classe: string
  readonly contraste: string
  readonly significado: string
}

const ESTADOS: readonly Estado[] = [
  {
    rotulo: 'EXECUTADO',
    classe: 'text-state-ok',
    contraste: '8.85:1',
    significado: 'comando concluído, dispositivo online',
  },
  {
    rotulo: 'HÁ 4 min',
    classe: 'text-state-warn',
    contraste: '8.91:1',
    significado: 'estado possivelmente desatualizado',
  },
  {
    rotulo: 'SEM RESPOSTA',
    classe: 'text-state-error',
    contraste: '7.29:1',
    significado: 'falha, comando não executado',
  },
  {
    rotulo: 'ENVIADO À NUVEM',
    classe: 'text-state-info',
    contraste: '7.93:1',
    significado: 'reservado: dado pessoal saiu da máquina',
  },
]

const ETAPAS: readonly (readonly [string, number, number])[] = [
  ['captura', 180, 200],
  ['transcricao', 640, 800],
  ['resolucao', 40, 100],
  ['llm', 1820, 1500],
  ['sintese', 260, 300],
]

function corDaLatencia(gasto: number, alvo: number): string {
  if (gasto <= alvo) return 'text-state-ok'
  return gasto > alvo * 2 ? 'text-state-error' : 'text-state-warn'
}

export function App(): React.JSX.Element {
  const total = ETAPAS.reduce((soma, [, gasto]) => soma + gasto, 0)

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border px-4 py-2">
        <span className="font-semibold text-lg">IRON_MAN_IA</span>

        {/* Badge de voz ativa — nunca colapsa em ícone. MASTER.md §7.1 */}
        <span className="font-medium tracking-wide flex items-center gap-2 rounded-md bg-surface-muted px-2 py-1 text-2xs text-muted-foreground">
          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 3v18M7 8v8M17 8v8M3 11v2M21 11v2"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              fill="none"
            />
          </svg>
          VOZ PÚBLICA
        </span>
      </header>

      <main className="max-w-4xl mx-auto flex flex-col gap-6 p-4">
        <section>
          <h2 className="font-semibold mb-2 text-lg">Estado</h2>
          <p className="mb-3 text-xs text-muted-foreground">
            Nada depende só de cor — cada estado carrega rótulo além do tom.
          </p>
          <ul className="flex flex-col gap-2">
            {ESTADOS.map((estado) => (
              <li
                key={estado.rotulo}
                className="flex items-center gap-3 rounded-md border border-border bg-surface px-3 py-2"
              >
                <span
                  className={`${estado.classe} font-semibold tracking-wide text-2xs`}
                >
                  {estado.rotulo}
                </span>
                <span className="text-xs text-muted-foreground">
                  {estado.significado}
                </span>
                <span
                  className="ml-auto text-2xs text-muted-foreground"
                  data-numerico
                >
                  {estado.contraste}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h2 className="font-semibold mb-2 text-lg">Latência por etapa</h2>
          <p className="mb-3 text-xs text-muted-foreground">
            Orçamento da D6: 2,9s percebidos. Quem estoura o alvo fica colorido
            — o gargalo tem que ser visível sem abrir nada.
          </p>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="tracking-wide bg-surface-muted text-left text-2xs text-muted-foreground">
                <th className="font-medium px-3 py-2">ETAPA</th>
                <th className="font-medium px-3 py-2 text-right">GASTO</th>
                <th className="font-medium px-3 py-2 text-right">ALVO</th>
              </tr>
            </thead>
            <tbody>
              {ETAPAS.map(([nome, gasto, alvo]) => (
                <tr key={nome} className="border-b border-border">
                  <td className="px-3 py-2">{nome}</td>
                  <td
                    className={`px-3 py-2 text-right ${corDaLatencia(gasto, alvo)}`}
                    data-numerico
                  >
                    {gasto} ms
                  </td>
                  <td
                    className="px-3 py-2 text-right text-muted-foreground"
                    data-numerico
                  >
                    {alvo} ms
                  </td>
                </tr>
              ))}
              <tr>
                <td className="font-semibold px-3 py-2">total</td>
                <td
                  className={`font-semibold px-3 py-2 text-right ${corDaLatencia(total, 2900)}`}
                  data-numerico
                >
                  {total} ms
                </td>
                <td
                  className="px-3 py-2 text-right text-muted-foreground"
                  data-numerico
                >
                  2900 ms
                </td>
              </tr>
            </tbody>
          </table>
        </section>

        <section>
          <h2 className="font-semibold mb-2 text-lg">Acento</h2>
          <p className="mb-3 text-xs text-muted-foreground">
            Âmbar é a atenção do agente — não é aviso. Aviso é laranja.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="cursor-pointer rounded-md border border-accent px-3 py-1.5 text-sm text-accent transition-colors duration-150 hover:bg-accent hover:text-background"
            >
              Permitir
            </button>
            <button
              type="button"
              className="cursor-pointer rounded-md border border-border-strong px-3 py-1.5 text-sm transition-colors duration-150 hover:bg-surface-muted"
            >
              Negar
            </button>
            <span className="text-xs text-muted-foreground">
              mesmo peso visual — MASTER.md §7.2
            </span>
          </div>
        </section>
      </main>
    </div>
  )
}
