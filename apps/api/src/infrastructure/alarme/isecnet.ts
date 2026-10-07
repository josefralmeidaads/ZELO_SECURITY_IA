/**
 * Os quadros do ISECNet v1 (ISECMobile), o protocolo das centrais Intelbras
 * AMT 2018, ANM 24 Net e parentes — só a montagem e a leitura dos bytes, sem
 * rede. A Intelbras não publica o protocolo: o que está aqui veio dos
 * projetos abertos que o levantaram (thspinto/isecnet-go,
 * andregoncalvespires/intelbras_alarm, bobaoapae/guardian-api-intelbras) e
 * foi conferido contra a central do MR Despachante em 2026-10-07 — uma
 * ANM 24 Net G2 (modelo `0x25`), lida pelo Cloud em ~115 ms.
 *
 *     [nº de bytes] [0xE9] [0x21] [senha em ASCII] [comando…] [0x21] [conferência]
 *
 * `nº de bytes` conta de `0xE9` ao último `0x21`. A conferência é o XOR de
 * tudo antes dela, invertido. A senha vai em **cada** quadro: não há sessão.
 *
 * Não cobre a AMT 8000 (ISECNet v2, outro servidor) nem a AMT 4010, que
 * guarda o estado noutra posição — entram quando houver uma para conferir.
 */
import type { EstadoDaCentral } from '../../domain/ports/central-de-alarme.js'

const DELIMITADOR = 0x21
const ISEC = 0xe9

export const COMANDO = {
  armar: 0x41,
  /** Anular setores ("bypass"): o byte e o mapa de bits de todos os setores. */
  anular: 0x42,
  desarmar: 0x44,
  estado: 0x5a,
} as const

/** O que o servidor do Cloud responde ao pedido de falar com a central. */
const CONEXAO_ACEITA = new Set([0xfe, 0x45, 0x47, 0xe6])
/** Aceita, e seguem três letras com a versão do módulo de rede. */
export const CONEXAO_COM_VERSAO = 0xe6
const CENTRAL_DESCONECTADA = 0xe4
const CENTRAL_OCUPADA = 0xe8

const ACEITO = 0xfe

export function conferencia(bytes: Iterable<number>): number {
  let xor = 0
  for (const byte of bytes) xor ^= byte
  return xor ^ 0xff
}

function comConferencia(bytes: readonly number[]): Buffer {
  return Buffer.from([...bytes, conferencia(bytes)])
}

/** `54:BA:D9:…` ou `54-BA-D9-…` em seis bytes. Lança se não for um MAC. */
export function bytesDoMac(mac: string): number[] {
  const limpo = mac.trim().replace(/[:-]/g, '')
  if (!/^[0-9a-f]{12}$/i.test(limpo)) {
    throw new Error('ALARME_MAC não é um MAC (12 dígitos hexadecimais).')
  }
  return (limpo.match(/../g) ?? []).map((par) => Number.parseInt(par, 16))
}

/**
 * O primeiro quadro da conversa com o Cloud: pede o byte com que o pedido de
 * conexão vai embaralhado. A resposta é um quadro de um byte só.
 */
export function pedidoDoByte(): Buffer {
  return comConferencia([0x01, 0xfb])
}

export type CanalDaCentral = 'ethernet' | 'chip'

/**
 * Pede ao Cloud a central de MAC `mac`. `cliente` são os oito bytes que
 * dizem quem pede (no app, o id do aparelho). O quadro inteiro vai
 * embaralhado com o `byte` que o servidor acabou de dar — só este quadro.
 */
export function pedidoDeConexao(
  mac: string,
  byte: number,
  canal: CanalDaCentral,
  cliente: readonly number[],
): Buffer {
  const quadro = comConferencia([
    18,
    0xe5,
    // Quem pede é o aplicativo novo da fabricante (o Guardian).
    5,
    ...cliente,
    ...bytesDoMac(mac),
    0,
    canal === 'ethernet' ? 0x45 : 0x47,
  ])
  return Buffer.from(quadro.map((valor) => valor ^ byte))
}

export function respostaDaConexao(
  codigo: number,
): 'aceita' | 'central_desconectada' | 'central_ocupada' | 'desconhecida' {
  if (CONEXAO_ACEITA.has(codigo)) return 'aceita'
  if (codigo === CENTRAL_DESCONECTADA) return 'central_desconectada'
  if (codigo === CENTRAL_OCUPADA) return 'central_ocupada'
  return 'desconhecida'
}

/** Um comando para a central, com a senha dentro. */
export function quadroDeComando(
  senha: string,
  comando: readonly number[],
): Buffer {
  if (!/^\d{4,6}$/.test(senha)) {
    throw new Error('ALARME_SENHA tem de ter de 4 a 6 dígitos.')
  }
  const corpo = [
    ISEC,
    DELIMITADOR,
    ...Buffer.from(senha, 'ascii'),
    ...comando,
    DELIMITADOR,
  ]
  return comConferencia([corpo.length, ...corpo])
}

/** Quantos bytes o quadro que começa em `primeiro` tem, contando com ele. */
export function tamanhoDoQuadro(primeiro: number): number {
  return primeiro + 2
}

