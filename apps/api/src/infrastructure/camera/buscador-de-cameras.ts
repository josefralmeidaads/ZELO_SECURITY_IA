import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { Socket } from 'node:net'
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os'

import type { FamiliaDeCamera, FluxoEncontrado } from '@zelo/contracts'

import {
  ehYoosee,
  normalizarMac,
} from '../../domain/services/reconhecer-camera.js'
import { sondarCamera, type Credencial } from './sonda-de-camera.js'

export interface Encontrada {
  readonly ip: string
  /** Os outros endereços do mesmo aparelho (mesmo MAC). */
  readonly ips?: string[]
  readonly mac?: string
  readonly rtsp: boolean
  readonly onvif?: number
  readonly fabricante?: string
  readonly modelo?: string
  readonly pedeSenha: boolean
  readonly yoosee: boolean
  readonly familia?: FamiliaDeCamera
  /** Os vídeos que abriram — só na busca profunda. */
  readonly fluxos?: FluxoEncontrado[]
  readonly motivo?: string
  /** Quanto a câmera leva para responder, medido depois da busca. */
  readonly latenciaMs?: number
}

export interface Busca {
  readonly redes: string[]
  readonly encontradas: Encontrada[]
}

export interface OpcoesDaBusca {
  /**
   * A busca pedida pelo dono: varre também as redes vizinhas (a de cima do
   * roteador, as das câmeras salvas) e **abre o vídeo** de cada câmera. A de
   * rotina, que só confere se alguma mudou de IP, fica na rede do PC.
   */
  readonly profunda?: boolean
  /** Usuário e senha para as que pedem — só nesta busca. */
  readonly credencial?: Credencial
  /** IP → a credencial já salva dele; nunca tentada em outro aparelho. */
  readonly credenciaisSalvas?: ReadonlyMap<string, Credencial>
  /** Prefixos /24 a mais: as redes das câmeras já salvas. */
  readonly redesExtras?: readonly string[]
  /**
   * Os IPs das câmeras salvas: conferidos um a um, com folga. A varredura
   * pela rede de cima perdeu o DVR numa busca e o achou na seguinte
   * (2026-10-05) — o roteador segura parte de 200 conexões de uma vez.
   */
  readonly conhecidos?: readonly string[]
  readonly aoAvancar?: (etapa: string) => void
}

const PORTA_RTSP = 554
/** 5000 é a da Yoosee; 8899, a de muitas chinesas; 80, a do padrão. */
const PORTAS_ONVIF = [5000, 8899, 80] as const
const PRAZO_DA_PORTA_MS = 400
/** Do outro lado do roteador a resposta demora, e a primeira tentativa se perde. */
const PRAZO_DA_PORTA_VIZINHA_MS = 1_500
const PRAZO_DO_MULTICAST_MS = 3_000
const PRAZO_DO_ONVIF_MS = 3_000
/**
 * Conexões abertas ao mesmo tempo na varredura. Eram 200, com quatro portas
 * por endereço — mil conexões em 2 s —, e isso **derrubava a rede do PC**
 * (medido em 2026-10-06, no Wi-Fi de um Tenda): o roteador parava de responder
 * por ~4 s na rede local e por ~40 s na de cima, com buraco de 25 s no vídeo
 * das câmeras e a internet junto. Poucas de cada vez, e uma porta só por
 * endereço na primeira passada (`varrerPortas`).
 */
const CONEXOES_SIMULTANEAS = 16
/** De quantos em quantos endereços a varredura diz onde está. */
const PASSO_DO_AVANCO = 32
/** Aparelhos sondados ao mesmo tempo — cada um abre os vídeos dele em fila. */
const SONDAS_SIMULTANEAS = 6
const SALTOS_DA_ROTA = 3

function privado(ip: string): boolean {
  const [a = 0, b = 0] = ip.split('.').map(Number)
  return (
    a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
  )
}

const prefixoDe = (ip: string): string => ip.split('.').slice(0, 3).join('.')

/**
 * As redes /24 em que o PC está — as privadas (192.168, 10, 172.16–31).
 *
 * O Tailscale (100.64/10) fica de fora: é uma rede de aparelhos, não de
 * câmeras, e varrê-lo seria bater na porta de cada celular do tailnet.
 */
