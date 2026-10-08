/**
 * Painel do ZELO_SECURITY_IA — o Core é a interface.
 *
 * Direção visual: `docs/briefing-ui-zelo.md`. Em repouso a tela é cabeçalho
 * + Core e mais nada; linha do tempo, diagnóstico, áudio, frases, memória e
 * latência vivem em **camadas sobrepostas**, abertas por nó orbital, por
 * tecla, e — quando o resolvedor conhecer a intenção — por voz.
 *
 * `apps/web/CLAUDE.md` continua valendo inteiro: "o agente é operado por voz,
 * o painel existe para o que voz faz mal". **Não há campo de comando.**
 */
import {
  AmbienteHud,
  AnelOrbital,
  BadgeDeVoz,
  Barra,
  BarraDeEtapas,
  BarraOrbital,
  BotaoDeFalar,
  BotoesDaLigacao,
  Camada,
  Core,
  DialogoDeAutorizacao,
  FormaDeOnda,
  Instrumento,
  LeituraHud,
  Legenda,
  LinhaDeEstado,
  LinhaDoTempo,
  Mostrador,
  PilulaDeAtividade,
  Teleporte,
  brasasDoEstado,
  cn,
  rotuloDoEstado,
  type EstadoDoReator,
  type NoOrbital,
} from '@zelo/ui'
import { useCallback, useEffect, useState } from 'react'

import { Alarme } from './Alarme.js'
import { Audio } from './Audio.js'
import { Camera } from './Camera.js'
import { Chamada } from './Chamada.js'
import { aoPedirFoto, aoPedirReinicioDasCameras } from './foto-pendente.js'
import { FotoDaPassagem } from './FotoDaPassagem.js'
import { Maquina } from './Maquina.js'
import { Memoria } from './Memoria.js'
import { Biometria } from './Biometria.js'
import { Veiculos } from './Veiculos.js'
import { ConfigCamera } from './ConfigCamera.js'
import { Notificacoes } from './Notificacoes.js'
import { enderecoDaPagina, painelPelaUrl } from './qual-painel.js'
import { Rotinas } from './Rotinas.js'
import { reiniciarTodasAsCameras } from './use-cameras.js'
import { usePainel } from './use-painel.js'

type NomeDeCamada =
  | 'historico'
  | 'diagnostico'
  | 'latencia'
  | 'audio'
  | 'frases'
  | 'memoria'
  | 'camera'
  | 'avisos'
  | 'cameras'
  | 'biometria'
  | 'chamada'
  | 'veiculos'
  | 'maquina'

const NESTA_MAQUINA = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
  window.location.hostname,
)

const CAMADAS: readonly { id: NomeDeCamada; rotulo: string; atalho: string }[] =
  [
    { id: 'historico', rotulo: 'histórico', atalho: '1' },
    { id: 'diagnostico', rotulo: 'diagnóstico', atalho: '2' },
    { id: 'latencia', rotulo: 'latência', atalho: '3' },
    { id: 'audio', rotulo: 'áudio', atalho: '4' },
    { id: 'frases', rotulo: 'frases', atalho: '5' },
    { id: 'memoria', rotulo: 'memória', atalho: '6' },
    { id: 'camera', rotulo: 'câmera', atalho: '7' },
    { id: 'avisos', rotulo: 'avisos', atalho: '8' },
    { id: 'cameras', rotulo: 'config. câmera', atalho: '9' },
    { id: 'biometria', rotulo: 'biometria', atalho: '0' },
    { id: 'chamada', rotulo: 'chamada', atalho: 'c' },
    { id: 'veiculos', rotulo: 'veículos', atalho: 'v' },
    // Só no PC: o perfil decide o que sobe nesta máquina, e quem o troca é
    // quem está nela — não um celular pelo túnel.
    ...(NESTA_MAQUINA
      ? [{ id: 'maquina' as const, rotulo: 'máquina', atalho: 'm' }]
      : []),
  ]

const CHAVE_DA_MOLDURA = 'iron:moldura'

