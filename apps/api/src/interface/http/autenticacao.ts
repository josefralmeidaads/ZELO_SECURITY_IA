import { timingSafeEqual } from 'node:crypto'

import type { FastifyInstance, FastifyRequest } from 'fastify'

import type { Ambiente } from '../../infrastructure/config/ambiente.js'

/**
 * Endereços que chegam da própria máquina.
 *
 * Confiar neles é seguro num serviço TCP: responder a um handshake exige
 * receber os pacotes de volta, e quem forja o endereço de origem não recebe.
 * Não é o mesmo que confiar num cabeçalho `X-Forwarded-For`, que é texto que o
 * cliente escreve.
 */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

/**
 * Rotas que respondem sem token mesmo com a API exposta.
 *
 * Só `/saude`, e por necessidade operacional: o `infra/dev.mjs` espera ela
 * responder para saber que a API subiu, e o pipeline de voz não teria como
 * descobrir que o orquestrador está de pé. Ela devolve versão e fase — nada de
 * memória pessoal, nada de dispositivo.
 */
const ABERTAS = new Set(['/saude'])

/**
 * Compara sem vazar o tamanho da diferença pelo tempo de resposta.
 *
 * `a === b` em JavaScript sai no primeiro caractere diferente, e a diferença
 * de microssegundos entre "errou na primeira letra" e "errou na última" é
 * mensurável em rede local. Com token de 32 caracteres isso é ataque teórico,
 * mas o custo de fazer certo é uma função.
 */
function iguais(recebido: string, esperado: string): boolean {
  const a = Buffer.from(recebido)
  const b = Buffer.from(esperado)
  // `timingSafeEqual` exige tamanhos iguais; comparar antes vaza só o
  // comprimento, que não é segredo.
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/** O token apresentado, por cabeçalho ou por parâmetro. */
function tokenDaRequisicao(requisicao: FastifyRequest): string | undefined {
  const cabecalho = requisicao.headers.authorization
  if (cabecalho !== undefined && cabecalho.startsWith('Bearer ')) {
    return cabecalho.slice('Bearer '.length)
  }

  // WebSocket precisa disto: o navegador não deixa definir cabeçalho ao abrir
  // um socket, e o único canal que sobra é a URL. Por isso `redigirUrl` limpa
  // a URL antes de ela chegar ao log — segredo em arquivo de log sobrevive
  // muito mais tempo do que devia.
  const consulta = requisicao.query
  if (typeof consulta === 'object' && consulta !== null) {
    const valor = (consulta as Record<string, unknown>)['token']
    if (typeof valor === 'string') return valor
  }

  return undefined
}

/**
 * Exige o token quando a API está exposta fora da máquina (D5).
 *
 * **Esta função existia só no papel.** O `carregarAmbiente` abortava o boot se
 * `API_HOST` saísse do loopback sem `API_TOKEN`, e o log dizia "token exigido
 * em toda requisição" — mas nenhuma rota conferia nada. Com a API aberta na
 * rede, qualquer aparelho da LAN lia a memória pessoal e apagava a luz sem
 * apresentar credencial. A meia salvaguarda era pior que nenhuma, porque a
 * mensagem no boot dava a garantia por escrito.
 *
 * **Por padrão, só vale para quem vem de fora.** Requisição de loopback passa
 * direto: o pipeline de voz e o `infra/dev.mjs` rodam na mesma máquina, e
 * obrigá-los a carregar o token não protegeria ninguém — quem já está na
 * máquina lê o `.env`.
 *
 * Isso deixa de valer atrás de um proxy: com `tailscale serve`, o HTTPS
 * termina no Tailscale e a requisição chega ao Fastify vinda do `localhost` —
 * a do celular inclusive. `API_CONFIAR_LOOPBACK=false` fecha essa porta, e aí
 * até o pipeline de voz apresenta o token.
 *
 * **E vale com a API em `127.0.0.1`** (2026-10-06). A receita do Tailscale no
 * `.env.example` é exatamente essa — bind local, `tailscale serve` na frente,
 * `API_CONFIAR_LOOPBACK=false` — e, como `exposto` olha só o `API_HOST`, esta
 * função saía antes de ler a confiança: o token não era cobrado de ninguém,
 * e o tailnet inteiro alcançava as câmeras e a memória. Quem desligou a
 * confiança no loopback e definiu um token disse que há um proxy na frente.
 *
 * Não faz nada quando a API está fechada, que é o padrão.
 */
export function exigirToken(
  servidor: FastifyInstance,
  ambiente: Ambiente,
): void {
  const esperado = ambiente.API_TOKEN
  // Sem token não há o que cobrar: exposta, `carregarAmbiente` já abortou.
  if (esperado === undefined) return

  const atrasDeProxy = !ambiente.API_CONFIAR_LOOPBACK
  if (!ambiente.exposto && !atrasDeProxy) return

  servidor.addHook('onRequest', (requisicao, resposta, seguir) => {
    // O preflight não carrega cabeçalho de autorização por definição: ele
    // existe justamente para perguntar se pode mandá-lo.
    if (requisicao.method === 'OPTIONS') {
      seguir()
      return
    }

    if (ABERTAS.has(requisicao.url)) {
      seguir()
      return
    }

    // A página pública da foto (Tailscale Funnel): quem chega aqui não tem o
    // token, e nem deve — é o celular fora de casa. A proteção é outra, e
    // mais estreita: cada link é assinado para UMA passagem e vence (ver
    // `infrastructure/camera/link-publico.ts`). A rota confere a assinatura.
    if (requisicao.url.startsWith('/publico/')) {
      seguir()
      return
    }

    // Atrás de um proxy — `tailscale serve`, por exemplo — tudo chega como
    // loopback, inclusive o celular. Ver `API_CONFIAR_LOOPBACK`.
    if (ambiente.API_CONFIAR_LOOPBACK && LOOPBACK.has(requisicao.ip)) {
      seguir()
      return
    }

    const apresentado = tokenDaRequisicao(requisicao)
    if (apresentado !== undefined && iguais(apresentado, esperado)) {
      seguir()
      return
    }

    void resposta.status(401).send({
      codigo: 'sem_autorizacao',
      mensagem:
        'API exposta na rede exige token. Mande `Authorization: Bearer <API_TOKEN>` ' +
        'ou `?token=<API_TOKEN>` no WebSocket.',
    })
  })
}

/**
 * Tira o token da URL antes de ela virar linha de log.
 *
 * Feito no serializador, e não mutando a requisição num hook: o Fastify
 * registra a linha de entrada antes dos hooks do usuário rodarem, então
 * alterar a URL depois já seria tarde.
 */
export function redigirUrl(url: string): string {
  return url.replace(/token=[^&]*/, 'token=***')
}