export function redesLocais(
  interfaces: Record<string, NetworkInterfaceInfo[] | undefined>,
): { endereco: string; prefixo: string }[] {
  const redes = new Map<string, string>()
  for (const lista of Object.values(interfaces)) {
    for (const info of lista ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue
      if (!privado(info.address)) continue
      redes.set(prefixoDe(info.address), info.address)
    }
  }
  return [...redes].map(([prefixo, endereco]) => ({ endereco, prefixo }))
}

/** IP → MAC, lido do `arp -a` do Windows (ou do Linux, `? (ip) at mac`). */
export function lerArp(texto: string): Map<string, string> {
  const tabela = new Map<string, string>()
  const linha =
    /(\d{1,3}(?:\.\d{1,3}){3})\)?\s+(?:at\s+)?([0-9a-f]{2}(?:[-:][0-9a-f]{2}){5})/gi
  for (const [, ip, mac] of texto.matchAll(linha)) {
    if (ip === undefined || mac === undefined) continue
    const normal = normalizarMac(mac)
    if (normal === 'ff:ff:ff:ff:ff:ff' || normal.startsWith('01:00:5e'))
      continue
    tabela.set(ip, normal)
  }
  return tabela
}

/** O que o `GetDeviceInformation` do ONVIF diz — ou que ele pediu senha. */
export function lerInformacaoOnvif(xml: string): {
  fabricante?: string
  modelo?: string
  pedeSenha: boolean
} {
  const campo = (nome: string): string | undefined => {
    const valor = new RegExp(`<[^>]*${nome}>([^<]*)<`).exec(xml)?.[1]?.trim()
    return valor === undefined || valor === '' ? undefined : valor
  }
  const fabricante = campo('Manufacturer')
  const modelo = campo('Model')
  return {
    ...(fabricante === undefined ? {} : { fabricante }),
    ...(modelo === undefined ? {} : { modelo }),
    pedeSenha:
      fabricante === undefined &&
      /NotAuthorized|Unauthorized|Sender/i.test(xml),
  }
}

/**
 * Os roteadores **privados** entre o PC e a internet, lidos do `tracert`
 * (Windows) ou do `traceroute`. O CGNAT da operadora (100.64/10) não é
 * privado: fica de fora.
 */
export function lerSaltos(texto: string): string[] {
  const saltos: string[] = []
  for (const linha of texto.split(/\r?\n/)) {
    if (!/^\s*\d+\s/.test(linha)) continue
    for (const [ip] of linha.matchAll(/\d{1,3}(?:\.\d{1,3}){3}/g)) {
      if (privado(ip) && !saltos.includes(ip)) saltos.push(ip)
    }
  }
  return saltos
}

/**
 * Os aparelhos que respondem em mais de um endereço viram **um**: as XM da
 * casa têm dois IPs cada (o do roteador e um fixo), com o mesmo MAC — e a
 * busca listava quatro câmeras onde há duas (2026-10-05).
 *
 * O endereço principal é o que a própria câmera declara no ONVIF; sem isso,
 * o menor. Sem MAC (câmera atrás de outro roteador), cada IP é um aparelho.
 */
export function juntarPorMac<T extends { ip: string; mac?: string }>(
  achadas: readonly T[],
): (T & { ips?: string[] })[] {
  const grupos = new Map<string, T[]>()
  for (const achada of achadas) {
    const chave = achada.mac ?? `ip:${achada.ip}`
    grupos.set(chave, [...(grupos.get(chave) ?? []), achada])
  }
  const juntas: (T & { ips?: string[] })[] = []
  for (const grupo of grupos.values()) {
    const [principal, ...outros] = [...grupo].sort(
      (a, b) => ordemDoIp(a.ip) - ordemDoIp(b.ip),
    )
    if (principal === undefined) continue
    juntas.push({
      ...principal,
      ...(outros.length === 0 ? {} : { ips: outros.map((outro) => outro.ip) }),
    })
  }
  return juntas
}