export function App(): React.JSX.Element {
  const painel = usePainel()
  const diagnostico = painel.diagnostico

  /**
   * Se a moldura de instrumentos aparece.
   *
   * Lido do `localStorage` no inicializador do `useState`, e não num efeito:
   * num efeito, o primeiro quadro mostraria a moldura para quem a desligou, e
   * ela sumiria em seguida — um pisco a cada carregamento.
   */
  const [molduraLocal, setMolduraLocal] = useState<{
    visivel: boolean
    em: number
  }>(() => ({
    visivel: localStorage.getItem(CHAVE_DA_MOLDURA) !== 'oculta',
    em: 0,
  }))

  const alternarMoldura = useCallback(() => {
    setMolduraLocal((atual) => {
      localStorage.setItem(
        CHAVE_DA_MOLDURA,
        atual.visivel ? 'oculta' : 'visivel',
      )
      return { visivel: !atual.visivel, em: Date.now() }
    })
  }, [])
  /**
   * O último pedido feito **aqui** — clique ou tecla. Fechar também é pedido,
   * com nome vazio: é o que permite comparar com o pedido falado por instante
   * e saber qual dos dois vale, sem um efeito sincronizando dois estados.
   */
  const [local, setLocal] = useState<{
    nome: NomeDeCamada | undefined
    em: number
    origem?: { x: number; y: number }
  }>({ nome: undefined, em: 0 })

  // O Core conhece cinco estados; o pipeline reporta três. `pensando` e
  // `falando` entram quando o pipeline os reportar — o mapa já os aceita, em
  // vez de nascer com um `else` que engole o caso novo.
  const estado: EstadoDoReator = painel.escuta

  const abrirCamada = useCallback(
    (nome: NomeDeCamada, origem?: { x: number; y: number }) => {
      setLocal({ nome, em: Date.now(), ...(origem ? { origem } : {}) })
    },
    [],
  )

  const fechar = useCallback(() => {
    setLocal({ nome: undefined, em: Date.now() })
  }, [])

  /**
   * `?foto=<id>` — o push da câmera foi tocado. Lido uma vez, na abertura: é
   * o service worker que navega para cá com o id da passagem.
   */
  const [foto, setFoto] = useState<string | undefined>(
    () => new URLSearchParams(window.location.search).get('foto') ?? undefined,
  )
  // O que a passagem aberta pelo push é: o título da camada diz.
  const [oQueE, setOQueE] = useState<
    'pessoa' | 'carro' | 'moto' | 'veiculo' | undefined
  >()
  const fecharFoto = useCallback(() => {
    setFoto(undefined)
    setOQueE(undefined)
    window.history.replaceState(null, '', enderecoDaPagina())
  }, [])

  // Push tocado: a foto chega por `foto-pendente.ts`, que junta a mensagem do
  // service worker e o id que ele deixa guardado para quando o iPhone
  // recarrega a página no lugar de entregar a mensagem.
  useEffect(
    () =>
      aoPedirFoto((id) => {
        // Na URL também: se a página recarregar por qualquer motivo, o modal
        // volta aberto — e a escuta não sobe para pedir o microfone.
        window.history.replaceState(
          null,
          '',
          enderecoDaPagina(`foto=${encodeURIComponent(id)}`),
        )
        setFoto(id)
      }),
    [],
  )

  // Push de câmera fora do ar tocado: reinicia todas e abre a câmera, para o
  // dono ver voltar. Tira o `?cameras=` da URL: recarregar não reinicia de novo.
  useEffect(
    () =>
      aoPedirReinicioDasCameras(() => {
        if (new URLSearchParams(window.location.search).has('cameras')) {
          window.history.replaceState(null, '', enderecoDaPagina())
        }
        reiniciarTodasAsCameras()
        abrirCamada('camera')
      }),
    [abrirCamada],
  )

  /**
   * Qual camada está aberta: **o pedido mais recente ganha**.
   *
   * Derivado no render, e não sincronizado por efeito. Escrever estado dentro
   * de um efeito provoca render em cascata (`react-hooks/set-state-in-effect`)
   * — e aqui daria também um caso desagradável: eu fecho a camada que a voz
   * abriu, o efeito reage ao mesmo pedido de novo, e ela reabre sozinha.
   */
  const porVoz = painel.painelPedido

  /**
   * A moldura obedece ao pedido mais recente — botão ou voz.
   *
   * Mesmo desenho da camada: comparar instantes em vez de sincronizar dois
   * estados por efeito. Sem isso, esconder pela voz e mostrar pelo botão
   * brigariam, e o último a renderizar ganharia.
   */
  const interfacePorVoz = painel.interfacePedida
  const comMoldura =
    interfacePorVoz !== undefined && interfacePorVoz.em > molduraLocal.em
      ? interfacePorVoz.mostrar
      : molduraLocal.visivel
  const camada: NomeDeCamada | undefined =
    porVoz !== undefined && porVoz.em > local.em
      ? CAMADAS.find((item) => item.id === porVoz.nome)?.id
      : local.nome

  /**
   * De onde a camada cresce.
   *
   * Só existe quando ela foi aberta por clique: tecla e voz não têm ponto na
   * tela, e inventar um faria a janela nascer de um lugar que o usuário não
   * tocou — pior que nascer do centro, que é onde o Core está.
   */
  const origemDaCamada =
    porVoz !== undefined && porVoz.em > local.em ? undefined : local.origem

  /**
   * Ponte entre o `id: string` dos nós e o nome tipado da camada.
   *
   * Valida em vez de fazer `as`: um id que não existe seria um cast silencioso
   * para um estado impossível, e o sintoma apareceria como camada que não abre
   * — sem erro em lugar nenhum.
   */
  const abrir = useCallback(
    (id: string, origem?: { x: number; y: number }) => {
      const escolhida = CAMADAS.find((item) => item.id === id)
      if (escolhida !== undefined) abrirCamada(escolhida.id, origem)
    },
    [abrirCamada],
  )

  // Atalhos `1` a `0`, `c` para a Chamada, `v` para os Veículos e `m` para a
  // Máquina (só no PC). Ignorados enquanto se digita, senão escrever "1" numa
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

  // Com uma camada por cima (câmera, foto do push…), o HUD de trás congela:
  // brasas, Core e as animações infinitas. No notebook com Iris Xe
  // (2026-10-07) o painel tomava 55–86% da placa do YOLO.
  const hudPausado = camada !== undefined || foto !== undefined
  // Perfil `essencial`: o HUD leve até em repouso — sem brasas, anéis
  // parados e o Core a 12 quadros por segundo. A placa fica para o YOLO.
  const hudLeve = painel.diagnostico?.hudLeve === true

  return (
    <div
      className="relative flex min-h-dvh flex-col text-foreground"
      data-hud-pausado={hudPausado || hudLeve ? '' : undefined}
    >
      <AmbienteHud
        intensidade={brasasDoEstado(estado)}
        pausado={hudPausado || hudLeve}
      />

      {painel.autorizacao !== undefined && (
        <DialogoDeAutorizacao
          pedido={painel.autorizacao}
          aoResponder={painel.responder}
        />
      )}

      <Cabecalho
        painel={painel}
        comMoldura={comMoldura}
        aoAlternarMoldura={alternarMoldura}
      />

      {painel.erro !== undefined && (
        <p className="relative border-b border-state-error/40 bg-state-error/10 px-5 py-2 text-xs text-state-error">
          {painel.erro} — a API está no ar?{' '}
          <code>pnpm --filter @zelo/api dev</code>
        </p>
      )}

      {/* Aberto no perfil essencial sem saber (a API demorou na abertura, ou
          o perfil mudou depois): o console é o painel dele (spec E5).
          Recarregar é escolha de quem olha. */}
      {hudLeve && !painelPelaUrl() && (
        <p className="relative flex flex-wrap items-center gap-3 border-b border-state-warn/40 bg-state-warn/10 px-5 py-2 text-xs text-state-warn">
          O Zelo está no perfil essencial, que tem um console mais leve.
          <button
            type="button"
            onClick={() => {
              window.location.reload()
            }}
            className="rotulo-hud cursor-pointer border border-state-warn px-2 py-1"
          >
            abrir o console
          </button>
        </p>
      )}

      {/* O Core no centro, a moldura de instrumentos nas laterais.
          Ela **só some quando o usuário manda** — por botão ou por voz. Some
          sozinha durante a conversa era ideia minha, e estava errada: o
          momento em que os instrumentos mais interessam é justamente aquele em
          que ele está trabalhando. */}
      <main className="xl:grid-cols-[220px_minmax(0,1fr)_220px] relative grid flex-1 grid-cols-1 items-center gap-4 p-4">
        <Moldura lado="esquerda" recolhida={!comMoldura} painel={painel} />

        <div className="flex flex-col items-center justify-center gap-5">
          <div className="relative flex aspect-square w-full max-w-[min(70vh,700px)] items-center justify-center">
            {/* O anel exige contêiner quadrado e espaço para não colidir com o
              Core; abaixo de `xl` ele vira a barra logo abaixo. */}
            <AnelOrbital
              nos={nos}
              aoAbrir={abrir}
              className="xl:block hidden"
            />
            <Core
              estado={estado}
              nivel={painel.nivel}
              confianca={painel.confianca}
              tamanho="min(60vh, 620px)"
              className="anima-entrar"
              // Atrás de uma camada (câmera, foto do push…) ele congela: a
              // placa é a mesma do YOLO no notebook com Iris (2026-10-07).
              pausado={hudPausado}
              fpsMaximo={hudLeve ? 12 : undefined}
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
                {(painel.confianca * 100).toFixed(0)}% de confiança na
                transcrição
              </span>
            )}
          </div>

          <PilulaDeAtividade estado={estado} />

          {/* Só com a central configurada (`ALARME_MAC` e `ALARME_SENHA`). Na
              tela de repouso porque armar ao sair é o gesto do dia — abrir
              uma camada para isso seria um toque a mais, toda vez. */}
          {diagnostico?.alarme === true && <Alarme />}

          {/* O modo ligação: aparece só durante a volta. */}
          <BotoesDaLigacao
            estado={estado}
            nivel={painel.nivel}
            aoCalar={painel.calar}
          />

          {/* Falar pelo navegador. Só existe onde há microfone: no celular
              aberto por IP na LAN não há contexto seguro, e um botão que não
              pode funcionar é pior que botão nenhum.

              Fica visível **inclusive enquanto ele responde**: é aqui que mora
              o "parar de escutar", e escondê-lo durante a fala deixaria o
              microfone aberto sem controle à vista justamente quando o
              usuário quer desligá-lo. */}
          {painel.podeFalar && (
            <BotaoDeFalar
              falando={painel.falando}
              nivel={painel.nivel}
              aoAlternar={painel.alternarMicrofone}
              escutandoSempre={painel.escutandoSempre}
              aoAlternarEscuta={painel.alternarEscutaContinua}
              precisaDeToque={painel.precisaDeToque}
            />
          )}

          <Legenda ouviu={painel.ouviu} frases={painel.legenda} />

          {painel.ouviu === undefined && painel.legenda.length === 0 && (
            <UltimaFala interacoes={painel.interacoes} />
          )}

          <BarraOrbital nos={nos} aoAbrir={abrir} className="xl:hidden" />
        </div>

        <Moldura lado="direita" recolhida={!comMoldura} painel={painel} />
      </main>

      <Camada
        aberta={camada === 'historico'}
        titulo="Linha do tempo"
        descricao="A cadeia de cada volta: o que ouviu, como entendeu, o que executou e o que respondeu. Quando ele errar, é aqui que se vê onde."
        aoFechar={fechar}
        origem={origemDaCamada}
      >
        <LinhaDoTempo interacoes={painel.interacoes} />
      </Camada>

      <Camada
        aberta={camada === 'diagnostico'}
        titulo="Diagnóstico"
        aoFechar={fechar}
        origem={origemDaCamada}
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
        origem={origemDaCamada}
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
        origem={origemDaCamada}
        largura="media"
      >
        <Audio
          audio={painel.audio}
          escolha={painel.escolhaDeAudio}
          aoEscolher={painel.escolherDispositivo}
        />
      </Camada>

      <Camada
        aberta={camada === 'frases'}
        titulo="Frases"
        aoFechar={fechar}
        origem={origemDaCamada}
      >
        <Rotinas
          rotinas={painel.rotinas}
          aoCriar={painel.criarRotina}
          aoEsquecer={painel.esquecerRotina}
        />
      </Camada>

      <Camada
        aberta={camada === 'camera'}
        titulo="Câmeras"
        aoFechar={fechar}
        origem={origemDaCamada}
        largura="tela"
      >
        {/* Só montada aberta: a camada fechada continua no DOM, e a câmera
            transmitindo escondida gastaria GPU e rede para ninguém. */}
        {camada === 'camera' && <Camera economizarVideo={hudLeve} />}
      </Camada>

      <Camada
        aberta={camada === 'avisos'}
        titulo="Avisos da câmera"
        descricao="Push e WhatsApp a cada pessoa que passar pela entrada: na chegada, com a foto, e na saída, com o tempo que ficou."
        aoFechar={fechar}
        origem={origemDaCamada}
        largura="media"
      >
        {camada === 'avisos' && <Notificacoes />}
      </Camada>

      <Camada
        aberta={camada === 'cameras'}
        titulo="Config. Câmera"
        descricao="As câmeras que o Zelo conhece, a busca na rede e qual ele assiste. A zona da porta se desenha na camada da câmera (7), sobre o vídeo."
        aoFechar={fechar}
        origem={origemDaCamada}
        largura="media"
      >
        {camada === 'cameras' && <ConfigCamera />}
      </Camada>

      <Camada
        aberta={camada === 'biometria'}
        titulo="Biometria"
        descricao="Quem o Zelo reconhece, de frente pelo rosto e de costas pela roupa do dia. Cadastre por uma câmera da casa ou pela deste aparelho; apague a amostra errada."
        aoFechar={fechar}
        origem={origemDaCamada}
        largura="media"
      >
        {camada === 'biometria' && <Biometria />}
      </Camada>

      <Camada
        aberta={camada === 'chamada'}
        titulo="Chamada"
        descricao="Quem passou pelas câmeras e ainda não tem nome. Nomear ensina ao Zelo todos os rostos e roupas daquela passagem; nada substitui o que já está guardado."
        aoFechar={fechar}
        origem={origemDaCamada}
        largura="tela"
      >
        {camada === 'chamada' && <Chamada aoAbrirFoto={setFoto} />}
      </Camada>

      <Camada
        aberta={camada === 'veiculos'}
        titulo="Veículos"
        descricao="Carros e motos que passaram, pela placa. Dê o nome, renomeie ou esqueça; o Zelo só reconhece um veículo pela placa — nunca pela cor ou pelo modelo."
        aoFechar={fechar}
        origem={origemDaCamada}
        largura="tela"
      >
        {camada === 'veiculos' && <Veiculos />}
      </Camada>

      <Camada
        aberta={camada === 'maquina'}
        titulo="Máquina e perfil"
        descricao="Quanto do Zelo esta máquina roda: avalie, emule a máquina de um cliente e aplique um perfil — o Zelo reinicia câmera, voz e API com ele."
        aoFechar={fechar}
        origem={origemDaCamada}
        largura="media"
      >
        {camada === 'maquina' && <Maquina />}
      </Camada>

      {painel.somBloqueado && (
        // O iPhone só deixa o som sair depois de um toque. Qualquer toque
        // libera (use-painel.ts); este é o que diz por quê.
        <button
          type="button"
          className="rotulo-hud fixed bottom-4 left-1/2 z-50 -translate-x-1/2 cursor-pointer border border-accent bg-background/95 px-4 py-3 text-accent"
        >
          o Zelo falou e o som está bloqueado · toque para ouvir
        </button>
      )}

      {/* A foto de uma passagem: é onde o push abre quando é tocado. */}
      <Camada
        aberta={foto !== undefined}
        titulo={
          oQueE === 'carro'
            ? 'Carro na câmera'
            : oQueE === 'moto'
              ? 'Moto na câmera'
              : oQueE === 'veiculo'
                ? 'Veículo na câmera'
                : oQueE === 'pessoa'
                  ? 'Pessoa na câmera'
                  : 'Na câmera'
        }
        aoFechar={fecharFoto}
        largura="tela"
      >
        {foto !== undefined && (
          <FotoDaPassagem
            key={foto}
            id={foto}
            aoSaberOQueE={setOQueE}
            aoAbrirVeiculos={() => {
              fecharFoto()
              abrir('veiculos')
            }}
          />
        )}
      </Camada>

      <Camada
        aberta={camada === 'memoria'}
        titulo="Memória"
        aoFechar={fechar}
        origem={origemDaCamada}
      >
        <Memoria
          fatos={painel.fatos}
          aoBuscar={painel.buscarNaMemoria}
          aoEsquecer={painel.esquecerFato}
        />
      </Camada>
    </div>
  )
}

