import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

import pkg from 'whatsapp-web.js'

import type {
  AvisoDaCamera,
  CanalDeAviso,
} from '../../domain/ports/canal-de-aviso.js'
import {
  nomeRespondido,
  simOuNao,
} from '../../domain/services/reconhecer-rosto.js'
import type { Guardado } from './aviso-por-push.js'

// CommonJS: o pacote não tem export nomeado em ESM.
const { Client, LocalAuth, MessageMedia } = pkg

export type EstadoDoWhatsApp =
  'desconectado' | 'iniciando' | 'aguardando_qr' | 'conectado' | 'falhou'

export interface RetratoDoWhatsApp {
  readonly estado: EstadoDoWhatsApp
  readonly qr: string | null
  readonly erro: string | null
  readonly numeros: readonly string[]
}

/** A lista de números que recebem (2026-10-05: iPhone e Android juntos). */
const NUMEROS = 'whatsapp.numeros'
/** O número único de antes da lista — lido uma vez, para não perder. */
const NUMERO_ANTIGO = 'whatsapp.numero'
/** O número do Jose, dito no pedido: (32) 9 9850-9807. */
const NUMERO_PADRAO = '+5532998509807'
/** Cada número a mais é uma mensagem a mais por aviso, pela mesma conta. */
export const MAXIMO_DE_NUMEROS = 5

/**
 * Os números guardados, sem repetidos. Sem a lista, o número único de antes
 * (ou o padrão) — quem já tinha configurado não perde nada.
 */
export function lerNumeros(guardado: Pick<Guardado, 'ler'>): string[] {
  const lista = guardado.ler(NUMEROS)
  if (lista !== null) {
    try {
      const lidos = JSON.parse(lista) as unknown
      if (Array.isArray(lidos)) {
        return [
          ...new Set(
            lidos.filter((item): item is string => typeof item === 'string'),
          ),
        ].slice(0, MAXIMO_DE_NUMEROS)
      }
    } catch {
      // Lista quebrada: cai no número antigo.
    }
  }
  return [guardado.ler(NUMERO_ANTIGO) ?? NUMERO_PADRAO]
}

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
  readonly hasQuotedMsg?: boolean
  getQuotedMessage?(): Promise<{
    readonly id: { readonly _serialized: string }
    readonly body?: string
  } | null>
  getContact?(): Promise<{ readonly number?: string } | null>
}

/**
 * Quanto tempo uma pergunta espera resposta. Generoso: o aviso pode ser lido
 * horas depois. O que impede a resposta de batizar a pessoa errada não é o
 * prazo, é saber a que passagem ela responde (ver `#qualPassagem`).
 */
const PRAZO_DA_RESPOSTA_MS = 6 * 60 * 60_000

/** Quantas conversas abertas ao mesmo tempo — uma por passagem perguntada. */
const CONVERSAS_ABERTAS = 10

/**
 * Onde está a conversa de cada passagem:
 * - `conhece` — perguntou "Você conhece essa pessoa?"
 * - `confirma` — perguntou "Parece ser José. É essa pessoa?"
 * - `nome` — ouviu SIM (ou NÃO no confirma) e perguntou o nome.
 */
