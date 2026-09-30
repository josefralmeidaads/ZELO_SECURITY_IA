import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import pkg from 'whatsapp-web.js'

import type {
  AvisoDaCamera,
  CanalDeAviso,
} from '../../domain/ports/canal-de-aviso.js'
import { nomeRespondido } from '../../domain/services/reconhecer-rosto.js'
import type { Guardado } from './aviso-por-push.js'

// CommonJS: o pacote não tem export nomeado em ESM.
const { Client, LocalAuth, MessageMedia } = pkg

export type EstadoDoWhatsApp =
  'desconectado' | 'iniciando' | 'aguardando_qr' | 'conectado' | 'falhou'

export interface RetratoDoWhatsApp {
  readonly estado: EstadoDoWhatsApp
  readonly qr: string | null
  readonly erro: string | null
  readonly numero: string
}

const NUMERO = 'whatsapp.numero'
/** O número do Jose, dito no pedido: (32) 9 9850-9807. */
const NUMERO_PADRAO = '+5532998509807'

/** O `destroy()`/`logout()` podem nunca resolver com o Chromium travado. */
const PRAZO_PARA_ENCERRAR_MS = 10_000
/** Sem `qr`/`ready`/`auth_failure` nesse tempo, a sessão travou (ver imw). */
const PRAZO_PARA_INICIAR_MS = 90_000

const CHROME_DO_SISTEMA =
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

function esperar(ms: number): Promise<void> {
  return new Promise((pronto) => setTimeout(pronto, ms).unref())
}

function comPrazo(promessa: Promise<unknown>, ms: number): Promise<void> {
  return Promise.race([
    promessa.then(
      () => undefined,
      () => undefined,
    ),
    esperar(ms),
  ])
}

type ClienteDaLib = InstanceType<typeof Client>

/** O recorte da `Message` da lib que a leitura da resposta usa. */
interface MensagemDaLib {
  readonly id: { readonly _serialized: string }
  readonly body: string
  readonly type: string
  readonly from: string
  readonly to: string
  readonly fromMe: boolean
}

/** Quanto tempo a pergunta do nome espera resposta. */
const PRAZO_DA_RESPOSTA_MS = 30 * 60_000

/**
 * O WhatsApp do canal alternativo — o mesmo `whatsapp-web.js` que o
 * imw-guiricema usa na seção de Mídia, pareado por QR code.
 *
 * Portado de `apps/api/src/modules/whatsapp-web/infrastructure/client/
 * whatsapp-web-client.service.ts` de lá, com as três lições que custaram caro:
 *
 * 1. **`initialize()` pode travar sem emitir nada** — nem `qr`, nem `ready`,
 *    nem `auth_failure`. Um vigia de 90s transforma o silêncio em erro visível.
 * 2. **Reconectar mata o Chrome à força e esvazia a sessão.** Sem o kill, um
 *    Chrome zumbi segura o lock do perfil e o novo nunca sobe.
 * 3. **O destino é resolvido por `getNumberId`**, nunca montado como
 *    `<número>@c.us` — contas migradas para LID falham com "No LID for user".
 *
 * **Risco registrado, como lá:** lib não oficial. O número pareado pode ser
 * banido por automação a qualquer momento; o push continua funcionando.
 *
 * Sobe sozinho só se já houver sessão salva. Sem sessão, espera o dono pedir
 * o QR no painel — abrir um Chrome a cada reinício da API sem ninguém para
 * escanear seria custo para nada.
 */
export class AvisoPorWhatsApp extends EventEmitter implements CanalDeAviso {
  readonly nome = 'whatsapp'
  readonly #pasta: string
  readonly #guardado: Guardado
  #cliente: ClienteDaLib | undefined
  #estado: EstadoDoWhatsApp = 'desconectado'
  #qr: string | null = null
  #erro: string | null = null
  #vigia: NodeJS.Timeout | undefined
  #reconectando: Promise<void> | undefined
  #pergunta: { passagemId: string; ate: number } | undefined
  #destinoResolvido: { numero: string; id: string } | undefined
  readonly #enviadas = new Set<string>()

  constructor(pasta: string, guardado: Guardado) {
    super()
    this.#pasta = pasta
    this.#guardado = guardado
  }

