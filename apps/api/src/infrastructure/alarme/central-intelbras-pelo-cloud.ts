import { Socket } from 'node:net'

import {
  CentralRecusouOComando,
  type MotivoDaRecusa,
} from '../../domain/errors/central-recusou-o-comando.js'
import {
  CentralDeAlarmeForaDeAlcance,
  type CentralDeAlarme,
  type ConversaComACentral,
  type EstadoDaCentral,
} from '../../domain/ports/central-de-alarme.js'
import {
  COMANDO,
  CONEXAO_COM_VERSAO,
  bytesDoMac,
  comandoDeAnular,
  interpretarQuadro,
  pedidoDeConexao,
  pedidoDoByte,
  quadroDeComando,
  respostaDaConexao,
  tamanhoDoQuadro,
  type CanalDaCentral,
  type EstadoLido,
} from './isecnet.js'

export interface OpcoesDaCentralIntelbras {
  /** O MAC da central, como o app mostra. */
  readonly mac: string
  /** A senha de usuário, de 4 a 6 dígitos. Nunca vai ao registro. */
  readonly senha: string
  readonly host?: string
  readonly porta?: number
  /** Quanto esperar por cada resposta. */
  readonly prazoMs?: number
  /** Para onde vai o que a central respondeu — sem a senha, sempre. */
  readonly registrar?: (mensagem: string) => void
}

/** O servidor por onde o app da Intelbras fala com as centrais ISECNet v1. */
const HOST = 'amt.intelbras.com.br'
const PORTA = 9015
const PRAZO_MS = 6_000
const PRAZO_DA_VERSAO_MS = 500
/** Quem pede, para o servidor: oito bytes fixos — "ZELO" e um número. */
const CLIENTE = [0x5a, 0x45, 0x4c, 0x4f, 0x00, 0x00, 0x00, 0x01] as const
const CANAIS: readonly CanalDaCentral[] = ['ethernet', 'chip']
/** Quantos quadros de outra conversa se pulam à espera da resposta. */
const SOBRAS_TOLERADAS = 8

const RECUSAS: Readonly<Record<number, MotivoDaRecusa>> = {
  0xe1: 'senha_incorreta',
  0xe4: 'setores_abertos',
  0xe6: 'sem_permissao_de_anular',
  0xe7: 'sem_permissao',
}

class PrazoEsgotado extends Error {}

/**
 * O socket com o que chegou e ainda não foi lido. As respostas vêm em
 * pedaços do tamanho que a rede quiser: quem lê pede **quantos bytes**.
 */
class Linha {
  readonly #socket: Socket
  #chegou = Buffer.alloc(0)
  #fim: Error | undefined
  #espera:
    | {
        quantos: number
        entregar: (bytes: Buffer) => void
        falhar: (erro: Error) => void
        relogio: NodeJS.Timeout
      }
    | undefined

  private constructor(socket: Socket) {
    this.#socket = socket
    socket.on('data', (dados: Buffer) => {
      this.#chegou = Buffer.concat([this.#chegou, dados])
      this.#servir()
    })
    const acabar = (erro: Error): void => {
      this.#fim ??= erro
      this.#servir()
    }
    socket.on('error', acabar)
    socket.on('close', () => {
      acabar(new Error('a conexão com o Cloud fechou'))
    })
  }

  static abrir(host: string, porta: number, prazoMs: number): Promise<Linha> {
    return new Promise((pronta, falhar) => {
      const socket = new Socket()
      const relogio = setTimeout(() => {
        socket.destroy()
        falhar(new PrazoEsgotado('o Cloud não atendeu'))
      }, prazoMs)
      socket.once('error', (erro) => {
        clearTimeout(relogio)
        falhar(erro)
      })
      socket.once('connect', () => {
        clearTimeout(relogio)
        socket.removeAllListeners('error')
        pronta(new Linha(socket))
      })
      socket.connect(porta, host)
    })
  }

  enviar(bytes: Buffer): void {
    this.#socket.write(bytes)
  }

  ler(quantos: number, prazoMs: number): Promise<Buffer> {
    return new Promise((entregar, falhar) => {
      const relogio = setTimeout(() => {
        this.#espera = undefined
        falhar(new PrazoEsgotado('a central não respondeu a tempo'))
      }, prazoMs)
      this.#espera = { quantos, entregar, falhar, relogio }
      this.#servir()
    })
  }

  /** Um quadro inteiro: o byte do tamanho, o corpo e a conferência. */
  async lerQuadro(prazoMs: number): Promise<Buffer> {
    const primeiro = await this.ler(1, prazoMs)
    const resto = await this.ler(tamanhoDoQuadro(primeiro[0] ?? 0) - 1, prazoMs)
    return Buffer.concat([primeiro, resto])
  }

  fechar(): void {
    this.#socket.destroy()
  }