/**
 * Procura câmeras nas redes do PC, sem saber nada delas antes.
 *
 * Três jeitos, porque cada câmera responde a um:
 *
 * 1. **Descoberta ONVIF** (WS-Discovery, multicast 239.255.255.250:3702) —
 *    a câmera se anuncia. A Yoosee da Entrada não respondeu a isso; as de
 *    marca, sim.
 * 2. **Porta 554 (RTSP) e as do ONVIF** em cada endereço da /24 — acha quem
 *    não se anuncia.
 * 3. **A tabela ARP** — o MAC de cada uma, que é o que a reconhece quando o
 *    IP muda, e o que junta os dois endereços do mesmo aparelho.
 *
 * A busca **profunda** (a que o dono pede) vai além: varre a rede de cima do
 * roteador — onde ficou o DVR Intelbras da casa, em `10.0.0.x` — e as redes
 * das câmeras salvas, e sonda cada aparelho até abrir o vídeo
 * (`sonda-de-camera.ts`).
 *
 * Tudo em redes privadas. A única coisa que aponta para fora é o `tracert`
 * de três saltos que descobre o roteador de cima — e ele morre no terceiro.
 */
export async function buscarCameras(
  opcoes: OpcoesDaBusca = {},
): Promise<Busca> {
  const avancar = opcoes.aoAvancar ?? ((): void => undefined)
  const locais = redesLocais(networkInterfaces())
  const prefixosLocais = locais.map((rede) => rede.prefixo)
  const nomeDasRedes = (prefixos: readonly string[]): string =>
    prefixos.map((prefixo) => `${prefixo}.0/24`).join(' e ')

  avancar(`varrendo ${nomeDasRedes(prefixosLocais)}…`)
  // A descoberta ONVIF é um pacote por rede: pode ir junto com a varredura.
  const anunciando = descobrirPorOnvif(locais.map((rede) => rede.endereco))
  // A rota **antes** da varredura, e não junto: com a rede ocupada o `tracert`
  // não recebia resposta, e a rede de cima (a do DVR) ficava de fora da busca.
  let prefixosVizinhos: string[] = []
  if (opcoes.profunda === true) {
    const saltos = lerSaltos(await tracarRota())
    prefixosVizinhos = [
      ...new Set([...(opcoes.redesExtras ?? []), ...saltos.map(prefixoDe)]),
    ].filter((prefixo) => !prefixosLocais.includes(prefixo))
  }
  const relatar =
    (prefixos: readonly string[], onde: string) =>
    (feitos: number, total: number): void => {
      avancar(
        `varrendo ${nomeDasRedes(prefixos)}${onde} — ${String(feitos)} de ${String(total)} endereços…`,
      )
    }
  // Uma rede de cada vez: as duas juntas dobravam as conexões abertas.
  const portas = await varrerPortas(
    prefixosLocais,
    PRAZO_DA_PORTA_MS,
    relatar(prefixosLocais, ''),
  )
  if (prefixosVizinhos.length > 0) {
    const vizinhas = await varrerPortas(
      prefixosVizinhos,
      PRAZO_DA_PORTA_VIZINHA_MS,
      relatar(prefixosVizinhos, ', do outro lado do roteador'),
    )
    for (const [ip, abertas] of vizinhas) portas.set(ip, abertas)
  }
  const anunciadas = await anunciando
  await Promise.all(
    (opcoes.conhecidos ?? [])
      .filter((ip) => !portas.has(ip))
      .map(async (ip) => {
        const abertas = new Set<number>()
        await Promise.all(
          [PORTA_RTSP, ...PORTAS_ONVIF].map(async (porta) => {
            if (await portaAberta(ip, porta, PRAZO_DA_PORTA_VIZINHA_MS)) {
              abertas.add(porta)
            }
          }),
        )
        if (abertas.size > 0) portas.set(ip, abertas)
      }),
  )
  const arp = lerArp(await lerTabelaArp())

  const candidatos = new Map<string, { rtsp: boolean; onvif?: number }>()
  for (const [ip, abertas] of portas) {
    const onvif = PORTAS_ONVIF.find((porta) => abertas.has(porta))
    if (!abertas.has(PORTA_RTSP) && onvif === undefined) continue
    // Só a 80 aberta é roteador, impressora, TV — não câmera.
    if (!abertas.has(PORTA_RTSP) && onvif === 80) continue
    candidatos.set(ip, {
      rtsp: abertas.has(PORTA_RTSP),
      ...(onvif === undefined ? {} : { onvif }),
    })
  }
  for (const [ip, porta] of anunciadas) {
    const atual = candidatos.get(ip)
    candidatos.set(ip, { rtsp: atual?.rtsp ?? false, onvif: porta })
  }

  avancar(
    `${String(candidatos.size)} ${candidatos.size === 1 ? 'endereço' : 'endereços'} com cara de câmera — perguntando quem são…`,
  )
  const vistas = await Promise.all(
    [...candidatos].map(async ([ip, { rtsp, onvif }]): Promise<Encontrada> => {
      const informacao =
        onvif === undefined
          ? { pedeSenha: false }
          : await informacaoOnvif(ip, onvif)
      const mac = arp.get(ip)
      return {
        ip,
        rtsp,
        ...(mac === undefined ? {} : { mac }),
        ...(onvif === undefined ? {} : { onvif }),
        ...informacao,
        yoosee: ehYoosee(mac),
      }
    }),
  )

  // Um aparelho, uma linha (e uma sonda): o menor IP de cada MAC.
  let encontradas: Encontrada[] = juntarPorMac(vistas)
  if (opcoes.profunda === true) {
    const total = encontradas.length
    let prontas = 0
    const relatar = (): void => {
      avancar(
        `abrindo o vídeo de ${String(total)} ${total === 1 ? 'câmera' : 'câmeras'} — ${String(prontas)} de ${String(total)}…`,
      )
    }
    if (total > 0) relatar()
    encontradas = await emFila(
      encontradas,
      SONDAS_SIMULTANEAS,
      async (vista): Promise<Encontrada> => {
        const sondagem = await sondarCamera(
          vista,
          opcoes.credencial ?? credencialSalva(vista, opcoes.credenciaisSalvas),
        )
        prontas += 1
        relatar()
        // A câmera diz qual dos endereços dela é o principal.
        const todos = [vista.ip, ...(vista.ips ?? [])]
        const principal =
          sondagem.ipDeclarado !== undefined &&
          todos.includes(sondagem.ipDeclarado)
            ? sondagem.ipDeclarado
            : vista.ip
        const outros = todos.filter((ip) => ip !== principal)
        const { ips: _ips, ...resto } = vista
        return {
          ...resto,
          ip: principal,
          ...(outros.length === 0 ? {} : { ips: outros }),
          familia: sondagem.familia,
          fluxos: sondagem.fluxos,
          ...(sondagem.motivo === undefined ? {} : { motivo: sondagem.motivo }),
        }
      },
    )
  }
  encontradas.sort((a, b) => ordemDoIp(a.ip) - ordemDoIp(b.ip))
  return {
    redes: [...prefixosLocais, ...prefixosVizinhos].map(
      (prefixo) => `${prefixo}.0/24`,
    ),
    encontradas,
  }
}