  /** Retoma a sessão salva, se houver. Nunca é aguardado no boot. */
  async retomar(): Promise<void> {
    const entradas = existsSync(this.#pasta) ? await readdir(this.#pasta) : []
    if (entradas.length > 0) this.#iniciar()
  }

  retrato(): RetratoDoWhatsApp {
    return {
      estado: this.#estado,
      qr: this.#qr,
      erro: this.#erro,
      numero: this.numero,
    }
  }

  get numero(): string {
    return this.#guardado.ler(NUMERO) ?? NUMERO_PADRAO
  }

  definirNumero(numero: string): void {
    this.#guardado.gravar(NUMERO, numero)
    this.#mudou()
  }

  /** "Conectar": apaga a sessão, sobe um Chrome novo e termina num QR. */
  conectar(): Promise<void> {
    this.#reconectando ??= this.#reconectar().finally(() => {
      this.#reconectando = undefined
    })
    return this.#reconectando
  }

  /** "Desconectar": logout de verdade — o celular vê o aparelho sair. */
  async desconectar(): Promise<void> {
    this.#limparVigia()
    const cliente = this.#cliente
    this.#cliente = undefined
    if (cliente !== undefined) {
      await comPrazo(cliente.logout(), PRAZO_PARA_ENCERRAR_MS)
      await comPrazo(cliente.destroy(), PRAZO_PARA_ENCERRAR_MS)
      matarChrome(cliente)
    }
    await this.#limparSessao()
    this.#definir('desconectado', null, null)
  }

  async enviar(aviso: AvisoDaCamera): Promise<void> {
    const texto = `*Jarvis · Câmera da Entrada*\n${aviso.titulo}\n${aviso.texto}`
    const fotos = aviso.fotos
    if (fotos === undefined) {
      await this.#mandar(texto)
      return
    }
    // A foto inteira leva o texto; o rosto vai logo atrás, com a legenda dele.
    await this.#mandar(texto, fotos.original, `pessoa-${fotos.passagemId}.jpg`)
    if (fotos.rosto !== undefined) {
      await this.#mandar(
        fotos.rostoVisivel === true
          ? 'Rosto ampliado'
          : 'Pessoa ampliada — o rosto não estava de frente',
        fotos.rosto,
        `rosto-${fotos.passagemId}.jpg`,
      )
    }
  }

  /**
   * "Quer dar um nome?" — mandado depois dos avisos da chegada.
   *
   * A resposta vale por 30 minutos e só para a última passagem perguntada: uma
   * resposta velha batizando a pessoa errada seria pior que nenhuma.
   */
  async perguntarNome(passagemId: string): Promise<void> {
    await this.#mandar(
      '*Jarvis*\nQuer dar um nome a esta pessoa? Responda esta conversa com o nome (ex.: *José*) ou com *anônimo*. Com nome, da próxima vez eu digo quem é.',
    )
    this.#pergunta = { passagemId, ate: Date.now() + PRAZO_DA_RESPOSTA_MS }
  }

  /** A confirmação do nome, na mesma conversa. */
  async responder(texto: string): Promise<void> {
    await this.#mandar(`*Jarvis*\n${texto}`)
  }

  async #mandar(
    texto: string,
    jpeg?: Uint8Array,
    arquivo = 'foto.jpg',
  ): Promise<void> {
    const cliente = this.#cliente
    if (cliente === undefined || this.#estado !== 'conectado') {
      throw new Error('WhatsApp não conectado — pareie pelo painel.')
    }
    const destino = await this.#destino(cliente)
    const enviada =
      jpeg === undefined
        ? await cliente.sendMessage(destino, texto)
        : await cliente.sendMessage(
            destino,
            new MessageMedia(
              'image/jpeg',
              Buffer.from(jpeg).toString('base64'),
              arquivo,
              jpeg.byteLength,
            ),
            { caption: texto },
          )
    // O que o próprio Jarvis mandou não pode voltar como resposta do dono: na
    // conversa "mensagens para mim", as duas coisas chegam como `fromMe`.
    //
    // `enviada` pode vir vazia: com o WhatsApp Web de setembro de 2026 a lib
    // envia a mídia e devolve `undefined`. A foto chegou; só não há id para
    // anotar — e a legenda dela nunca parece resposta de nome mesmo.
    const id = (enviada as { id?: { _serialized?: string } } | undefined)?.id
      ?._serialized
    if (id === undefined) return
    this.#enviadas.add(id)
    if (this.#enviadas.size > 200) {
      const velha = this.#enviadas.values().next().value
      if (velha !== undefined) this.#enviadas.delete(velha)
    }
  }

  async #destino(cliente: ClienteDaLib): Promise<string> {
    const numero = this.numero
    if (this.#destinoResolvido?.numero === numero) {
      return this.#destinoResolvido.id
    }
    const id = await cliente.getNumberId(numero.replace(/\D/g, ''))
    if (id === null) {
      throw new Error(`O número ${numero} não está no WhatsApp.`)
    }
    this.#destinoResolvido = { numero, id: id._serialized }
    return id._serialized
  }

  /**
   * Uma mensagem nova em qualquer conversa: é a resposta do nome?
   *
   * Três condições, cada uma fecha um erro: há pergunta em aberto (senão uma
   * anotação qualquer para si mesmo viraria nome), é a conversa do número
   * configurado (ou a "mensagens para mim"), e não foi o Jarvis que mandou.
   */
  #talvezResposta(mensagem: MensagemDaLib): void {
    const pergunta = this.#pergunta
    if (pergunta === undefined || Date.now() > pergunta.ate) return
    if (this.#enviadas.has(mensagem.id._serialized)) return
    if (mensagem.type !== 'chat') return

    const destino = this.#destinoResolvido?.id
    const daConversa = mensagem.fromMe
      ? mensagem.to === destino || mensagem.from === mensagem.to
      : mensagem.from === destino
    if (!daConversa) return

    const nome = nomeRespondido(mensagem.body)
    if (nome === undefined) return
    this.#pergunta = undefined
    this.emit('nome', { passagemId: pergunta.passagemId, nome })
  }

  async #reconectar(): Promise<void> {
    this.#limparVigia()
    const velho = this.#cliente
    this.#cliente = undefined
    if (velho !== undefined) {
      await comPrazo(velho.destroy(), PRAZO_PARA_ENCERRAR_MS)
      matarChrome(velho)
    }
    await this.#limparSessao()
    this.#iniciar()
  }

  #iniciar(): void {
    const executavel =
      process.env['PUPPETEER_EXECUTABLE_PATH'] ??
      (existsSync(CHROME_DO_SISTEMA) ? CHROME_DO_SISTEMA : undefined)

    const cliente = new Client({
      authStrategy: new LocalAuth({ dataPath: this.#pasta }),
      puppeteer: {
        ...(executavel === undefined ? {} : { executablePath: executavel }),
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      },
    })
    this.#cliente = cliente
    // O `tsx watch` reinicia a API a cada arquivo salvo. Chrome que sobrevive
    // ao processo segura o perfil, e a próxima sessão não sobe (lição 2).
    process.once('exit', () => {
      matarChrome(cliente)
    })

    cliente.on('qr', (qr: string) => {
      if (this.#cliente !== cliente) return
      this.#limparVigia()
      this.#definir('aguardando_qr', qr, null)
    })
    cliente.on('ready', () => {
      if (this.#cliente !== cliente) return
      this.#limparVigia()
      this.#definir('conectado', null, null)
    })
    cliente.on('auth_failure', (mensagem: string) => {
      if (this.#cliente !== cliente) return
      this.#limparVigia()
      this.#definir('falhou', null, mensagem)
    })
    cliente.on('disconnected', () => {
      if (this.#cliente !== cliente) return
      this.#definir('desconectado', null, null)
    })
    // `message_create` pega o que o dono digita no próprio celular (inclusive
    // na conversa consigo mesmo); `message`, o que chega de outro número.
    cliente.on('message_create', (mensagem: MensagemDaLib) => {
      if (this.#cliente === cliente) this.#talvezResposta(mensagem)
    })
    cliente.on('message', (mensagem: MensagemDaLib) => {
      if (this.#cliente === cliente) this.#talvezResposta(mensagem)
    })

    this.#definir('iniciando', null, null)
    this.#vigia = setTimeout(() => {
      if (this.#estado === 'aguardando_qr' || this.#estado === 'conectado') {
        return
      }
      this.#definir(
        'falhou',
        null,
        `O WhatsApp Web não respondeu em ${String(PRAZO_PARA_INICIAR_MS / 1000)}s. Tente "Conectar" de novo.`,
      )
    }, PRAZO_PARA_INICIAR_MS)
    this.#vigia.unref()

    cliente.initialize().catch((erro: unknown) => {
      if (this.#cliente !== cliente) return
      this.#limparVigia()
      this.#definir(
        'falhou',
        null,
        erro instanceof Error ? erro.message : 'falha ao abrir o WhatsApp Web',
      )
    })
  }

  /** O conteúdo da pasta, nunca a pasta: com o arquivo travado, tenta de novo. */
  async #limparSessao(): Promise<void> {
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      try {
        const entradas = await readdir(this.#pasta)
        await Promise.all(
          entradas.map((entrada) =>
            rm(join(this.#pasta, entrada), { recursive: true, force: true }),
          ),
        )
        return
      } catch (erro) {
        if ((erro as NodeJS.ErrnoException).code === 'ENOENT') return
        await esperar(300)
      }
    }
  }

  #limparVigia(): void {
    if (this.#vigia !== undefined) clearTimeout(this.#vigia)
    this.#vigia = undefined
  }

  #definir(
    estado: EstadoDoWhatsApp,
    qr: string | null,
    erro: string | null,
  ): void {
    this.#estado = estado
    this.#qr = qr
    this.#erro = erro
    this.#mudou()
  }

  #mudou(): void {
    this.emit('mudou', this.retrato())
  }
}

/** Ver lição 2 no topo: o Chrome travado segura o perfil se não for morto. */
function matarChrome(cliente: ClienteDaLib): void {
  try {
    const navegador = (
      cliente as unknown as {
        pupBrowser?: { process(): { kill(sinal: string): void } | null }
      }
    ).pupBrowser
    navegador?.process()?.kill('SIGKILL')
  } catch {
    // Já morto, ou nunca subiu.
  }
}
