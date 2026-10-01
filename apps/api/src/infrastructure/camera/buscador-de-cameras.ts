import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { Socket } from 'node:net'
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os'

import {
  ehYoosee,
  normalizarMac,
} from '../../domain/services/reconhecer-camera.js'

export interface Encontrada {
  readonly ip: string
  readonly mac?: string
  readonly rtsp: boolean
  readonly onvif?: number
  readonly fabricante?: string
  readonly modelo?: string
  readonly pedeSenha: boolean
  readonly yoosee: boolean
}

export interface Busca {
  readonly redes: string[]
  readonly encontradas: Encontrada[]
}

const PORTA_RTSP = 554
/** 5000 é a da Yoosee; 8899, a de muitas chinesas; 80, a do padrão. */
const PORTAS_ONVIF = [5000, 8899, 80] as const
const PRAZO_DA_PORTA_MS = 400
const PRAZO_DO_MULTICAST_MS = 3_000
const PRAZO_DO_ONVIF_MS = 3_000
const CONEXOES_SIMULTANEAS = 200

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
      const [a = 0, b = 0, c = 0] = info.address.split('.').map(Number)
      const privada =
        a === 10 ||
        (a === 192 && b === 168) ||
        (a === 172 && b >= 16 && b <= 31)
      if (!privada) continue
      redes.set(`${String(a)}.${String(b)}.${String(c)}`, info.address)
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
 *    IP muda.
 *
 * Tudo dentro das redes privadas do PC; nada sai para a internet.
 */
export async function buscarCameras(): Promise<Busca> {
  const redes = redesLocais(networkInterfaces())
  const [anunciadas, portas] = await Promise.all([
    descobrirPorOnvif(redes.map((rede) => rede.endereco)),
    varrerPortas(redes.map((rede) => rede.prefixo)),
  ])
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

  const encontradas = await Promise.all(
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
  encontradas.sort((a, b) => ordemDoIp(a.ip) - ordemDoIp(b.ip))
  return {
    redes: redes.map((rede) => `${rede.prefixo}.0/24`),
    encontradas,
  }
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

/** IP → portas abertas, nas /24 dadas. */
async function varrerPortas(
  prefixos: readonly string[],
): Promise<Map<string, Set<number>>> {
  const alvos: [string, number][] = []
  for (const prefixo of prefixos) {
    for (let host = 1; host <= 254; host += 1) {
      for (const porta of [PORTA_RTSP, ...PORTAS_ONVIF]) {
        alvos.push([`${prefixo}.${String(host)}`, porta])
      }
    }
  }
  const abertas = new Map<string, Set<number>>()
  let proximo = 0
  const trabalhador = async (): Promise<void> => {
    while (proximo < alvos.length) {
      const alvo = alvos[proximo]
      proximo += 1
      if (alvo === undefined) break
      const [ip, porta] = alvo
      if (await portaAberta(ip, porta)) {
        const conjunto = abertas.get(ip) ?? new Set<number>()
        conjunto.add(porta)
        abertas.set(ip, conjunto)
      }
    }
  }
  await Promise.all(
    Array.from({ length: CONEXOES_SIMULTANEAS }, () => trabalhador()),
  )
  return abertas
}

function portaAberta(ip: string, porta: number): Promise<boolean> {
  return new Promise((responder) => {
    const socket = new Socket()
    const fim = (aberta: boolean): void => {
      socket.destroy()
      responder(aberta)
    }
    socket.setTimeout(PRAZO_DA_PORTA_MS)
    socket.once('connect', () => {
      fim(true)
    })
    socket.once('timeout', () => {
      fim(false)
    })
    socket.once('error', () => {
      fim(false)
    })
    socket.connect(porta, ip)
  })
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