/** A senha salva de um aparelho vale para ele — em qualquer dos IPs dele. */
function credencialSalva(
  vista: { ip: string; ips?: string[] },
  salvas: ReadonlyMap<string, Credencial> | undefined,
): Credencial | undefined {
  for (const ip of [vista.ip, ...(vista.ips ?? [])]) {
    const salva = salvas?.get(ip)
    if (salva !== undefined) return salva
  }
  return undefined
}

/** `tarefa` em cada item, no máximo `juntas` ao mesmo tempo, na ordem. */
async function emFila<T, R>(
  itens: readonly T[],
  juntas: number,
  tarefa: (item: T) => Promise<R>,
): Promise<R[]> {
  const feitos: R[] = []
  let proximo = 0
  const trabalhador = async (): Promise<void> => {
    for (;;) {
      const indice = proximo
      proximo += 1
      const item = itens[indice]
      if (item === undefined) return
      feitos[indice] = await tarefa(item)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(juntas, itens.length) }, () => trabalhador()),
  )
  return feitos
}

/** A rota até fora, só os primeiros saltos — é neles que estão os roteadores. */
function tracarRota(): Promise<string> {
  const saltos = String(SALTOS_DA_ROTA)
  const [comando, argumentos]: [string, string[]] =
    process.platform === 'win32'
      ? ['tracert', ['-d', '-h', saltos, '-w', '400', '1.1.1.1']]
      : ['traceroute', ['-n', '-m', saltos, '-w', '1', '-q', '1', '1.1.1.1']]
  return new Promise((responder) => {
    execFile(
      comando,
      argumentos,
      { timeout: 8_000, windowsHide: true },
      (_erro, saida) => {
        responder(saida)
      },
    )
  })
}

