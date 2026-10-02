import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import AlexaRemote, { type Serial } from 'alexa-remote2'

import type { Campainha } from '../../domain/ports/canal-de-aviso.js'

export type EstadoDaAlexa =
  'desligada' | 'iniciando' | 'aguardando_login' | 'conectada' | 'falhou'

export interface RetratoDaAlexa {
  readonly estado: EstadoDaAlexa
  /** O proxy de login da Amazon, enquanto ninguém entrou. */
  readonly loginUrl: string | null
  readonly erro: string | null
  /** Os Echos que tocam a campainha. */
  readonly dispositivos: string[]
}

/** Echo que não responde em 10s não segura o aviso dos outros. */
const PRAZO_POR_ECHO_MS = 10_000

/**
 * O que a lib expõe e a tipagem dela não declara: montar a sequência sem
 * mandar, e mandar uma sequência pronta.
 */
interface SequenciasDaLib {
  buildSequenceNodeStructure(
    serial: string,
    comandos: readonly { command: string; value: string }[],
    tipo: 'SerialNode',
  ): unknown
  sendSequenceCommand(
    serial: string,
    sequencia: { sequence: { '@type': string; startNode: unknown } },
    aoTerminar: (erro?: Error | null) => void,
  ): void
}

/**
 * A rotina de dois passos — o som de campainha e a frase — para um Echo.
 *
 * Montada aqui, e não pelo `sendMultiSequenceCommand` da lib, por dois
 * defeitos medidos em 2026-10-01 com o Echo Dot do Jose: a lib troca o idioma
 * de toda fala por `de-DE` (fixo no código dela), e o callback na posição
 * errada vira `customerId` — a Amazon descarta a rotina sem dizer nada.
 */
export function rotinaDaCampainha(no: unknown): {
  sequence: { '@type': string; startNode: unknown }
} {
  const texto = JSON.stringify(no).replace(
    /"locale":"ALEXA_CURRENT_LOCALE"/g,
    '"locale":"pt-BR"',
  )
  return {
    sequence: {
      '@type': 'com.amazon.alexa.behaviors.model.Sequence',
      startNode: JSON.parse(texto) as unknown,
    },
  }
}

export interface OpcoesDaAlexa {
  /** Nomes dos Echos, como no app Alexa. Vazio: todos os que têm alto-falante. */
  readonly dispositivos: readonly string[]
  /** Som da biblioteca da Amazon tocado antes da frase. */
  readonly som: string
  /** O som da zona de invasão, no lugar da campainha. */
  readonly sirene?: string
  readonly porta: number
}

/**
 * Famílias que não falam: o app Alexa no celular e os grupos multiroom (que
 * são um nome para vários Echos, e já tocariam cada um duas vezes).
 */
const NAO_FALAM = new Set(['VOX', 'WHA', 'TABLET'])

/**
 * Os Echos que tocam a campainha: os nomeados, ou todos os que têm volume —
 * que é o que separa caixa de som de lâmpada e tomada na conta.
 */
export function escolherDispositivos(
  todos: readonly Serial[],
  nomes: readonly string[],
): Serial[] {
  if (nomes.length > 0) {
    const procurados = new Set(nomes.map((nome) => nome.trim().toLowerCase()))
    return todos.filter((d) => procurados.has(d.accountName.toLowerCase()))
  }
  return todos.filter(
    (d) =>
      d.capabilities.includes('VOLUME_SETTING') &&
      !NAO_FALAM.has(d.deviceFamily),
  )
}

/** O endereço do proxy de login, de dentro da mensagem de erro da lib. */
export function urlDeLogin(mensagem: string): string | undefined {
  return /https?:\/\/[^\s]+?:\d+\//.exec(mensagem)?.[0]
}

/**
 * A campainha na Alexa: o som de campainha da Amazon e a frase, falada na voz
 * da Alexa, em cada Echo da casa.
 *
 * **Não há API oficial para isso.** É a `alexa-remote2` — a mesma do ioBroker
 * e do Node-RED —, que fala com a Alexa como o app do celular fala: rotina de
 * dois passos (som, fala) mandada a cada Echo. A voz é a da Alexa, e não a do
 * Zelo: o Echo só toca áudio próprio por skill publicada.
 *
 * **O login é por proxy, uma vez.** Sem sessão salva, a lib sobe um proxy da
 * página da Amazon em `127.0.0.1:<porta>`; o dono entra nele com a conta da
 * Alexa, e o cookie fica em `dados/alexa/` — é credencial, fora do Git, como a
 * sessão do WhatsApp. A lib renova sozinha a cada 4 dias.
 *
 * **A frase sai da máquina.** Para a Alexa falar o nome de quem chegou, o
 * nome vai à Amazon — pedido do dono, como o WhatsApp leva a foto.
 */
