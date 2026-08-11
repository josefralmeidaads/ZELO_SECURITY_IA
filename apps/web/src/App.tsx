/**
 * Painel do IRON_MAN_IA — o Core é a interface.
 *
 * Direção visual: `docs/briefing-ui-jarvis.md`. Em repouso a tela é cabeçalho
 * + Core e mais nada; linha do tempo, diagnóstico, áudio, frases, memória e
 * latência vivem em **camadas sobrepostas**, abertas por nó orbital, por
 * tecla, e — quando o resolvedor conhecer a intenção — por voz.
 *
 * `apps/web/CLAUDE.md` continua valendo inteiro: "o agente é operado por voz,
 * o painel existe para o que voz faz mal". **Não há campo de comando.**
 */
import {
  AmbienteHud,
  BadgeDeVoz,
  BarraDeEtapas,
  AnelOrbital,
  BarraOrbital,
  Camada,
  DialogoDeAutorizacao,
  LeituraHud,
  Legenda,
  LinhaDoTempo,
  PilulaDeAtividade,
  Reator,
  brasasDoEstado,
  rotuloDoEstado,
  type EstadoDoReator,
  type NoOrbital,
} from '@iron/ui'
import { useCallback, useEffect, useState } from 'react'

import { Audio } from './Audio.js'
import { Memoria } from './Memoria.js'
import { Rotinas } from './Rotinas.js'
import { usePainel } from './use-painel.js'

type NomeDeCamada =
  'historico' | 'diagnostico' | 'latencia' | 'audio' | 'frases' | 'memoria'

const CAMADAS: readonly { id: NomeDeCamada; rotulo: string; atalho: string }[] =
  [
    { id: 'historico', rotulo: 'histórico', atalho: '1' },
    { id: 'diagnostico', rotulo: 'diagnóstico', atalho: '2' },
    { id: 'latencia', rotulo: 'latência', atalho: '3' },
    { id: 'audio', rotulo: 'áudio', atalho: '4' },
    { id: 'frases', rotulo: 'frases', atalho: '5' },
    { id: 'memoria', rotulo: 'memória', atalho: '6' },
  ]

