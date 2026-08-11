import {
  AudioDoPipelineSchema,
  DiagnosticoSchema,
  EscolhaDeAudioSchema,
  EventoDoPainelSchema,
  FatoPessoalSchema,
  InteracaoSchema,
  RotinaSchema,
  type AudioDoPipeline,
  type Diagnostico,
  type EscolhaDeAudio,
  type EventoDoPainel,
  type FatoPessoal,
  type Interacao,
  type NovaRotina,
  type Rotina,
} from '@iron/contracts'
import { z } from 'zod'

/**
 * D5: a API vive em 127.0.0.1 e o painel é operado só nesta máquina. O
 * endereço é configurável para o caso de mudar a porta, não para apontar para
 * outra máquina.
 *
 * O host acompanha o da barra de endereço em vez de ser fixo: abrir o painel
 * em `localhost:5173` e chamar `127.0.0.1:3333` cruza origens que o navegador
 * considera diferentes, e o sintoma é um `Failed to fetch` que não menciona
 * CORS em lugar nenhum.
 */
export const API =
  (import.meta.env['VITE_API_URL'] as string | undefined) ??
  `http://${window.location.hostname}:3333`

/**
 * O token, quando a API está exposta na rede (D5).
 *
 * Vazio no uso normal: com a API em `127.0.0.1` nada é exigido, e a variável
 * nem precisa existir. Ela só entra em cena para acessar o painel de outro
 * aparelho — o celular, por exemplo.
 *
 * Fica no bundle, e isso não é descuido: quem abre o painel já é quem pode
 * usá-lo, e não há segundo nível de permissão aqui. O token protege a API de
 * **quem não abriu o painel** — a TV, a câmera, o convidado no Wi-Fi.
 */
const TOKEN = (import.meta.env['VITE_API_TOKEN'] as string | undefined) ?? ''

/** Cabeçalhos de uma chamada, com o token quando ele existe. */
function cabecalhos(
  extras: Record<string, string> = {},
): Record<string, string> {
  return TOKEN === '' ? extras : { ...extras, authorization: `Bearer ${TOKEN}` }
}

/**
 * O endereço do WebSocket, com o token na URL.
 *
 * O navegador não deixa definir cabeçalho ao abrir um socket — a URL é o único
 * canal que sobra. A API redige o parâmetro antes de a linha chegar ao log.
 */
function enderecoDoSocket(caminho: string): string {
  const base = `${API.replace(/^http/, 'ws')}${caminho}`
  return TOKEN === '' ? base : `${base}?token=${encodeURIComponent(TOKEN)}`
}

async function buscar<T>(caminho: string, esquema: z.ZodType<T>): Promise<T> {
  const resposta = await fetch(`${API}${caminho}`, { headers: cabecalhos() })
  if (!resposta.ok) {
    throw new Error(`${caminho} respondeu ${String(resposta.status)}`)
  }
  // Valida na borda: o painel não deveria confiar em JSON só porque veio da
  // própria API — contrato quebrado tem que aparecer aqui, não três telas
  // adiante como `undefined`.
  return esquema.parse(await resposta.json())
}

export function buscarInteracoes(): Promise<Interacao[]> {
  return buscar('/interacoes', z.array(InteracaoSchema))
}

export function buscarDiagnostico(): Promise<Diagnostico> {
  return buscar('/diagnostico', DiagnosticoSchema)
}

export function buscarMemoria(busca = ''): Promise<FatoPessoal[]> {
  const consulta = busca === '' ? '' : `?busca=${encodeURIComponent(busca)}`
  return buscar(`/memoria${consulta}`, z.array(FatoPessoalSchema))
}