function ordemDoIp(ip: string): number {
  return ip.split('.').reduce((soma, parte) => soma * 256 + Number(parte), 0)
}

/** IP → porta do serviço ONVIF, de quem respondeu à sonda. */
async function descobrirPorOnvif(
  enderecos: readonly string[],
): Promise<Map<string, number>> {
  const achadas = new Map<string, number>()
  await Promise.all(
    enderecos.map(
      (endereco) =>
        new Promise<void>((pronto) => {
          const socket = createSocket({ type: 'udp4', reuseAddr: true })
          const terminar = (): void => {
            socket.close()
            pronto()
          }
          socket.on('error', terminar)
          socket.on('message', (mensagem, origem) => {
            const xaddr = /XAddrs>\s*([^<\s]+)/.exec(mensagem.toString())?.[1]
            const porta =
              xaddr === undefined ? 80 : Number(new URL(xaddr).port || 80)
            achadas.set(origem.address, porta)
          })
          socket.bind(0, endereco, () => {
            const sonda = Buffer.from(sondaWsDiscovery())
            socket.send(sonda, 3702, '239.255.255.250')
            setTimeout(terminar, PRAZO_DO_MULTICAST_MS)
          })
        }),
    ),
  )
  return achadas
}

function sondaWsDiscovery(): string {
  return `<?xml version="1.0" encoding="UTF-8"?><e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl"><e:Header><w:MessageID>uuid:${randomUUID()}</w:MessageID><w:To e:mustUnderstand="true">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To><w:Action e:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header><e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>`
}

const enderecosDe = (prefixos: readonly string[]): string[] =>
  prefixos.flatMap((prefixo) =>
    Array.from({ length: 254 }, (_, host) => `${prefixo}.${String(host + 1)}`),
  )

/**
 * IP → portas abertas, nas /24 dadas — **em duas passadas**, para não pesar.
 *
 * 1. Só a 554 em cada endereço, poucas de cada vez. Quem respondeu (aberta ou
 *    recusando a conexão) está vivo; o resto da /24 é endereço vazio.
 * 2. As portas do ONVIF, só nos vivos.
 *
 * São ~250 conexões em vez de mil, e 16 juntas em vez de 200. O que se perde:
 * um aparelho que descarta a 554 calado e só tem ONVIF — na rede do PC a
 * descoberta ONVIF (multicast) ainda o acha.
 */
async function varrerPortas(
  prefixos: readonly string[],
  prazoMs = PRAZO_DA_PORTA_MS,
  aoAvancar?: (feitos: number, total: number) => void,
): Promise<Map<string, Set<number>>> {
  const abertas = new Map<string, Set<number>>()
  const enderecos = enderecosDe(prefixos)
  const vivos: string[] = []
  let feitos = 0
  await emFila(enderecos, CONEXOES_SIMULTANEAS, async (ip) => {
    const resposta = await baterNaPorta(ip, PORTA_RTSP, prazoMs)
    feitos += 1
    if (feitos % PASSO_DO_AVANCO === 0) aoAvancar?.(feitos, enderecos.length)
    if (resposta === 'muda') return
    vivos.push(ip)
    if (resposta === 'aberta') abertas.set(ip, new Set([PORTA_RTSP]))
  })
  const alvos = vivos.flatMap((ip) =>
    PORTAS_ONVIF.map((porta) => [ip, porta] as const),
  )
  await emFila(alvos, CONEXOES_SIMULTANEAS, async ([ip, porta]) => {
    if (await portaAberta(ip, porta, prazoMs)) {
      const conjunto = abertas.get(ip) ?? new Set<number>()
      conjunto.add(porta)
      abertas.set(ip, conjunto)
    }
  })
  return abertas
}