  #servir(): void {
    const espera = this.#espera
    if (espera === undefined) return
    if (this.#chegou.length >= espera.quantos) {
      const bytes = this.#chegou.subarray(0, espera.quantos)
      this.#chegou = this.#chegou.subarray(espera.quantos)
      this.#espera = undefined
      clearTimeout(espera.relogio)
      espera.entregar(bytes)
      return
    }
    if (this.#fim !== undefined) {
      this.#espera = undefined
      clearTimeout(espera.relogio)
      espera.falhar(this.#fim)
    }
  }
}

function hex(bytes: Buffer): string {
  return bytes.toString('hex').replace(/../g, '$& ').trimEnd()
}

/**
 * A central Intelbras pelo **Cloud da fabricante** — o mesmo caminho do app
 * no celular do dono (2026-10-07, a ANM 24 Net G2 do MR Despachante).
 *
 * Pelo Cloud e não pela rede local porque a central não atende comando na
 * porta dela: sondada a 3 ms de distância, aceitou a conexão e ficou muda aos
 * dois protocolos. O que sai da máquina é o que o app já manda — o MAC e a
 * senha da central, para o servidor de quem a fabricou.
 *
 * **Uma conexão por conversa, e nenhuma entre elas.** O servidor entrega a
 * central a um aparelho por vez: conexão de pé aqui é o app do dono dizendo
 * "central ocupada". As conversas entram em fila pelo mesmo motivo.
 */
export class CentralIntelbrasPeloCloud implements CentralDeAlarme {
  readonly #mac: string
  readonly #senha: string
  readonly #host: string
  readonly #porta: number
  readonly #prazoMs: number
  readonly #registrar: (mensagem: string) => void
  #fila: Promise<unknown> = Promise.resolve()
  /** O último estado que foi ao registro: igual ao de antes não se repete. */
  #registrado = ''

  constructor({
    mac,
    senha,
    host = HOST,
    porta = PORTA,
    prazoMs = PRAZO_MS,
    registrar = () => undefined,
  }: OpcoesDaCentralIntelbras) {
    // Os dois lançam com o nome da variável: melhor no boot que no clique.
    bytesDoMac(mac)
    quadroDeComando(senha, [COMANDO.estado])
    this.#mac = mac
    this.#senha = senha
    this.#host = host
    this.#porta = porta
    this.#prazoMs = prazoMs
    this.#registrar = registrar
  }

  conversar<T>(
    conversa: (central: ConversaComACentral) => Promise<T>,
  ): Promise<T> {
    const vez = this.#fila.then(() => this.#conversar(conversa))
    this.#fila = vez.catch(() => undefined)
    return vez
  }

