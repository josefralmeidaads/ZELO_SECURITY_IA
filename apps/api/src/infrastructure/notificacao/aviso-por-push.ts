import webpush, { type PushSubscription, type WebPushError } from 'web-push'

import type {
  AvisoDaCamera,
  CanalDeAviso,
} from '../../domain/ports/canal-de-aviso.js'

/** Onde as chaves e os aparelhos ficam: a tabela de preferências do SQLite. */
export interface Guardado {
  ler(chave: string): string | null
  gravar(chave: string, valor: string): void
}

/** Um aparelho vinculado — o que o `PushManager` do navegador devolveu. */
export interface AparelhoVinculado {
  readonly assinatura: PushSubscription
  /** A origem do painel como aquele aparelho a vê, ex. o endereço do Tailscale. */
  readonly origem: string
  readonly nome: string
  readonly em: string
}

interface ChavesVapid {
  publicKey: string
  privateKey: string
}

const CHAVES = 'push.vapid'
const APARELHOS = 'push.aparelhos'

/**
 * Web Push com VAPID — o push do próprio navegador, sem conta em serviço
 * nenhum.
 *
 * Escolhido contra ntfy, Pushover e bot do Telegram por três motivos:
 *
 * 1. **Não depende de terceiro para existir.** As chaves são geradas aqui, na
 *    primeira vez, e ficam no banco. Não há conta, app extra nem mensalidade.
 * 2. **O conteúdo vai cifrado de ponta a ponta** (RFC 8291). A Apple e o
 *    Google entregam a mensagem, mas não conseguem lê-la — relevante para um
 *    aviso que diz quando há gente no portão.
 * 3. **O painel já é a interface do celular** (Tailscale, HTTPS). O push nasce
 *    dele e, tocado, abre nele.
 *
 * O preço, e ele é do iOS: o push só funciona com o painel **instalado na
 * Tela de Início** (iOS 16.4+), e a notificação não mostra imagem. Por isso a
 * foto vai pelo WhatsApp, e o push leva só o id — tocar abre a foto no painel.
 */
export class AvisoPorPush implements CanalDeAviso {
  readonly nome = 'push'
  readonly #guardado: Guardado
  readonly #chaves: ChavesVapid

  readonly #linkPublico:
    ((passagemId: string) => string | undefined) | undefined

  /**
   * `linkPublico`: o endereço da foto que abre fora de casa (Funnel). Vai na
   * carga, e o service worker usa quando o painel do tailnet não responde.
   */
  constructor(
    guardado: Guardado,
    linkPublico?: (passagemId: string) => string | undefined,
  ) {
    this.#guardado = guardado
    this.#linkPublico = linkPublico
    const salvas = guardado.ler(CHAVES)
    if (salvas === null) {
      this.#chaves = webpush.generateVAPIDKeys()
      guardado.gravar(CHAVES, JSON.stringify(this.#chaves))
    } else {
      this.#chaves = JSON.parse(salvas) as ChavesVapid
    }
  }

  get chavePublica(): string {
    return this.#chaves.publicKey
  }

  aparelhos(): AparelhoVinculado[] {
    const salvos = this.#guardado.ler(APARELHOS)
    return salvos === null ? [] : (JSON.parse(salvos) as AparelhoVinculado[])
  }

  vincular(assinatura: PushSubscription, origem: string, nome: string): void {
    const outros = this.aparelhos().filter(
      (aparelho) => aparelho.assinatura.endpoint !== assinatura.endpoint,
    )
    this.#gravar([
      ...outros,
      { assinatura, origem, nome, em: new Date().toISOString() },
    ])
  }

  /** O nome na lista: com dois Android, "Android" não diz qual é qual. */
  renomear(endpoint: string, nome: string): void {
    this.#gravar(
      this.aparelhos().map((aparelho) =>
        aparelho.assinatura.endpoint === endpoint
          ? { ...aparelho, nome }
          : aparelho,
      ),
    )
  }

  desvincular(endpoint: string): void {
    this.#gravar(
      this.aparelhos().filter(
        (aparelho) => aparelho.assinatura.endpoint !== endpoint,
      ),
    )
  }

  async enviar(aviso: AvisoDaCamera): Promise<void> {
    const aparelhos = this.aparelhos()
    if (aparelhos.length === 0) return

    const foraDoAr = aviso.tipo === 'fora_do_ar'
    const carga = JSON.stringify({
      titulo: aviso.titulo,
      texto: aviso.texto,
      // Relativo de propósito: o service worker resolve contra a origem de
      // quem assinou, que é a origem que o celular consegue abrir.
      url: foraDoAr
        ? '/?cameras=reiniciar'
        : aviso.passagemId === undefined
          ? '/'
          : `/?foto=${aviso.passagemId}`,
      publico:
        aviso.passagemId === undefined
          ? undefined
          : this.#linkPublico?.(aviso.passagemId),
      tag: `camera-${aviso.tipo}`,
      // O botão "Reiniciar" na própria notificação (Android e computador; o
      // iOS não mostra botões — lá, tocar no aviso faz o mesmo).
      ...(foraDoAr
        ? { acoes: [{ acao: 'reiniciar', titulo: 'Reiniciar câmeras' }] }
        : {}),
    })

    const falhas: unknown[] = []
    await Promise.all(
      aparelhos.map(async (aparelho) => {
        try {
          await webpush.sendNotification(aparelho.assinatura, carga, {
            // Um aviso de portão velho não serve para nada: se o aparelho
            // ficou fora do ar por mais de 10 minutos, melhor não entregar.
            TTL: 600,
            urgency: 'high',
            vapidDetails: {
              subject: assunto(aparelho.origem),
              publicKey: this.#chaves.publicKey,
              privateKey: this.#chaves.privateKey,
            },
          })
        } catch (erro) {
          // 404/410: o aparelho desinstalou o painel ou revogou a permissão.
          // Continuar tentando só geraria erro a cada passagem.
          const status = (erro as WebPushError).statusCode
          if (status === 404 || status === 410) {
            this.desvincular(aparelho.assinatura.endpoint)
            return
          }
          falhas.push(erro)
        }
      }),
    )
    if (falhas.length > 0) throw falhas[0]
  }

  #gravar(aparelhos: AparelhoVinculado[]): void {
    this.#guardado.gravar(APARELHOS, JSON.stringify(aparelhos))
  }
}

/**
 * O `sub` do VAPID: um contato do remetente. A Apple recusa `localhost`, então
 * vai a origem HTTPS do painel — o endereço do Tailscale, que é desta máquina.
 */
function assunto(origem: string): string {
  return origem.startsWith('https://')
    ? origem
    : 'mailto:zelo@zelo-security-ia.invalid'
}
