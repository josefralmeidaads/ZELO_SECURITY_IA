import {
  EventoDoPainelSchema,
  type ComandoDoPainel,
  type EventoDoPainel,
} from '@iron/contracts'

/**
 * D5: a API vive em 127.0.0.1 e o painel é operado só nesta máquina. O
 * endereço é configurável para o caso de mudar a porta, não para apontar para
 * outra máquina.
 *
 * O host acompanha o da barra de endereço em vez de ser fixo: abrir o painel
 * em `localhost:5173` e falar com `127.0.0.1:3333` cruza origens que o
 * navegador considera diferentes.
 */
export const API =
  (import.meta.env['VITE_API_URL'] as string | undefined) ??
  `http://${window.location.hostname}:3333`

/**
 * O token, quando a API está exposta na rede (D5).
 *
 * Vazio no uso normal: com a API em `127.0.0.1` nada é exigido. Ele só entra
 * em cena para acessar o painel de outro aparelho — o celular, por exemplo.
 *
 * Fica no bundle, e isso não é descuido: quem abre o painel já é quem pode
 * usá-lo. O token protege a API de **quem não abriu o painel** — a TV, a
 * câmera, o convidado no Wi-Fi.
 */
const TOKEN = (import.meta.env['VITE_API_TOKEN'] as string | undefined) ?? ''

/**
 * O endereço do socket, com o token na URL.
 *
 * O navegador não deixa definir cabeçalho ao abrir um socket — a URL é o único
 * canal que sobra. A API redige o parâmetro antes de a linha chegar ao log.
 */
function endereco(): string {
  const base = `${API.replace(/^http/, 'ws')}/eventos`
  return TOKEN === '' ? base : `${base}?token=${encodeURIComponent(TOKEN)}`
}

export interface Ligacao {
  /** Manda um comando. Descartado se a conexão não estiver aberta. */
  enviar: (comando: ComandoDoPainel) => void
  encerrar: () => void
}

/**
 * A única conversa do painel com o orquestrador.
 *
 * **Um socket, nenhum fetch.** Pedido do Jose, e não é preferência de estilo:
 * os dois defeitos que quebraram o acesso pelo celular eram exclusivos do
 * fetch — um 401 sem `access-control-allow-origin`, e um preflight que não
 * autorizava `Authorization` — e o socket seguia funcionando ao lado,
 * escondendo a causa nas duas vezes. WebSocket não faz preflight e não passa
 * por CORS: menos superfície de configuração é menos lugar para errar.
 *
 * A API empurra a primeira tela inteira quando o socket abre; os comandos
 * voltam pelo mesmo canal.
 *
 * Reconecta sozinho: a API reinicia a cada `tsx watch`, e um painel que morre
 * junto obriga a recarregar a página o tempo todo durante o desenvolvimento.
 */
export function ligar(
  aoReceber: (evento: EventoDoPainel) => void,
  aoMudarConexao: (conectado: boolean) => void,
): Ligacao {
  let socket: WebSocket | undefined
  let tentarDeNovo: ReturnType<typeof setTimeout> | undefined
  let encerrado = false

  function conectar(): void {
    socket = new WebSocket(endereco())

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

  return {
    enviar: (comando) => {
      // Descarta em vez de enfileirar: comando de painel é sempre resposta a
      // um clique, e clicar com a conexão caída deve falhar agora — não daqui
      // a dez segundos, quando o usuário já esqueceu o que pediu.
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(comando))
      }
    },
    encerrar: () => {
      encerrado = true
      if (tentarDeNovo !== undefined) clearTimeout(tentarDeNovo)
      socket?.close()
    },
  }
}