export class CampainhaDaAlexa extends EventEmitter implements Campainha {
  readonly nome = 'alexa'
  readonly #pasta: string
  readonly #opcoes: OpcoesDaAlexa
  #alexa: AlexaRemote | undefined
  #estado: EstadoDaAlexa = 'desligada'
  #loginUrl: string | null = null
  #erro: string | null = null
  #alvos: Serial[] = []

  constructor(pasta: string, opcoes: OpcoesDaAlexa) {
    super()
    this.#pasta = pasta
    this.#opcoes = opcoes
  }

  retrato(): RetratoDaAlexa {
    return {
      estado: this.#estado,
      loginUrl: this.#loginUrl,
      erro: this.#erro,
      dispositivos: this.#alvos.map((d) => d.accountName),
    }
  }

  /** Retoma a sessão salva, se houver. Sem ela, espera o dono pedir. */
  retomar(): void {
    if (existsSync(this.#arquivo)) this.conectar()
  }

  /** Sobe a sessão — e, sem cookie, o proxy de login da Amazon. */
  conectar(): void {
    if (this.#estado === 'iniciando' || this.#estado === 'aguardando_login') {
      return
    }
    this.#alexa?.stop()
    const alexa = new AlexaRemote()
    this.#alexa = alexa
    this.#mudar('iniciando')

    const salvo = this.#ler()
    alexa.on('cookie', () => {
      if (alexa.cookieData === undefined) return
      mkdirSync(this.#pasta, { recursive: true })
      writeFileSync(this.#arquivo, JSON.stringify(alexa.cookieData))
    })

    // O `init` chama de volta mais de uma vez: primeiro com o erro que traz o
    // endereço do proxy, e de novo quando o dono termina o login.
    alexa.init(
      {
        ...(salvo === undefined
          ? {}
          : { cookie: salvo, formerRegistrationData: salvo }),
        proxyOnly: true,
        proxyOwnIp: '127.0.0.1',
        // D5: o proxy de login fica nesta máquina, como a API.
        proxyListenBind: '127.0.0.1',
        proxyPort: this.#opcoes.porta,
        proxyLogLevel: 'warn',
        amazonPage: 'amazon.com.br',
        alexaServiceHost: 'alexa.amazon.com.br',
        acceptLanguage: 'pt-BR',
        amazonPageProxyLanguage: 'pt_BR',
        useWsMqtt: false,
        usePushConnection: false,
        bluetooth: false,
        // Convertido: a tipagem da lib não lista `proxyListenBind` nem
        // `amazonPageProxyLanguage`, que o código dela lê, e tipa como string
        // o cookie que ela mesma devolve como objeto (`cookieData`).
      } as unknown as Parameters<AlexaRemote['init']>[0],
      // `null` incluído: a lib é JavaScript, e alguns caminhos dela passam
      // `null` adiante como "sem erro".
      (erro?: Error | null) => {
        // Parada ou trocada no meio do login: solta o timer de renovação que
        // a lib arma antes de chamar de volta, senão ele segura o processo.
        if (this.#alexa !== alexa) {
          alexa.stop()
          return
        }
        if (erro !== undefined && erro !== null) {
          const url = urlDeLogin(erro.message)
          if (url !== undefined) {
            this.#loginUrl = url
            this.#mudar('aguardando_login')
            return
          }
          this.#erro = erro.message
          this.#mudar('falhou')
          return
        }
        this.#loginUrl = null
        this.#erro = null
        this.#alvos = escolherDispositivos(
          Object.values(alexa.serialNumbers),
          this.#opcoes.dispositivos,
        )
        this.#mudar('conectada')
      },
    )
  }

  /** A API está fechando: solta a sessão sem esquecê-la. */
  parar(): void {
    this.#alexa?.stop()
    this.#alexa = undefined
  }

  /** "Desconectar": esquece a sessão — o próximo conectar pede login de novo. */
  desconectar(): void {
    this.#alexa?.stop()
    this.#alexa = undefined
    rmSync(this.#arquivo, { force: true })
    this.#alvos = []
    this.#loginUrl = null
    this.#erro = null
    this.#mudar('desligada')
  }

  async tocar(frase: string): Promise<void> {
    await this.#emTodos(frase, this.#opcoes.som)
  }

  /** A zona de invasão: a sirene no lugar da campainha, e a frase. */
  async sirene(frase: string): Promise<void> {
    await this.#emTodos(frase, this.#opcoes.sirene ?? this.#opcoes.som)
  }

  /**
   * Só a frase, sem som antes — o nome que chegou depois da campainha ("era
   * José francisco na porta do quintal"). Tocar de novo seria outra visita.
   */
  async anunciar(frase: string): Promise<void> {
    await this.#emTodos(frase, undefined)
  }

  async #emTodos(frase: string, som: string | undefined): Promise<void> {
    const alexa = this.#alexa
    if (alexa === undefined || this.#estado !== 'conectada') {
      throw new Error('Alexa não conectada')
    }
    if (this.#alvos.length === 0) {
      throw new Error('nenhum Echo encontrado na conta')
    }
    const lib = alexa as unknown as SequenciasDaLib
    const resultados = await Promise.allSettled(
      this.#alvos.map(async (echo) => {
        try {
          await this.#tocarNo(lib, echo, frase, som)
        } catch {
          // Uma segunda vez, 1,5 s depois. A Amazon recusa calada rotinas em
          // sequência (a campainha tocando duas vezes seguidas, 2026-10-01:
          // o iPhone tocou e o Echo não).
          await new Promise((esperar) => setTimeout(esperar, 1_500))
          await this.#tocarNo(lib, echo, frase, som)
        }
      }),
    )
    // Um Echo desligado (a TV) não é falha da campainha: os outros tocaram.
    const falhas = resultados.flatMap((resultado) =>
      resultado.status === 'rejected' ? [resultado.reason as Error] : [],
    )
    if (falhas.length === resultados.length) {
      throw new Error(falhas.map((falha) => falha.message).join(' · '))
    }
  }

  #tocarNo(
    lib: SequenciasDaLib,
    echo: Serial,
    frase: string,
    som: string | undefined,
  ): Promise<void> {
    return new Promise<void>((pronto, falhou) => {
      const prazo = setTimeout(() => {
        falhou(new Error(`${echo.accountName}: sem resposta da Amazon`))
      }, PRAZO_POR_ECHO_MS)
      const rotina = rotinaDaCampainha(
        lib.buildSequenceNodeStructure(
          echo.serialNumber,
          [
            ...(som === undefined ? [] : [{ command: 'sound', value: som }]),
            ...partesDaFala(frase).map((parte) => ({
              command: 'speak',
              value: parte,
            })),
          ],
          'SerialNode',
        ),
      )
      lib.sendSequenceCommand(echo.serialNumber, rotina, (erro) => {
        clearTimeout(prazo)
        if (erro) falhou(new Error(`${echo.accountName}: ${erro.message}`))
        else pronto()
      })
    })
  }