export async function esquecerFato(
  id: string,
): Promise<{ payloadsApagados: number }> {
  const resposta = await fetch(`${API}/memoria/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: cabecalhos(),
  })
  if (!resposta.ok)
    throw new Error(`falha ao esquecer (${String(resposta.status)})`)
  return (await resposta.json()) as { payloadsApagados: number }
}

/**
 * Responde ao diálogo de autorização.
 *
 * Falha em silêncio de propósito: se a requisição não chegar, o pedido expira
 * do lado da API — e expirar **nega**. O pior caso de uma rede ruim aqui é
 * dado pessoal não sair, que é o lado certo para errar.
 */
export async function responderAutorizacao(
  interacaoId: string,
  concedida: boolean,
): Promise<void> {
  try {
    await fetch(`${API}/autorizacao`, {
      method: 'POST',
      headers: cabecalhos({ 'content-type': 'application/json' }),
      body: JSON.stringify({ interacaoId, concedida }),
    })
  } catch {
    // Ver docstring.
  }
}

/**
 * Assina o fluxo de eventos do orquestrador.
 *
 * Reconecta sozinho: a API reinicia a cada `tsx watch`, e um painel que morre
 * junto obriga a recarregar a página o tempo todo durante o desenvolvimento.
 */
export function assinarEventos(
  aoReceber: (evento: EventoDoPainel) => void,
  aoMudarConexao: (conectado: boolean) => void,
): () => void {
  const endereco = enderecoDoSocket('/eventos')
  let socket: WebSocket | undefined
  let tentarDeNovo: ReturnType<typeof setTimeout> | undefined
  let encerrado = false

  function conectar(): void {
    socket = new WebSocket(endereco)

    socket.onopen = () => {
      aoMudarConexao(true)
    }
    socket.onmessage = (mensagem: MessageEvent<string>) => {
      const evento = EventoDoPainelSchema.safeParse(JSON.parse(mensagem.data))
      if (evento.success) aoReceber(evento.data)
    }
    socket.onclose = () => {
      aoMudarConexao(false)
      if (!encerrado) tentarDeNovo = setTimeout(conectar, 1_000)
    }
    socket.onerror = () => {
      socket?.close()
    }
  }

  conectar()

  return () => {
    encerrado = true
    if (tentarDeNovo !== undefined) clearTimeout(tentarDeNovo)
    socket?.close()
  }
}

export function buscarAudio(): Promise<{
  audio: AudioDoPipeline
  escolha: EscolhaDeAudio
}> {
  return buscar(
    '/audio',
    z.object({ audio: AudioDoPipelineSchema, escolha: EscolhaDeAudioSchema }),
  )
}

/**
 * Grava a escolha de dispositivo. O pipeline a percebe na próxima volta da
 * vigia — até dois segundos — e reabre os streams sozinho.
 */
export async function escolherAudio(escolha: EscolhaDeAudio): Promise<void> {
  const resposta = await fetch(`${API}/audio`, {
    method: 'POST',
    headers: cabecalhos({ 'content-type': 'application/json' }),
    body: JSON.stringify(escolha),
  })
  if (!resposta.ok) {
    throw new Error(`falha ao escolher o áudio (${String(resposta.status)})`)
  }
}

export function buscarRotinas(): Promise<Rotina[]> {
  return buscar('/rotinas', z.array(RotinaSchema))
}

export async function criarRotina(nova: NovaRotina): Promise<void> {
  const resposta = await fetch(`${API}/rotinas`, {
    method: 'POST',
    headers: cabecalhos({ 'content-type': 'application/json' }),
    body: JSON.stringify(nova),
  })
  if (!resposta.ok) {
    throw new Error(`falha ao criar rotina (${String(resposta.status)})`)
  }
}

export async function esquecerRotina(id: string): Promise<void> {
  const resposta = await fetch(`${API}/rotinas/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: cabecalhos(),
  })
  // Sem esta checagem a falha some: a tela recarregava a lista, a frase
  // continuava lá, e não havia nada dizendo por quê.
  if (!resposta.ok) {
    throw new Error(`falha ao apagar a frase (${String(resposta.status)})`)
  }
}
