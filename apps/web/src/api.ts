import {
  DiagnosticoSchema,
  EventoDoPainelSchema,
  InteracaoSchema,
  type Diagnostico,
  type EventoDoPainel,
  type Interacao,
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

async function buscar<T>(caminho: string, esquema: z.ZodType<T>): Promise<T> {
  const resposta = await fetch(`${API}${caminho}`)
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
  const endereco = `${API.replace(/^http/, 'ws')}/eventos`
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