/**
 * Os endereços de **uma** rede com a porta aberta — a procura de uma câmera
 * que mudou de IP (`reencontrar-camera.ts`). Uma conexão por endereço, no
 * mesmo ritmo da busca.
 */
export async function enderecosComAPorta(
  prefixo: string,
  porta: number,
  aoAvancar?: (feitos: number, total: number) => void,
): Promise<string[]> {
  const local = redesLocais(networkInterfaces()).some(
    (rede) => rede.prefixo === prefixo,
  )
  const prazoMs = local ? PRAZO_DA_PORTA_MS : PRAZO_DA_PORTA_VIZINHA_MS
  const enderecos = enderecosDe([prefixo])
  const abertos: string[] = []
  let feitos = 0
  await emFila(enderecos, CONEXOES_SIMULTANEAS, async (ip) => {
    if (await portaAberta(ip, porta, prazoMs)) abertos.push(ip)
    feitos += 1
    if (feitos % PASSO_DO_AVANCO === 0) aoAvancar?.(feitos, enderecos.length)
  })
  return abertos.sort((a, b) => ordemDoIp(a) - ordemDoIp(b))
}

/**
 * Este endereço ainda responde nesta porta? Duas tentativas, com folga: do
 * outro lado do roteador a primeira se perde. É a conferência de rotina das
 * câmeras salvas — uma conexão por câmera, no lugar da varredura da /24 que
 * rodava a cada 10 minutos.
 */
export async function enderecoResponde(
  ip: string,
  porta: number,
): Promise<boolean> {
  for (let tentativa = 0; tentativa < 2; tentativa += 1) {
    if (await portaAberta(ip, porta, PRAZO_DA_PORTA_VIZINHA_MS)) return true
  }
  return false
}

/** IP → MAC, do que o PC já sabe (a tabela ARP) — não manda nada à rede. */
export async function tabelaArp(): Promise<Map<string, string>> {
  return lerArp(await lerTabelaArp())
}

/** `aberta`, `recusada` (há um aparelho ali, sem a porta) ou `muda`. */
function baterNaPorta(
  ip: string,
  porta: number,
  prazoMs = PRAZO_DA_PORTA_MS,
): Promise<'aberta' | 'recusada' | 'muda'> {
  return new Promise((responder) => {
    const socket = new Socket()
    const fim = (resposta: 'aberta' | 'recusada' | 'muda'): void => {
      socket.destroy()
      responder(resposta)
    }
    socket.setTimeout(prazoMs)
    socket.once('connect', () => {
      fim('aberta')
    })
    socket.once('timeout', () => {
      fim('muda')
    })
    socket.once('error', (erro: NodeJS.ErrnoException) => {
      fim(erro.code === 'ECONNREFUSED' ? 'recusada' : 'muda')
    })
    socket.connect(porta, ip)
  })
}

async function portaAberta(
  ip: string,
  porta: number,
  prazoMs = PRAZO_DA_PORTA_MS,
): Promise<boolean> {
  return (await baterNaPorta(ip, porta, prazoMs)) === 'aberta'
}

/** Fabricante e modelo pelo ONVIF, sem senha — muitas respondem assim. */
async function informacaoOnvif(
  ip: string,
  porta: number,
): Promise<ReturnType<typeof lerInformacaoOnvif>> {
  try {
    const resposta = await fetch(
      `http://${ip}:${String(porta)}/onvif/device_service`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/soap+xml; charset=utf-8' },
        body: '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><GetDeviceInformation xmlns="http://www.onvif.org/ver10/device/wsdl"/></s:Body></s:Envelope>',
        signal: AbortSignal.timeout(PRAZO_DO_ONVIF_MS),
      },
    )
    const corpo = await resposta.text()
    const lida = lerInformacaoOnvif(corpo)
    return resposta.status === 401 ? { ...lida, pedeSenha: true } : lida
  } catch {
    return { pedeSenha: false }
  }
}

function lerTabelaArp(): Promise<string> {
  return new Promise((responder) => {
    execFile('arp', ['-a'], { timeout: 5_000 }, (_erro, saida) => {
      responder(saida)
    })
  })
}
