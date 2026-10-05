import {
  EventoDeNotificacaoSchema,
  type AlertaDeAviso,
  type EventoDeNotificacao,
  type PedidoDeNotificacao,
} from '@zelo/contracts'
import { QRCodeSVG } from 'qrcode.react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { enderecoDoSocket } from './api.js'
import { Botao } from './Botao.js'
import { EscolhaDaVigilancia } from './EscolhaDaVigilancia.js'
import { RegrasDeAviso } from './RegrasDeAviso.js'

// Quem já importava o botão daqui continua achando.
export { Botao } from './Botao.js'

type Estado = Extract<EventoDeNotificacao, { tipo: 'estado' }>

/**
 * Onde o celular é vinculado aos avisos da câmera.
 *
 * Dois canais, e a razão de serem dois: o **push** é imediato e não depende de
 * serviço de terceiro; o **WhatsApp** leva a foto, que a notificação do iPhone
 * não mostra. Os dois saem juntos a cada passagem — chegada e saída.
 *
 * O WhatsApp é o mesmo canal alternativo da seção de Mídia do imw-guiricema:
 * `whatsapp-web.js`, pareado por QR code, com o QR chegando pelo socket.
 */
export function Notificacoes(): React.JSX.Element {
  const socket = useRef<WebSocket | undefined>(undefined)
  const [estado, setEstado] = useState<Estado | undefined>()
  const [resultado, setResultado] = useState<
    { mensagem: string; ok: boolean } | undefined
  >()
  // Os alertas do rascunho das regras de aviso, conferido sem salvar.
  const [alertasDoRascunho, setAlertasDoRascunho] = useState<
    AlertaDeAviso[] | undefined
  >()

  useEffect(() => {
    const aberto = new WebSocket(enderecoDoSocket('/notificacoes'))
    socket.current = aberto
    aberto.onmessage = (mensagem: MessageEvent<string>) => {
      const evento = EventoDeNotificacaoSchema.safeParse(
        JSON.parse(mensagem.data),
      )
      if (!evento.success) return
      if (evento.data.tipo === 'estado') setEstado(evento.data)
      else if (evento.data.tipo === 'resultado') setResultado(evento.data)
      else if (evento.data.tipo === 'avisos.alertas') {
        setAlertasDoRascunho(evento.data.alertas)
      }
    }
    return () => {
      socket.current = undefined
      aberto.close()
    }
  }, [])

  const pedir = useCallback((pedido: PedidoDeNotificacao) => {
    if (socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify(pedido))
    }
  }, [])

  if (estado === undefined) {
    return <p className="text-xs text-muted-foreground">conectando…</p>
  }

  return (
    <div className="flex flex-col gap-6">
      <Push estado={estado} pedir={pedir} />
      <WhatsApp estado={estado} pedir={pedir} />
      <Alexa estado={estado} pedir={pedir} />
      <CanaisDoAviso
        titulo="campainha da porta toca em"
        descricao="Quando alguém encosta na zona da porta (âmbar). A zona se desenha na camada da câmera (7)."
        canais={estado.campainha}
        aoMudar={(canais) => {
          pedir({ tipo: 'campainha.canais', canais })
        }}
      />
      <CanaisDoAviso
        titulo="sirene de invasão toca em"
        descricao="Quando alguém encosta na zona de invasão (vermelha): sirene em vez da campainha, e a mesma foto e o mesmo “você conhece?”."
        canais={estado.invasao}
        aoMudar={(canais) => {
          pedir({ tipo: 'invasao.canais', canais })
        }}
      />

      <section className="flex flex-col gap-2 border-t border-border pt-4">
        <h3 className="rotulo-hud text-accent">pessoas conhecidas</h3>
        <p className="text-xs text-muted-foreground">
          Quem você nomeou — respondendo no WhatsApp ou na tela da foto. Ao
          passar de novo, o Zelo diz o nome. A assinatura do rosto fica só nesta
          máquina; esquecer apaga de verdade. Cada foto guardada, e o cadastro
          de propósito, ficam na Biometria (0).
        </p>
        {estado.conhecidos.length === 0 ? (
          <p className="text-xs text-muted-foreground">ninguém ainda.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {estado.conhecidos.map((pessoa) => (
              <li
                key={pessoa.nome}
                className="flex items-center justify-between gap-3 border border-border px-3 py-2 text-xs"
              >
                <span>{pessoa.nome}</span>
                <span className="text-muted-foreground">
                  {pessoa.fotos} {pessoa.fotos === 1 ? 'foto' : 'fotos'} do
                  rosto
                </span>
                <button
                  type="button"
                  className="cursor-pointer text-muted-foreground hover:text-state-error"
                  onClick={() => {
                    pedir({ tipo: 'rosto.esquecer', nome: pessoa.nome })
                  }}
                >
                  esquecer
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Vigilancia estado={estado} pedir={pedir} />

      {estado.avisos !== undefined && (
        <RegrasDeAviso
          avisos={estado.avisos}
          alertasDoRascunho={alertasDoRascunho}
          pedir={pedir}
        />
      )}

      <section className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Botao
          aoClicar={() => {
            setResultado(undefined)
            pedir({ tipo: 'testar' })
          }}
        >
          enviar teste
        </Botao>
        <Botao
          aoClicar={() => {
            setResultado(undefined)
            pedir({ tipo: 'campainha.testar' })
          }}
        >
          testar campainha
        </Botao>
        <Botao
          aoClicar={() => {
            setResultado(undefined)
            pedir({ tipo: 'sirene.testar' })
          }}
        >
          testar sirene
        </Botao>
        {resultado !== undefined && (
          <span
            className={`text-xs ${resultado.ok ? 'text-state-ok' : 'text-state-warn'}`}
          >
            {resultado.mensagem}
          </span>
        )}
      </section>
    </div>
  )
}

// --- Vigilância -----------------------------------------------------------

/**
 * Quais câmeras ficam vigiando com o painel fechado — todas (o de sempre, e
 * a câmera nova entra sozinha) ou as escolhidas pelo nome (2026-10-03).
 *
 * Desmarcar a última câmera desliga a vigilância inteira: "ligada e vigiando
 * nenhuma" é um estado que só confundiria.
 */
function Vigilancia({
  estado,
  pedir,
}: {
  estado: Estado
  pedir: (pedido: PedidoDeNotificacao) => void
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-4">
      <EscolhaDaVigilancia
        vigilancia={{
          ligada: estado.vigilancia,
          vigiadas: estado.vigiadas ?? null,
          cameras: estado.camerasSalvas ?? [],
        }}
        pedir={(ligada, cameras) => {
          pedir({
            tipo: 'vigilancia',
            ligada,
            ...(cameras === undefined
              ? {}
              : { cameras: cameras === null ? null : [...cameras] }),
          })
        }}
      />
      <p className="text-xs text-muted-foreground">
        Mantém as câmeras escolhidas e o YOLO de cada uma rodando com o painel
        fechado, para o aviso chegar mesmo sem ninguém olhando. Desligada por
        padrão. Cada câmera custa ~600 MB de VRAM (a primeira, ~800 MB) e
        disputa a placa com o Ollama. Câmera fora da vigilância só avisa com o
        painel dela aberto — e não manda push de &ldquo;fora do ar&rdquo;. A
        mesma escolha está na camada de câmeras (7).
      </p>
    </section>
  )
}

// --- Push -----------------------------------------------------------------

function Push({
  estado,
  pedir,
}: {
  estado: Estado
  pedir: (pedido: PedidoDeNotificacao) => void
}): React.JSX.Element {
  const [aqui, setAqui] = useState<string | undefined>()
  const [erro, setErro] = useState<string | undefined>()
  const [ocupado, setOcupado] = useState(false)
  // Com dois Android, "Android" não diz qual é qual: o dono dá o nome.
  const [nome, setNome] = useState(nomeDoAparelho)

  const suportado =
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  const iphone = /iPhone|iPad/.test(navigator.userAgent)
  const instalado =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true

  useEffect(() => {
    if (!suportado) return
    void navigator.serviceWorker.ready
      .then((registro) => registro.pushManager.getSubscription())
      .then((assinatura) => {
        setAqui(assinatura?.endpoint)
      })
  }, [suportado])

  const vinculado =
    aqui !== undefined &&
    estado.push.aparelhos.some((aparelho) => aparelho.endpoint === aqui)

  async function ativar(): Promise<void> {
    setErro(undefined)
    setOcupado(true)
    try {
      // Pedido dentro do clique: o iOS só mostra a pergunta a partir de um gesto.
      const permissao = await Notification.requestPermission()
      if (permissao !== 'granted') {
        setErro(
          'permissão negada — libere as notificações do painel nos Ajustes',
        )
        return
      }
      const registro = await navigator.serviceWorker.ready
      const assinatura =
        (await registro.pushManager.getSubscription()) ??
        (await registro.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: chaveEmBytes(estado.push.chavePublica),
        }))
      const json = assinatura.toJSON()
      const p256dh = json.keys?.['p256dh']
      const auth = json.keys?.['auth']
      if (
        json.endpoint === undefined ||
        p256dh === undefined ||
        auth === undefined
      ) {
        setErro('o navegador devolveu uma assinatura incompleta')
        return
      }
      pedir({
        tipo: 'push.vincular',
        assinatura: { endpoint: json.endpoint, keys: { p256dh, auth } },
        origem: window.location.origin,
        nome: nome.trim() === '' ? nomeDoAparelho() : nome.trim(),
      })
      setAqui(json.endpoint)
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'não consegui ativar')
    } finally {
      setOcupado(false)
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <h3 className="rotulo-hud text-accent">push no celular</h3>
      <p className="text-xs text-muted-foreground">
        O aviso imediato: chegada e saída, com o tempo que a pessoa ficou. Tocar
        na notificação abre a foto. Vale para quantos celulares quiser — iPhone
        ou Android: abra o painel em cada um e ative.
      </p>

      {!suportado ? (
        <p className="text-xs text-state-warn">
          Este navegador não recebe push aqui. Abra o painel pelo endereço HTTPS
          do Tailscale no celular.
        </p>
      ) : iphone && !instalado ? (
        <p className="text-xs text-state-warn">
          No iPhone o push só funciona com o painel instalado: toque em
          Compartilhar → Adicionar à Tela de Início, abra o Zelo por lá e ative
          aqui.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          {vinculado ? (
            <>
              <span className="text-xs text-state-ok">
                este aparelho recebe os avisos
              </span>
              <Botao
                aoClicar={() => {
                  pedir({ tipo: 'push.desvincular', endpoint: aqui })
                }}
              >
                desativar aqui
              </Botao>
            </>
          ) : (
            <>
              <input
                value={nome}
                onChange={(evento) => {
                  setNome(evento.target.value)
                }}
                maxLength={60}
                aria-label="Nome deste aparelho"
                placeholder="ex.: Android da Maria"
                // 16px: abaixo disso o celular dá zoom ao focar.
                className="w-52 border border-border bg-surface-muted px-2 py-1.5 text-base outline-none focus-visible:border-accent"
              />
              <Botao
                aoClicar={() => {
                  void ativar()
                }}
                desligado={ocupado}
              >
                {ocupado ? 'ativando…' : 'ativar neste aparelho'}
              </Botao>
            </>
          )}
        </div>
      )}
      {erro !== undefined && <p className="text-xs text-state-error">{erro}</p>}

      {estado.push.aparelhos.length > 0 && (
        <ul className="flex flex-col gap-1">
          {estado.push.aparelhos.map((aparelho) => (
            <li
              key={aparelho.endpoint}
              className="flex items-center justify-between gap-3 border border-border px-3 py-2 text-xs"
            >
              <span className="flex min-w-0 items-center gap-2">
                <NomeDoAparelho
                  nome={aparelho.nome}
                  aoRenomear={(novo) => {
                    pedir({
                      tipo: 'push.renomear',
                      endpoint: aparelho.endpoint,
                      nome: novo,
                    })
                  }}
                />
                {aparelho.endpoint === aqui ? ' · este' : ''}
              </span>
              <span className="text-muted-foreground">
                desde {new Date(aparelho.em).toLocaleDateString('pt-BR')}
              </span>
              <button
                type="button"
                className="cursor-pointer text-muted-foreground hover:text-state-error"
                onClick={() => {
                  pedir({
                    tipo: 'push.desvincular',
                    endpoint: aparelho.endpoint,
                  })
                }}
              >
                remover
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** A chave VAPID vem em base64url; o `PushManager` quer os bytes. */
function chaveEmBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const preenchido = `${base64url}${'='.repeat((4 - (base64url.length % 4)) % 4)}`
  const bruto = atob(preenchido.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = new Uint8Array(new ArrayBuffer(bruto.length))
  for (let i = 0; i < bruto.length; i++) bytes[i] = bruto.charCodeAt(i)
  return bytes
}

/** O nome na lista de aparelhos — clicar deixa trocar. */
function NomeDoAparelho({
  nome,
  aoRenomear,
}: {
  nome: string
  aoRenomear: (nome: string) => void
}): React.JSX.Element {
  const [editando, setEditando] = useState<string | undefined>()
  if (editando === undefined) {
    return (
      <button
        type="button"
        title="Trocar o nome deste aparelho"
        className="cursor-pointer truncate text-left underline decoration-dotted"
        onClick={() => {
          setEditando(nome)
        }}
      >
        {nome}
      </button>
    )
  }
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(evento) => {
        evento.preventDefault()
        if (editando.trim() !== '' && editando.trim() !== nome) {
          aoRenomear(editando.trim())
        }
        setEditando(undefined)
      }}
    >
      <input
        value={editando}
        onChange={(evento) => {
          setEditando(evento.target.value)
        }}
        maxLength={60}
        aria-label="Novo nome do aparelho"
        className="w-40 border border-border bg-surface-muted px-1.5 py-0.5 text-base outline-none focus-visible:border-accent"
      />
      <button type="submit" className="cursor-pointer text-accent">
        ok
      </button>
    </form>
  )
}

function nomeDoAparelho(): string {
  const agente = navigator.userAgent
  if (/iPhone/.test(agente)) return 'iPhone'
  if (/iPad/.test(agente)) return 'iPad'
  if (/Android/.test(agente)) return 'Android'
  if (/Windows/.test(agente)) return 'Windows'
  return 'navegador'
}

// --- WhatsApp -------------------------------------------------------------

const ROTULO_DO_WHATSAPP: Record<Estado['whatsapp']['estado'], string> = {
  desconectado: 'desconectado',
  iniciando: 'abrindo o WhatsApp Web…',
  aguardando_qr: 'escaneie o QR code',
  conectado: 'conectado',
  falhou: 'falhou',
}

function WhatsApp({
  estado,
  pedir,
}: {
  estado: Estado
  pedir: (pedido: PedidoDeNotificacao) => void
}): React.JSX.Element {
  const whatsapp = estado.whatsapp
  const [novo, setNovo] = useState('')
  const e164 = paraE164(novo)
  const repetido = e164 !== undefined && whatsapp.numeros.includes(e164)
  const cheio = whatsapp.numeros.length >= MAXIMO_DE_NUMEROS

  const cor =
    whatsapp.estado === 'conectado'
      ? 'text-state-ok'
      : whatsapp.estado === 'falhou'
        ? 'text-state-error'
        : 'text-state-warn'

  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4">
      <h3 className="rotulo-hud text-accent">whatsapp</h3>
      <p className="text-xs text-muted-foreground">
        A foto da chegada e o tempo de permanência, pelo canal alternativo do
        imw-guiricema (whatsapp-web.js). Lib não oficial: o número que escanear
        pode ser banido por automação — o push continua de pé se isso acontecer.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <span className={`rotulo-hud ${cor}`}>
          {ROTULO_DO_WHATSAPP[whatsapp.estado]}
        </span>
        {whatsapp.estado === 'conectado' ? (
          <Botao
            aoClicar={() => {
              pedir({ tipo: 'whatsapp.desconectar' })
            }}
          >
            desconectar
          </Botao>
        ) : (
          <Botao
            aoClicar={() => {
              pedir({ tipo: 'whatsapp.conectar' })
            }}
            desligado={whatsapp.estado === 'iniciando'}
          >
            {whatsapp.estado === 'aguardando_qr'
              ? 'gerar outro QR'
              : 'conectar com QR code'}
          </Botao>
        )}
      </div>

      {whatsapp.erro !== null && (
        <p className="text-xs text-state-error">{whatsapp.erro}</p>
      )}

      {whatsapp.estado === 'aguardando_qr' && whatsapp.qr !== null && (
        <div className="flex flex-col items-start gap-2">
          {/* Fundo branco de verdade: o leitor do WhatsApp não lê QR invertido. */}
          <div className="bg-white p-3">
            <QRCodeSVG value={whatsapp.qr} size={220} />
          </div>
          <p className="text-xs text-muted-foreground">
            No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="rotulo-hud">
          números que recebem ({String(whatsapp.numeros.length)} de{' '}
          {String(MAXIMO_DE_NUMEROS)})
        </span>
        <p className="text-xs text-muted-foreground">
          Todos recebem a foto e o "você conhece?". Quem responder primeiro
          segue a conversa do nome, e a confirmação chega a todos. iPhone ou
          Android, tanto faz: é o número do WhatsApp.
        </p>
        {whatsapp.numeros.length === 0 && (
          <p className="text-xs text-state-warn">
            Nenhum número: o WhatsApp não manda aviso para ninguém.
          </p>
        )}
        <ul className="flex flex-col gap-1">
          {whatsapp.numeros.map((numero) => (
            <li
              key={numero}
              className="flex w-fit items-center gap-4 border border-border px-3 py-1.5 text-sm"
            >
              <span data-numerico>{mascarar(numero)}</span>
              <button
                type="button"
                className="cursor-pointer text-xs text-muted-foreground hover:text-state-error"
                onClick={() => {
                  pedir({
                    tipo: 'whatsapp.numeros',
                    numeros: whatsapp.numeros.filter(
                      (outro) => outro !== numero,
                    ),
                  })
                }}
              >
                remover
              </button>
            </li>
          ))}
        </ul>
        {!cheio && (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(evento) => {
              evento.preventDefault()
              if (e164 === undefined || repetido) return
              pedir({
                tipo: 'whatsapp.numeros',
                numeros: [...whatsapp.numeros, e164],
              })
              setNovo('')
            }}
          >
            <input
              type="tel"
              inputMode="numeric"
              value={novo}
              onChange={(evento) => {
                setNovo(mascarar(evento.target.value))
              }}
              placeholder="(32) 9 9999-9999"
              aria-label="Novo número de WhatsApp"
              className="w-48 border border-border bg-surface-muted px-2 py-1.5 text-base outline-none focus-visible:border-accent"
            />
            <button
              type="submit"
              disabled={e164 === undefined || repetido}
              className="rotulo-hud cursor-pointer border border-accent-dim px-3 py-1.5 text-accent hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
            >
              adicionar
            </button>
            {repetido && (
              <span className="text-xs text-state-warn">já está na lista</span>
            )}
          </form>
        )}
      </div>
    </section>
  )
}

/**
 * A máscara é só apresentação; o valor de verdade é E.164 — a regra do
 * imw-guiricema (`phoneInputToE164`/`e164ToPhoneInput`).
 */
/** O mesmo teto da API (`aviso-por-whatsapp.ts`). */
const MAXIMO_DE_NUMEROS = 5

function mascarar(entrada: string): string {
  const digitos = entrada
    .replace(/\D/g, '')
    .replace(/^55(?=\d{11})/, '')
    .slice(0, 11)
  if (digitos.length <= 2) return digitos.length === 0 ? '' : `(${digitos}`
  if (digitos.length <= 3) return `(${digitos.slice(0, 2)}) ${digitos.slice(2)}`
  if (digitos.length <= 7) {
    return `(${digitos.slice(0, 2)}) ${digitos.slice(2, 3)} ${digitos.slice(3)}`
  }
  return `(${digitos.slice(0, 2)}) ${digitos.slice(2, 3)} ${digitos.slice(3, 7)}-${digitos.slice(7)}`
}

function paraE164(mascarado: string): string | undefined {
  const digitos = mascarado.replace(/\D/g, '')
  return /^\d{2}9\d{8}$/.test(digitos) ? `+55${digitos}` : undefined
}

// --- Campainha ------------------------------------------------------------

const CANAIS: readonly {
  chave: keyof Estado['campainha']
  rotulo: string
}[] = [
  { chave: 'zelo', rotulo: 'Zelo — caixas do PC e navegadores abertos' },
  { chave: 'alexa', rotulo: 'Alexa — som de campainha e a frase nos Echos' },
  { chave: 'push', rotulo: 'Push no celular' },
  { chave: 'whatsapp', rotulo: 'WhatsApp, com a foto e o "você conhece?"' },
]

/**
 * Onde um aviso toca — a campainha da porta, ou a sirene de invasão. Cada
 * canal liga e desliga sozinho; o Google (Nest) entra aqui quando houver o
 * adaptador.
 */
function CanaisDoAviso({
  titulo,
  descricao,
  canais,
  aoMudar,
}: {
  titulo: string
  descricao: string
  canais: Estado['campainha']
  aoMudar: (canais: Estado['campainha']) => void
}): React.JSX.Element {
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-4">
      <h3 className="rotulo-hud text-accent">{titulo}</h3>
      <p className="text-xs text-muted-foreground">{descricao}</p>
      {CANAIS.map(({ chave, rotulo }) => (
        <label key={chave} className="flex cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={canais[chave]}
            onChange={(evento) => {
              aoMudar({ ...canais, [chave]: evento.target.checked })
            }}
            className="h-4 w-4 accent-(--color-accent)"
          />
          <span className="text-xs">{rotulo}</span>
        </label>
      ))}
      <p className="text-xs text-muted-foreground">
        Google Assistant (Nest): em breve.
      </p>
    </section>
  )
}

// --- Alexa ----------------------------------------------------------------

const ROTULO_DA_ALEXA: Record<Estado['alexa']['estado'], string> = {
  desligada: 'desconectada',
  iniciando: 'conectando à Amazon…',
  aguardando_login: 'entre na conta da Amazon',
  conectada: 'conectada',
  falhou: 'falhou',
}

/**
 * A campainha nos Echos: quando alguém chega à porta, a Alexa toca o som de
 * campainha e diz quem é. O login é uma vez, num proxy da Amazon que roda
 * nesta máquina — por isso o link só abre no próprio PC.
 */
function Alexa({
  estado,
  pedir,
}: {
  estado: Estado
  pedir: (pedido: PedidoDeNotificacao) => void
}): React.JSX.Element {
  const alexa = estado.alexa
  const cor =
    alexa.estado === 'conectada'
      ? 'text-state-ok'
      : alexa.estado === 'falhou'
        ? 'text-state-error'
        : 'text-state-warn'

  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4">
      <h3 className="rotulo-hud text-accent">alexa</h3>
      <p className="text-xs text-muted-foreground">
        A campainha nos Echos quando alguém chega à porta da varanda: o som de
        campainha e a frase, na voz da Alexa. Lib não oficial (alexa-remote2, a
        do ioBroker); a frase com o nome passa pela Amazon.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <span className={`rotulo-hud ${cor}`}>
          {ROTULO_DA_ALEXA[alexa.estado]}
        </span>
        {alexa.estado === 'conectada' ? (
          <Botao
            aoClicar={() => {
              pedir({ tipo: 'alexa.desconectar' })
            }}
          >
            desconectar
          </Botao>
        ) : (
          <Botao
            aoClicar={() => {
              pedir({ tipo: 'alexa.conectar' })
            }}
            desligado={
              alexa.estado === 'iniciando' ||
              alexa.estado === 'aguardando_login'
            }
          >
            conectar
          </Botao>
        )}
      </div>

      {alexa.erro !== null && (
        <p className="text-xs text-state-error">{alexa.erro}</p>
      )}

      {alexa.estado === 'aguardando_login' && alexa.loginUrl !== null && (
        <p className="text-xs text-muted-foreground">
          Neste PC, abra{' '}
          <a
            href={alexa.loginUrl}
            target="_blank"
            rel="noreferrer"
            className="text-accent underline"
          >
            {alexa.loginUrl}
          </a>{' '}
          e entre com a conta da Alexa. Feito o login, o estado aqui vira
          "conectada".
        </p>
      )}

      {alexa.estado === 'conectada' && (
        <p className="text-xs text-muted-foreground">
          {alexa.dispositivos.length === 0
            ? 'Nenhum Echo encontrado na conta.'
            : `Toca em: ${alexa.dispositivos.join(', ')}.`}
        </p>
      )}
    </section>
  )
}