function Cabecalho({
  painel,
  comMoldura,
  aoAlternarMoldura,
}: {
  painel: ReturnType<typeof usePainel>
  comMoldura: boolean
  aoAlternarMoldura: () => void
}): React.JSX.Element {
  return (
    <header className="backdrop-blur-md relative z-20 flex items-center gap-5 border-b border-border bg-background/50 px-5 py-3">
      <span className="flex items-baseline gap-2">
        <span className="brilho-acento font-semibold text-lg tracking-[0.24em] text-accent">
          ZELO_SECURITY_IA
        </span>
        <span className="rotulo-hud">zelo</span>
      </span>

      <div className="ml-auto flex items-center gap-4">
        {/* A internet da máquina do Zelo caiu (2026-10-06). No cabeçalho
            porque vale em qualquer camada: é o que explica o push que não
            chega e a Yoosee que não abre. */}
        {painel.internet === false && (
          <span
            role="status"
            aria-live="polite"
            title="A máquina do Zelo está sem internet. Ficam fora: push, WhatsApp, Alexa, consulta de placa e as câmeras Yoosee (que entram pela nuvem). As câmeras por RTSP, na rede local, continuam."
            className="rotulo-hud flex items-center gap-2 border border-state-warn px-2.5 py-1.5 text-state-warn"
          >
            <span className="animate-pulse h-1.5 w-1.5 rounded-full bg-state-warn" />
            sem conexão com a internet
          </span>
        )}

        {/* Deixar só o Core. A moldura é informação útil, mas há momentos em
            que se quer olhar o objeto e mais nada. */}
        <button
          type="button"
          onClick={aoAlternarMoldura}
          aria-pressed={comMoldura}
          title={
            comMoldura
              ? 'Esconder os instrumentos e deixar só o Core'
              : 'Mostrar os instrumentos'
          }
          className={cn(
            'rotulo-hud xl:block hidden cursor-pointer border px-2.5 py-1.5 transition-colors duration-150',
            comMoldura
              ? 'border-accent-dim text-accent hover:border-accent'
              : 'border-border text-muted-foreground hover:border-border-strong',
          )}
        >
          instrumentos
        </button>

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

/**
 * Uma coluna da moldura de instrumentos.
 *
 * Recolhe durante a conversa em vez de sumir: `visibility` e `opacity`
 * preservam o espaço, então o Core não pula de posição quando ela sai. Um
 * elemento central que salta a cada wake word seria pior que a moldura ficar.
 */
function Moldura({
  lado,
  recolhida,
  painel,
}: {
  lado: 'esquerda' | 'direita'
  recolhida: boolean
  painel: ReturnType<typeof usePainel>
}): React.JSX.Element {
  const diagnostico = painel.diagnostico
  const latencias = diagnostico?.medianasMs ?? []

  return (
    <Teleporte visivel={!recolhida} className="xl:block hidden">
      <div className="flex flex-col gap-3">
        {lado === 'esquerda' ? (
          <>
            <Instrumento rotulo="voz">
              <FormaDeOnda
                amostras={painel.ondas}
                ativo={painel.escuta !== 'parado'}
              />
            </Instrumento>

            <Instrumento rotulo="confiança">
              <Barra rotulo="transcrição" fracao={painel.confianca} />
            </Instrumento>

            <Instrumento rotulo="latência">
              {latencias.length === 0 ? (
                <p className="rotulo-hud">sem medições</p>
              ) : (
                latencias
                  .slice(0, 4)
                  .map((etapa) => (
                    <LinhaDeEstado
                      key={etapa.nome}
                      nome={etapa.nome}
                      valor={`${String(etapa.duracaoMs)}ms`}
                      estado={
                        etapa.alvoMs !== undefined &&
                        etapa.duracaoMs > etapa.alvoMs
                          ? 'aviso'
                          : 'ok'
                      }
                    />
                  ))
              )}
            </Instrumento>

            <Instrumento rotulo="máquina">
              <div className="grid grid-cols-4 gap-1">
                <Mostrador rotulo="cpu" valor={painel.maquina.cpu} />
                <Mostrador rotulo="ram" valor={painel.maquina.ram} />
                <Mostrador rotulo="gpu" valor={painel.maquina.gpu} />
                <Mostrador rotulo="vram" valor={painel.maquina.vram} />
              </div>
            </Instrumento>
          </>
        ) : (
          <>
            <Instrumento rotulo="módulos">
              <LinhaDeEstado
                nome="wake word"
                valor="hey_jarvis"
                estado={painel.conectado ? 'ok' : 'ausente'}
              />
              <LinhaDeEstado
                nome="voz"
                valor={diagnostico?.voz.ativa ?? '—'}
                estado={diagnostico?.voz.ativa === undefined ? 'ausente' : 'ok'}
              />
              <LinhaDeEstado
                nome="modelo"
                valor={diagnostico?.modeloLocal ?? '—'}
                estado={diagnostico === undefined ? 'ausente' : 'ok'}
              />
              <LinhaDeEstado
                nome="nuvem"
                valor={
                  diagnostico === undefined
                    ? '—'
                    : diagnostico.nuvemHabilitada
                      ? 'ligada'
                      : 'desligada'
                }
                estado={diagnostico?.nuvemHabilitada === true ? 'aviso' : 'ok'}
              />
            </Instrumento>

            <Instrumento rotulo="interações">
              <p className="text-xl text-accent" data-numerico>
                {diagnostico?.interacoes ?? 0}
              </p>
              <Barra
                rotulo="com fato pessoal"
                fracao={diagnostico?.taxaComFatoPessoal}
              />
            </Instrumento>

            <Instrumento rotulo="orçamento">
              <Barra
                rotulo="total"
                fracao={undefined}
                texto={`${String(diagnostico?.orcamentoTotalMs ?? 0)}ms`}
              />
              <p className="rotulo-hud mt-1">alvo de D6</p>
            </Instrumento>

            <Instrumento rotulo="conexão">
              <LinhaDeEstado
                nome="orquestrador"
                valor={painel.conectado ? 'ao vivo' : 'offline'}
                estado={painel.conectado ? 'ok' : 'ausente'}
              />
              <LinhaDeEstado
                nome="autorização"
                valor={diagnostico?.apresentadorDeAutorizacao ?? '—'}
                estado={diagnostico === undefined ? 'ausente' : 'ok'}
              />
            </Instrumento>
          </>
        )}
      </div>
    </Teleporte>
  )
}