export type RespostaDaCentral =
  | { readonly tipo: 'aceito' }
  | { readonly tipo: 'recusado'; readonly codigo: number }
  | { readonly tipo: 'estado'; readonly estado: EstadoLido }
  /**
   * Quadro inteiro e de outra conversa: a sobra de uma sessão do app do dono
   * (`0xE7`, o protocolo antigo de nomes e eventos), que a central entrega a
   * quem estiver ligado. Visto em 2026-10-07, à frente do estado. Pula-se.
   */
  | { readonly tipo: 'alheio' }
  /** Conferência errada ou quadro curto demais para dizer alguma coisa. */
  | { readonly tipo: 'invalido' }

export interface EstadoLido extends EstadoDaCentral {
  /** O byte de modelo: `0x25` é a ANM 24 Net G2, `0x1E` a AMT 2018 E/EG. */
  readonly modelo: number
}

/**
 * Quantos bytes de setores o modelo tem — oito setores por byte. A ANM 24 Net
 * (`0x24`, e a G2 `0x25`) tem 24 setores; a AMT 1000 Smart (`0x36`), 36; as
 * AMT 2018, 48.
 */
function bytesDeSetores(modelo: number): number {
  if (modelo === 0x24 || modelo === 0x25) return 3
  if (modelo === 0x36) return 5
  return 6
}

/** Os setores marcados num mapa de bits: o bit 0 do primeiro byte é o setor 1. */
function setoresDoMapa(mapa: Uint8Array): number[] {
  const setores: number[] = []
  mapa.forEach((byte, posicao) => {
    for (let bit = 0; bit < 8; bit += 1) {
      if ((byte & (1 << bit)) !== 0) setores.push(posicao * 8 + bit + 1)
    }
  })
  return setores
}

/**
 * O comando de anular: o byte e o mapa **inteiro** — setor fora da lista
 * volta a valer. Setor que o modelo não tem fica de fora.
 */
export function comandoDeAnular(
  modelo: number,
  setores: readonly number[],
): number[] {
  const mapa = new Array<number>(bytesDeSetores(modelo)).fill(0)
  for (const setor of setores) {
    const posicao = Math.floor((setor - 1) / 8)
    const byte = mapa[posicao]
    if (setor >= 1 && byte !== undefined) {
      mapa[posicao] = byte | (1 << ((setor - 1) % 8))
    }
  }
  return [COMANDO.anular, ...mapa]
}

/**
 * Onde cada coisa está, contando depois do `0xE9`: os setores abertos vêm
 * primeiro (conferido na central do MR Despachante, com o setor 1 abrindo e
 * fechando), os anulados começam no 12, e depois o modelo, as partições e a
 * central.
 */
const POSICAO_DOS_ABERTOS = 0
const POSICAO_DOS_ANULADOS = 12
const POSICAO_DO_MODELO = 18
const POSICAO_DAS_PARTICOES = 21
const POSICAO_DA_CENTRAL = 22
const CENTRAL_ARMADA = 0b0000_1000

/**
 * Lê um quadro inteiro vindo da central: a resposta curta a um comando
 * (aceito, ou o código da recusa) ou o estado.
 */
export function interpretarQuadro(quadro: Buffer): RespostaDaCentral {
  const tamanho = quadro[0]
  if (tamanho === undefined || quadro.length < tamanhoDoQuadro(tamanho)) {
    return { tipo: 'invalido' }
  }
  const semConferencia = quadro.subarray(0, tamanho + 1)
  if (conferencia(semConferencia) !== quadro[tamanho + 1]) {
    return { tipo: 'invalido' }
  }
  if (quadro[1] !== ISEC) return { tipo: 'alheio' }
  // Depois do tamanho e do `0xE9`.
  const conteudo = semConferencia.subarray(2)

  if (conteudo.length === 1) {
    const codigo = conteudo[0] ?? 0
    return codigo === ACEITO ? { tipo: 'aceito' } : { tipo: 'recusado', codigo }
  }

  const particoes = conteudo[POSICAO_DAS_PARTICOES]
  const central = conteudo[POSICAO_DA_CENTRAL]
  const modelo = conteudo[POSICAO_DO_MODELO]
  if (
    particoes === undefined ||
    central === undefined ||
    modelo === undefined
  ) {
    return { tipo: 'invalido' }
  }
  const bytes = bytesDeSetores(modelo)
  return {
    tipo: 'estado',
    estado: {
      modelo,
      setoresAbertos: setoresDoMapa(
        conteudo.subarray(POSICAO_DOS_ABERTOS, POSICAO_DOS_ABERTOS + bytes),
      ),
      setoresAnulados: setoresDoMapa(
        conteudo.subarray(POSICAO_DOS_ANULADOS, POSICAO_DOS_ANULADOS + bytes),
      ),
      // O bit da central, ou o de qualquer partição. Na ANM 24 Net G2 é o
      // das partições que acende (`0x03` armada, conferido em 2026-10-07) e
      // o da central fica em zero; nas AMT 2018 os projetos abertos leem o
      // da central.
      armada: (central & CENTRAL_ARMADA) !== 0 || (particoes & 0x0f) !== 0,
    },
  }
}