  get #arquivo(): string {
    return join(this.#pasta, 'cookie.json')
  }

  #ler(): Record<string, unknown> | undefined {
    try {
      return JSON.parse(readFileSync(this.#arquivo, 'utf8')) as Record<
        string,
        unknown
      >
    } catch {
      return undefined
    }
  }

  #mudar(estado: EstadoDaAlexa): void {
    this.#estado = estado
    this.emit('mudou', this.retrato())
  }
}

/** O teto de uma fala da Alexa por rotina — a lib recusa acima disto. */
const LIMITE_DA_FALA = 250

/**
 * A frase em pedaços de até 250 caracteres, cortados no fim de uma frase ou
 * numa vírgula — falados em sequência na mesma rotina.
 *
 * A do veículo com a consulta da placa passa de 300 (2026-10-02), e a lib
 * (`alexa-remote2`) recusava a rotina inteira: o Echo só apitava.
 */
export function partesDaFala(frase: string, limite = LIMITE_DA_FALA): string[] {
  const pedacos = frase
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+/)
    .flatMap((sentenca) =>
      sentenca.length <= limite ? [sentenca] : sentenca.split(/(?<=,)\s+/),
    )
    .flatMap((pedaco) => {
      // Sem vírgula que salve: corta por palavra.
      if (pedaco.length <= limite) return [pedaco]
      const palavras: string[] = []
      let atual = ''
      for (const palavra of pedaco.split(' ')) {
        if (atual !== '' && atual.length + palavra.length + 1 > limite) {
          palavras.push(atual)
          atual = palavra
        } else {
          atual = atual === '' ? palavra : `${atual} ${palavra}`
        }
      }
      return atual === '' ? palavras : [...palavras, atual]
    })
  const partes: string[] = []
  for (const pedaco of pedacos) {
    const ultima = partes.at(-1)
    if (ultima !== undefined && ultima.length + pedaco.length + 1 <= limite) {
      partes[partes.length - 1] = `${ultima} ${pedaco}`
    } else {
      partes.push(pedaco)
    }
  }
  return partes
}