interface Conversa {
  estado: 'conhece' | 'confirma' | 'nome'
  readonly hora: string
  readonly sugestao?: string
  /** Passagem de veículo: a descrição ("Carro Fiat Palio, cinza, placa …"). */
  readonly veiculo?: string
  readonly ate: number
  /**
   * A conversa de quem respondeu primeiro: o "qual é o nome?" vai só para
   * ela. Antes da primeira resposta, a pergunta está em todos os números.
   */
  quem?: string
}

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
  /** Conversas abertas, por passagem, na ordem em que foram abertas. */
  readonly #conversas = new Map<string, Conversa>()
  /** Id da mensagem da pergunta → passagem: para quem responde citando. */
  readonly #perguntas = new Map<string, string>()
  /** Número → id do WhatsApp, resolvido uma vez por `getNumberId`. */
  readonly #resolvidos = new Map<string, string>()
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
      numeros: this.numeros,
    }
  }

  get numeros(): string[] {
    return lerNumeros(this.#guardado)
  }

  definirNumeros(numeros: readonly string[]): void {
    this.#guardado.gravar(
      NUMEROS,
      JSON.stringify([...new Set(numeros)].slice(0, MAXIMO_DE_NUMEROS)),
    )
    // Quem saiu da lista não conta mais como conversa do Zelo.
    this.#resolvidos.clear()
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
    // O título já diz qual câmera ("na câmera do quintal").
    const texto = `*Zelo*\n${aviso.titulo}\n${aviso.texto}`
    const fotos = aviso.fotos
    if (fotos === undefined) {
      await this.#mandar(texto)
      return
    }
    const veiculo = aviso.tipo === 'veiculo'
    // A foto inteira leva o texto; o recorte vai logo atrás, com a legenda dele.
    await this.#mandar(
      texto,
      fotos.original,
      `${veiculo ? 'veiculo' : 'pessoa'}-${fotos.passagemId}.jpg`,
    )
    if (fotos.rosto !== undefined) {
      await this.#mandar(
        fotos.legendaDoRecorte ??
          (fotos.rostoVisivel === true
            ? 'Rosto ampliado'
            : 'Pessoa ampliada — o rosto não estava de frente'),
        fotos.rosto,
        `${veiculo ? 'placa' : 'rosto'}-${fotos.passagemId}.jpg`,
      )
    }
  }

  /**
   * O rosto ampliado refeito pelo GFPGAN, ~1s depois das fotos da chegada.
   *
   * A legenda diz o que é: a IA **desenha** o rosto a partir de um borrão, e
   * a foto bonita não é prova de quem é — a ampliada de antes é.
   */
  async enviarRostoMelhorado(
    passagemId: string,
    jpeg: Uint8Array,
  ): Promise<void> {
    await this.#mandar(
      'Rosto melhorado por IA — os detalhes são desenhados pelo modelo. Para dizer quem é, confira a foto ampliada acima.',
      jpeg,
      `rosto-ia-${passagemId}.jpg`,
    )
  }

  /**
   * O chatbot do Zelo, depois dos avisos da chegada.
   *
   * Desconhecida: "Você conhece essa pessoa? SIM ou NÃO". SIM → "Qual é o
   * nome?" → aprende. NÃO → segue como desconhecida. Dá para pular o SIM e
   * responder direto com o nome.
   *
   * Reconhecida só pela roupa, com rosto na foto: "Parece ser José. É essa
   * pessoa?" — o SIM ensina o rosto, que é o que reconhece de verdade.
   *
   * A hora vai no texto de propósito: com duas passagens seguidas, é ela que
   * diz de qual pessoa se está falando, inclusive para quem responde citando a
   * foto.
   */
  async perguntar(
    passagemId: string,
    hora: string,
    sugestao?: string,
    veiculo?: string,
  ): Promise<void> {
    // Veículo (2026-10-02): os dados da consulta já vão escritos — o dono só
    // confirma. Conhecido pela placa: confirmar soma confiabilidade a ela.
    const texto =
      veiculo !== undefined
        ? sugestao === undefined
          ? `*Zelo*\nVocê conhece este veículo (${veiculo}, passagem das ${hora})? Responda *SIM* ou *NÃO*.`
          : `*Zelo*\nÉ o veículo *${sugestao}* (${veiculo}, passagem das ${hora})? Responda *SIM* para confirmar e guardar a foto, ou *NÃO*.`
        : sugestao === undefined
          ? `*Zelo*\nVocê conhece essa pessoa (passagem das ${hora})? Responda *SIM* ou *NÃO*.`
          : `*Zelo*\nParece ser *${sugestao}* (passagem das ${hora}). É essa pessoa? Responda *SIM* ou *NÃO*.`
    // A pergunta vai a todos os números; cada uma, citada, leva à passagem.
    for (const id of await this.#mandar(texto)) {
      this.#perguntas.set(id, passagemId)
    }
    this.#conversas.delete(passagemId)
    this.#conversas.set(passagemId, {
      estado: sugestao === undefined ? 'conhece' : 'confirma',
      hora,
      ...(sugestao === undefined ? {} : { sugestao }),
      ...(veiculo === undefined ? {} : { veiculo }),
      ate: Date.now() + PRAZO_DA_RESPOSTA_MS,
    })
    while (this.#conversas.size > CONVERSAS_ABERTAS) {
      const velha = this.#conversas.keys().next().value
      if (velha === undefined) break
      this.#conversas.delete(velha)
    }
  }

  /**
   * A confirmação do nome — para todos os números: quem não respondeu fica
   * sabendo que a pergunta já tem resposta.
   */
  async responder(texto: string): Promise<void> {
    await this.#mandar(`*Zelo*\n${texto}`)
  }

  /**
   * Manda para todos os números (ou só para `para`, ids já resolvidos) e
   * devolve os ids das mensagens — quando a lib os devolve (mídia não
   * devolve). Um número que falha não impede os outros; falhando todos, o
   * erro sobe.
   */
  async #mandar(
    texto: string,
    jpeg?: Uint8Array,
    arquivo = 'foto.jpg',
    para?: readonly string[],
  ): Promise<string[]> {
    const cliente = this.#cliente
    if (cliente === undefined || this.#estado !== 'conectado') {
      throw new Error('WhatsApp não conectado — pareie pelo painel.')
    }
    const destinos = para ?? (await this.#destinos(cliente))
    const ids: string[] = []
    const falhas: unknown[] = []
    for (const destino of destinos) {
      try {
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
        // O que o próprio Zelo mandou não pode voltar como resposta do dono:
        // na conversa "mensagens para mim", as duas coisas chegam `fromMe`.
        //
        // `enviada` pode vir vazia: com o WhatsApp Web de setembro de 2026 a
        // lib envia a mídia e devolve `undefined`. A foto chegou; só não há
        // id para anotar — e a legenda nunca parece resposta de nome mesmo.
        const id = (enviada as { id?: { _serialized?: string } } | undefined)
          ?.id?._serialized
        if (id === undefined) continue
        ids.push(id)
        this.#enviadas.add(id)
        if (this.#enviadas.size > 200) {
          const velha = this.#enviadas.values().next().value
          if (velha !== undefined) this.#enviadas.delete(velha)
        }
      } catch (erro) {
        falhas.push(erro)
      }
    }
    if (falhas.length > 0 && falhas.length === destinos.length) {
      throw falhas[0]
    }
    return ids
  }

  /** Os ids de todos os números. Número fora do WhatsApp fica de fora. */
  async #destinos(cliente: ClienteDaLib): Promise<string[]> {
    const ids: string[] = []
    const fora: string[] = []
    for (const numero of this.numeros) {
      const id = await this.#resolver(cliente, numero)
      if (id === undefined) fora.push(numero)
      else ids.push(id)
    }
    if (ids.length === 0) {
      throw new Error(
        fora.length === 0
          ? 'Nenhum número para receber — cadastre um no painel.'
          : `Nenhum número está no WhatsApp: ${fora.join(', ')}.`,
      )
    }
    return ids
  }

  async #resolver(
    cliente: ClienteDaLib,
    numero: string,
  ): Promise<string | undefined> {
    const salvo = this.#resolvidos.get(numero)
    if (salvo !== undefined) return salvo
    const id = await cliente.getNumberId(numero.replace(/\D/g, ''))
    if (id === null) return undefined
    this.#resolvidos.set(numero, id._serialized)
    return id._serialized
  }

  /**
   * De qual conversa a mensagem é — o id para responder nela — ou `undefined`
   * se não é de nenhum dos números (nem a "mensagens para mim").
   *
   * Pelo número do contato, e não só pelo id: quem responde de outra conta
   * pode chegar como `…@lid`, que não bate com o `…@c.us` resolvido.
   */
  async #conversaDe(mensagem: MensagemDaLib): Promise<string | undefined> {
    const ids = new Set(this.#resolvidos.values())
    if (mensagem.fromMe) {
      if (mensagem.from === mensagem.to) return mensagem.to
      return ids.has(mensagem.to) ? mensagem.to : undefined
    }
    if (ids.has(mensagem.from)) return mensagem.from
    try {
      const contato = await mensagem.getContact?.()
      const digitos = contato?.number?.replace(/\D/g, '')
      if (digitos === undefined || digitos === '') return undefined
      for (const [numero, id] of this.#resolvidos) {
        if (numero.replace(/\D/g, '') === digitos) return id
      }
    } catch {
      // Contato que não carrega: não é resposta.
    }
    return undefined
  }

  /**
   * Uma mensagem nova em qualquer conversa: é resposta ao chatbot?
   *
   * Três condições, cada uma fecha um erro: há conversa aberta (senão uma
   * anotação qualquer para si mesmo viraria nome), é a conversa de um dos
   * números configurados (ou a "mensagens para mim"), e não foi o Zelo que
   * mandou.
   */
  async #talvezResposta(mensagem: MensagemDaLib): Promise<void> {
    this.#esquecerVencidas()
    if (this.#conversas.size === 0) return
    const cliente = this.#cliente
    if (cliente !== undefined && this.#resolvidos.size === 0) {
      await this.#destinos(cliente).catch(() => [])
    }
    if (this.#enviadas.has(mensagem.id._serialized)) return
    if (mensagem.type !== 'chat') return

    const quem = await this.#conversaDe(mensagem)
    if (quem === undefined) return

    const passagemId = await this.#qualPassagem(mensagem)
    const conversa =
      passagemId === undefined ? undefined : this.#conversas.get(passagemId)
    if (passagemId === undefined || conversa === undefined) return
    // Com vários números, a conversa segue com quem respondeu primeiro.
    if (conversa.quem !== undefined && conversa.quem !== quem) return
    conversa.quem = quem
    const soParaQuem = [quem]

    const resposta = simOuNao(mensagem.body)
    const nome = nomeRespondido(mensagem.body)

    if (conversa.estado === 'confirma') {
      if (resposta === 'sim' && conversa.sugestao !== undefined) {
        this.#concluir(passagemId, conversa.sugestao)
      } else if (resposta === 'nao') {
        conversa.estado = 'nome'
        await this.#mandar(
          conversa.veiculo === undefined
            ? '*Zelo*\nEntão quem é? Responda o nome, ou *NÃO* para deixar como desconhecida.'
            : '*Zelo*\nEntão que nome dou a este veículo? Responda o nome, ou *NÃO* para deixar sem nome.',
          undefined,
          undefined,
          soParaQuem,
        )
      } else if (typeof nome === 'string') {
        this.#concluir(passagemId, nome)
      }
      return
    }

    if (conversa.estado === 'conhece' && resposta === 'sim') {
      conversa.estado = 'nome'
      await this.#mandar(
        conversa.veiculo === undefined
          ? `*Zelo*\nQual é o nome da pessoa da passagem das ${conversa.hora}?`
          : `*Zelo*\nQue nome dou ao veículo (${conversa.veiculo})? Ex.: "Palio do José".`,
        undefined,
        undefined,
        soParaQuem,
      )
      return
    }
    if (resposta === 'nao' || nome === null) {
      this.#concluir(passagemId, null)
      return
    }
    // No `conhece`, responder direto com o nome pula o SIM.
    if (typeof nome === 'string') this.#concluir(passagemId, nome)
  }

  /**
   * A que passagem a mensagem responde.
   *
   * Citando a pergunta: pelo id dela. Citando a foto: pela hora que vai na
   * legenda ("às 14:24") — a lib não devolve o id de mídia. Sem citar: a
   * conversa aberta mais recente.
   */
  async #qualPassagem(mensagem: MensagemDaLib): Promise<string | undefined> {
    if (mensagem.hasQuotedMsg === true && mensagem.getQuotedMessage) {
      try {
        const citada = await mensagem.getQuotedMessage()
        const porId =
          citada === null
            ? undefined
            : this.#perguntas.get(citada.id._serialized)
        if (porId !== undefined) return porId
        const hora = /(\d{2}:\d{2})/.exec(citada?.body ?? '')?.[1]
        if (hora !== undefined) {
          for (const [id, conversa] of [...this.#conversas].reverse()) {
            if (conversa.hora === hora) return id
          }
        }
      } catch {
        // Citação que não carrega: cai na mais recente.
      }
    }
    return [...this.#conversas.keys()].pop()
  }

  #concluir(passagemId: string, nome: string | null): void {
    this.#conversas.delete(passagemId)
    this.emit('nome', { passagemId, nome })
  }

  #esquecerVencidas(): void {
    const agora = Date.now()
    for (const [id, conversa] of this.#conversas) {
      if (agora > conversa.ate) this.#conversas.delete(id)
    }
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
      if (this.#cliente === cliente) void this.#talvezResposta(mensagem)
    })
    cliente.on('message', (mensagem: MensagemDaLib) => {
      if (this.#cliente === cliente) void this.#talvezResposta(mensagem)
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