export function App(): React.JSX.Element {
  const painel = usePainel()
  const diagnostico = painel.diagnostico
  /**
   * O último pedido feito **aqui** — clique ou tecla. Fechar também é pedido,
   * com nome vazio: é o que permite comparar com o pedido falado por instante
   * e saber qual dos dois vale, sem um efeito sincronizando dois estados.
   */
  const [local, setLocal] = useState<{
    nome: NomeDeCamada | undefined
    em: number
  }>({ nome: undefined, em: 0 })

  // O Core conhece cinco estados; o pipeline reporta três. `pensando` e
  // `falando` entram quando o pipeline os reportar — o mapa já os aceita, em
  // vez de nascer com um `else` que engole o caso novo.
  const estado: EstadoDoReator = painel.escuta

  const abrirCamada = useCallback((nome: NomeDeCamada) => {
    setLocal({ nome, em: Date.now() })
  }, [])

  const fechar = useCallback(() => {
    setLocal({ nome: undefined, em: Date.now() })
  }, [])

  /**
   * Qual camada está aberta: **o pedido mais recente ganha**.
   *
   * Derivado no render, e não sincronizado por efeito. Escrever estado dentro
   * de um efeito provoca render em cascata (`react-hooks/set-state-in-effect`)
   * — e aqui daria também um caso desagradável: eu fecho a camada que a voz
   * abriu, o efeito reage ao mesmo pedido de novo, e ela reabre sozinha.
   */
  const porVoz = painel.painelPedido
  const camada: NomeDeCamada | undefined =
    porVoz !== undefined && porVoz.em > local.em
      ? CAMADAS.find((item) => item.id === porVoz.nome)?.id
      : local.nome

  /**
   * Ponte entre o `id: string` dos nós e o nome tipado da camada.
   *
   * Valida em vez de fazer `as`: um id que não existe seria um cast silencioso
   * para um estado impossível, e o sintoma apareceria como camada que não abre
   * — sem erro em lugar nenhum.
   */
  const abrir = useCallback(
    (id: string) => {
      const escolhida = CAMADAS.find((item) => item.id === id)
      if (escolhida !== undefined) abrirCamada(escolhida.id)
    },
    [abrirCamada],
  )

  // Atalhos `1` a `6`. Ignorados enquanto se digita, senão escrever "1" numa
  // frase abriria o histórico no meio da palavra.
  useEffect(() => {
    const aoTeclar = (evento: KeyboardEvent): void => {
      const alvo = evento.target
      const digitando =
        alvo instanceof HTMLElement &&
        (alvo.tagName === 'INPUT' ||
          alvo.tagName === 'TEXTAREA' ||
          alvo.tagName === 'SELECT' ||
          alvo.isContentEditable)
      if (digitando || evento.ctrlKey || evento.altKey || evento.metaKey) return

      const escolhida = CAMADAS.find((item) => item.atalho === evento.key)
      if (escolhida !== undefined) {
        evento.preventDefault()
        abrirCamada(escolhida.id)
      }
    }

    window.addEventListener('keydown', aoTeclar)
    return () => {
      window.removeEventListener('keydown', aoTeclar)
    }
  }, [abrirCamada])

  const nos: NoOrbital[] = CAMADAS.map((item) => ({
    ...item,
    leitura:
      item.id === 'historico' ? String(painel.interacoes.length) : undefined,
  }))

  return (
    <div className="relative flex min-h-dvh flex-col text-foreground">
      <AmbienteHud intensidade={brasasDoEstado(estado)} />

      {painel.autorizacao !== undefined && (
        <DialogoDeAutorizacao
          pedido={painel.autorizacao}
          aoResponder={painel.responder}
        />
      )}

      <Cabecalho painel={painel} />

      {painel.erro !== undefined && (
        <p className="relative border-b border-state-error/40 bg-state-error/10 px-5 py-2 text-xs text-state-error">
          {painel.erro} — a API está no ar?{' '}
          <code>pnpm --filter @iron/api dev</code>
        </p>
      )}

      {/* O Core não divide a tela com ninguém. Ele é a tela. */}
      <main className="relative flex flex-1 flex-col items-center justify-center gap-6 p-4">
        <div className="relative flex aspect-square w-full max-w-[min(76vh,760px)] items-center justify-center">
          {/* O anel exige contêiner quadrado e espaço para não colidir com o
              Core; abaixo de `xl` ele vira a barra logo abaixo. */}
          <AnelOrbital nos={nos} aoAbrir={abrir} className="xl:block hidden" />
          <Reator
            estado={estado}
            confianca={painel.confianca}
            nivel={painel.nivel}
            tamanho="min(52vh, 520px)"
            className="anima-entrar"
          />
        </div>

        {/* O rótulo fica FORA do círculo. Dentro, ele caía por cima do brilho
            do núcleo e ficava ilegível justamente no estado que mais importa
            ler — "escutando". */}
        <div className="flex flex-col items-center gap-1">
          <span
            className="brilho-acento font-mono text-[clamp(13px,1.9vh,22px)] tracking-[0.3em] uppercase"
            style={{ color: 'var(--color-accent)' }}
            aria-live="polite"
          >
            {rotuloDoEstado(estado)}
          </span>
          {painel.confianca !== undefined && estado !== 'ouvindo' && (
            <span className="text-2xs text-muted-foreground" data-numerico>
              {(painel.confianca * 100).toFixed(0)}% de confiança na transcrição
            </span>
          )}
        </div>

        <PilulaDeAtividade estado={estado} />

        <Legenda ouviu={painel.ouviu} frases={painel.legenda} />

        {painel.ouviu === undefined && painel.legenda.length === 0 && (
          <UltimaFala interacoes={painel.interacoes} />
        )}

        <BarraOrbital nos={nos} aoAbrir={abrir} className="xl:hidden" />
      </main>

      <Camada
        aberta={camada === 'historico'}
        titulo="Linha do tempo"
        descricao="A cadeia de cada volta: o que ouviu, como entendeu, o que executou e o que respondeu. Quando ele errar, é aqui que se vê onde."
        aoFechar={fechar}
      >
        <LinhaDoTempo interacoes={painel.interacoes} />
      </Camada>

      <Camada
        aberta={camada === 'diagnostico'}
        titulo="Diagnóstico"
        aoFechar={fechar}
        largura="media"
      >
        {diagnostico === undefined ? (
          <p className="text-xs text-muted-foreground">carregando…</p>
        ) : (
          <dl className="flex flex-col">
            <LeituraHud rotulo="fase" valor={String(diagnostico.fase)} />
            <LeituraHud rotulo="modelo local" valor={diagnostico.modeloLocal} />
            <LeituraHud
              rotulo="nuvem"
              valor={diagnostico.nuvemHabilitada ? 'ligada' : 'desligada'}
              destaque={
                diagnostico.nuvemHabilitada ? 'text-state-warn' : undefined
              }
            />
            <LeituraHud
              rotulo="interações"
              valor={String(diagnostico.interacoes)}
            />
            {/* D8: exibe de onde veio a decisão de voz — e não oferece troca. */}
            <LeituraHud
              rotulo={diagnostico.voz.variavel}
              valor={diagnostico.voz.valorLido}
            />
            <LeituraHud
              rotulo="voz ativa"
              valor={diagnostico.voz.ativa ?? 'pipeline offline'}
            />
            {/* D1: com a nuvem ligada e este valor em `negada-por-omissao`,
                nada sai — e é bom que isso apareça em vez de virar mistério. */}
            <LeituraHud
              rotulo="autorização"
              valor={diagnostico.apresentadorDeAutorizacao}
            />
            {/* D10: acima de 0,4 a recuperação apertou errado. */}
            <LeituraHud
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
      </Camada>

      <Camada
        aberta={camada === 'latencia'}
        titulo="Latência"
        descricao="Mediana por etapa. Média esconderia a carga a frio do modelo, que acontece uma vez e desloca tudo."
        aoFechar={fechar}
        largura="media"
      >
        {diagnostico === undefined || diagnostico.medianasMs.length === 0 ? (
          <p className="text-xs text-muted-foreground">sem medições ainda</p>
        ) : (
          <>
            <BarraDeEtapas
              etapas={diagnostico.medianasMs}
              className="flex-col items-start gap-1"
            />
            <p className="mt-3 border-t border-border pt-2 text-2xs text-muted-foreground">
              orçamento total{' '}
              <span data-numerico>{diagnostico.orcamentoTotalMs}ms</span>
            </p>
          </>
        )}
      </Camada>

      <Camada
        aberta={camada === 'audio'}
        titulo="Áudio"
        aoFechar={fechar}
        largura="media"
      >
        <Audio
          audio={painel.audio}
          escolha={painel.escolhaDeAudio}
          aoEscolher={painel.escolherDispositivo}
        />
      </Camada>

      <Camada aberta={camada === 'frases'} titulo="Frases" aoFechar={fechar}>
        <Rotinas />
      </Camada>

      <Camada aberta={camada === 'memoria'} titulo="Memória" aoFechar={fechar}>
        <Memoria />
      </Camada>
    </div>
  )
}

function Cabecalho({
  painel,
}: {
  painel: ReturnType<typeof usePainel>
}): React.JSX.Element {
  return (
    <header className="backdrop-blur-md relative z-20 flex items-center gap-5 border-b border-border bg-background/50 px-5 py-3">
      <span className="flex items-baseline gap-2">
        <span className="brilho-acento font-semibold text-lg tracking-[0.24em] text-accent">
          IRON_MAN_IA
        </span>
        <span className="rotulo-hud">jarvis</span>
      </span>

      <div className="ml-auto flex items-center gap-4">
        <span
          className="rotulo-hud flex items-center gap-2"
          title={painel.conectado ? 'WebSocket ligado' : 'sem conexão'}
        >
          <span className="relative flex h-1.5 w-1.5">
            {painel.conectado && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-state-ok opacity-70" />
            )}
            <span
              className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
                painel.conectado ? 'bg-state-ok' : 'bg-state-error'
              }`}
            />
          </span>
          {painel.conectado ? 'ao vivo' : 'desconectado'}
        </span>

        {/* Sempre visível, nunca colapsa. voice/CLAUDE.md §4. */}
        <BadgeDeVoz voz={painel.voz} />
      </div>
    </header>
  )
}

/**
 * A última coisa que ele ouviu e respondeu, logo abaixo do Core.
 *
 * É o único conteúdo que fica na tela de repouso, e tem motivo: o Core
 * responde "ele está me ouvindo?" mas não "o que ele entendeu?". Sem isto,
 * conferir a última volta exigiria abrir uma camada — o que é fricção demais
 * para a pergunta mais frequente do dia.
 */
function UltimaFala({
  interacoes,
}: {
  interacoes: ReturnType<typeof usePainel>['interacoes']
}): React.JSX.Element | null {
  const ultima = interacoes[0]
  if (ultima === undefined) return null

  return (
    <div className="anima-entrar max-w-2xl text-center">
      <p className="text-sm text-muted-foreground">“{ultima.enunciado}”</p>
      <p className="mt-1 text-base text-foreground">{ultima.resposta}</p>
      <p className="rotulo-hud mt-2">
        {ultima.intencao ?? 'sem intenção'} · {ultima.resultado}
      </p>
    </div>
  )
}