  async #conversar<T>(
    conversa: (central: ConversaComACentral) => Promise<T>,
  ): Promise<T> {
    let linha: Linha | undefined
    try {
      linha = await Linha.abrir(this.#host, this.#porta, this.#prazoMs)
      await this.#pedirACentral(linha)
      const aberta = linha
      // O mapa de setores do "anular" tem o tamanho do modelo, que só a
      // leitura do estado diz.
      let modelo: number | undefined
      const ler = async (): Promise<EstadoDaCentral> => {
        const lido = await this.#ler(aberta)
        modelo = lido.modelo
        return {
          armada: lido.armada,
          setoresAbertos: lido.setoresAbertos,
          setoresAnulados: lido.setoresAnulados,
        }
      }
      return await conversa({
        ler,
        armar: () => this.#comandar(aberta, [COMANDO.armar]),
        desarmar: () => this.#comandar(aberta, [COMANDO.desarmar]),
        anular: async (setores) => {
          if (modelo === undefined) await ler()
          await this.#comandar(aberta, comandoDeAnular(modelo ?? 0, setores))
        },
      })
    } catch (erro) {
      if (
        erro instanceof CentralDeAlarmeForaDeAlcance ||
        erro instanceof CentralRecusouOComando
      ) {
        throw erro
      }
      // Erro de regra (a central não confirmou) passa como veio; o resto é
      // rede: sem internet, DNS, conexão caída, silêncio.
      if (!(erro instanceof PrazoEsgotado) && !ehErroDeRede(erro)) throw erro
      throw new CentralDeAlarmeForaDeAlcance('sem_resposta', erro)
    } finally {
      linha?.fechar()
    }
  }

  /** O aperto de mão com o Cloud: o byte, e o pedido da central pelo MAC. */
  async #pedirACentral(linha: Linha): Promise<void> {
    linha.enviar(pedidoDoByte())
    const byte = (await linha.lerQuadro(this.#prazoMs))[1] ?? 0

    for (const canal of CANAIS) {
      linha.enviar(pedidoDeConexao(this.#mac, byte, canal, CLIENTE))
      const codigo = (await linha.ler(1, this.#prazoMs))[0] ?? 0
      const resposta = respostaDaConexao(codigo)
      if (resposta === 'aceita') {
        if (codigo === CONEXAO_COM_VERSAO) await this.#descartarVersao(linha)
        return
      }
      if (resposta === 'central_ocupada') {
        throw new CentralDeAlarmeForaDeAlcance('central_ocupada')
      }
      if (resposta === 'desconhecida') {
        this.#registrar(
          `alarme: o Cloud respondeu 0x${codigo.toString(16)} ao pedido da central`,
        )
        throw new CentralDeAlarmeForaDeAlcance('sem_resposta')
      }
      // Desconectada por este canal: a central pode estar no chip do celular.
    }
    throw new CentralDeAlarmeForaDeAlcance('central_desconectada')
  }

  /** As três letras da versão do módulo de rede — ninguém aqui as usa. */
  async #descartarVersao(linha: Linha): Promise<void> {
    try {
      await linha.ler(3, PRAZO_DA_VERSAO_MS)
    } catch (erro) {
      // Vieram menos de três: a conversa segue do mesmo jeito.
      if (!(erro instanceof PrazoEsgotado)) throw erro
    }
  }

  async #ler(linha: Linha): Promise<EstadoLido> {
    linha.enviar(quadroDeComando(this.#senha, [COMANDO.estado]))
    for (let sobras = 0; ; sobras += 1) {
      const quadro = await linha.lerQuadro(this.#prazoMs)
      const resposta = interpretarQuadro(quadro)
      // O "aceito" de um comando que chegou atrasado, ou a sobra de outra
      // conversa: o estado vem depois.
      if (
        (resposta.tipo === 'aceito' || resposta.tipo === 'alheio') &&
        sobras < SOBRAS_TOLERADAS
      ) {
        continue
      }
      if (resposta.tipo === 'recusado') throw this.#recusa(resposta.codigo)
      if (resposta.tipo !== 'estado') {
        this.#registrar(`alarme: resposta que não entendi: ${hex(quadro)}`)
        throw new CentralDeAlarmeForaDeAlcance('sem_resposta')
      }
      // A vigia do armar forçado lê dezenas de vezes: só o que mudou vai ao
      // registro.
      const bytes = hex(quadro)
      if (bytes !== this.#registrado) {
        this.#registrado = bytes
        this.#registrar(
          `alarme: a central (modelo 0x${resposta.estado.modelo.toString(16)}) diz ${resposta.estado.armada ? 'armada' : 'desarmada'} — ${bytes}`,
        )
      }
      return resposta.estado
    }
  }

  async #comandar(linha: Linha, comando: readonly number[]): Promise<void> {
    // Só os bytes do comando: a senha entra no quadro, não no registro.
    this.#registrar(`alarme: comando ${hex(Buffer.from(comando))}`)
    linha.enviar(quadroDeComando(this.#senha, comando))
    for (let sobras = 0; sobras <= SOBRAS_TOLERADAS; sobras += 1) {
      let quadro: Buffer
      try {
        quadro = await linha.lerQuadro(this.#prazoMs)
      } catch (erro) {
        // Calada depois do comando não é recusa: a central pode estar
        // contando o tempo de saída. Quem decide é a leitura que vem a seguir.
        if (erro instanceof PrazoEsgotado) return
        throw erro
      }
      const resposta = interpretarQuadro(quadro)
      if (resposta.tipo === 'recusado') throw this.#recusa(resposta.codigo)
      // Aceito, ou já o estado novo: a leitura seguinte confirma.
      if (resposta.tipo !== 'alheio') return
    }
  }

  #recusa(codigo: number): CentralRecusouOComando {
    this.#registrar(`alarme: a central recusou com 0x${codigo.toString(16)}`)
    return new CentralRecusouOComando(RECUSAS[codigo] ?? 'outro', codigo)
  }
}

/** Erro do `net` do Node (`ECONNRESET`, `ENOTFOUND`…) ou conexão que fechou. */
function ehErroDeRede(erro: unknown): boolean {
  if (!(erro instanceof Error)) return false
  return (
    typeof (erro as NodeJS.ErrnoException).code === 'string' ||
    erro.message === 'a conexão com o Cloud fechou'
  )
}

/**
 * A central configurada no `.env`, ou `undefined` sem `ALARME_MAC` e
 * `ALARME_SENHA`. Valor torto não derruba o Zelo: avisa e segue sem alarme —
 * as câmeras não ficam de fora por um MAC digitado errado.
 */
export function centralDoAmbiente(
  ambiente: {
    readonly ALARME_MAC?: string | undefined
    readonly ALARME_SENHA?: string | undefined
  },
  registrar: (mensagem: string) => void,
): CentralDeAlarme | undefined {
  const mac = ambiente.ALARME_MAC?.trim() ?? ''
  const senha = ambiente.ALARME_SENHA?.trim() ?? ''
  if (mac === '' || senha === '') return undefined
  try {
    return new CentralIntelbrasPeloCloud({ mac, senha, registrar })
  } catch (erro) {
    registrar(
      `alarme desligado: ${erro instanceof Error ? erro.message : 'configuração inválida'}`,
    )
    return undefined
  }
}
