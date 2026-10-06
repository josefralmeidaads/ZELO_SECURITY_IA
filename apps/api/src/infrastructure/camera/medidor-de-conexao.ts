import { execFile } from 'node:child_process'
import { Socket } from 'node:net'

import type { MedidaDeConexao } from '../../domain/services/melhor-conexao.js'

/** Quanto de vídeo cada medida lê. Curto de propósito: é uma por vez. */
const SEGUNDOS_DE_VIDEO = 2.5
const PRAZO_DA_MEDIDA_MS = 10_000
const PRAZO_DA_LATENCIA_MS = 1_500
const BATIDAS_DA_LATENCIA = 3

/**
 * O que o ffprobe viu em alguns segundos de vídeo, virado em números.
 *
 * `saida` são as linhas `pts_time,tamanho` de cada pacote; `avisos`, o que o
 * FFmpeg reclamou — é lá que aparece o pacote perdido (`RTP: missed N
 * packets`). O tempo de abrir é o do relógio menos o do vídeo lido: o resto
 * foi o aperto de mão do RTSP e a espera do primeiro quadro.
 */
export function lerMedida(
  transporte: 'udp' | 'tcp',
  saida: string,
  avisos: string,
  duracaoMs: number,
): MedidaDeConexao {
  const instantes: number[] = []
  let octetos = 0
  let pacotes = 0
  for (const linha of saida.split(/\r?\n/)) {
    const [instante, tamanho] = linha.split(',')
    if (tamanho === undefined || !/^\d+$/.test(tamanho)) continue
    pacotes += 1
    // O primeiro pacote costuma vir sem instante (`N/A`): conta, mas não mede.
    if (instante !== undefined && /^\d+(\.\d+)?$/.test(instante)) {
      // A taxa é a do trecho medido: o quadro-chave da abertura (dezenas de
      // KB) e o primeiro pacote com instante ficam de fora, senão 2,5 s de
      // vídeo pareciam o triplo da taxa real.
      if (instantes.length > 0) octetos += Number(tamanho)
      instantes.push(Number(instante))
    }
  }
  const primeiro = instantes[0]
  const ultimo = instantes.at(-1)
  if (pacotes < 2 || primeiro === undefined || ultimo === undefined) {
    return { transporte, abriu: false }
  }
  const lidoS = Math.max(ultimo - primeiro, 0.001)
  let maiorBuracoS = 0
  for (let indice = 1; indice < instantes.length; indice += 1) {
    maiorBuracoS = Math.max(
      maiorBuracoS,
      (instantes[indice] ?? 0) - (instantes[indice - 1] ?? 0),
    )
  }
  let perdas = 0
  for (const [, quantos] of avisos.matchAll(/missed (\d+) packets/gi)) {
    perdas += Number(quantos)
  }
  return {
    transporte,
    abriu: true,
    abreEmMs: Math.max(0, Math.round(duracaoMs - lidoS * 1000)),
    quadrosPorSegundo: Math.round(((instantes.length - 1) / lidoS) * 10) / 10,
    kbps: Math.round((octetos * 8) / lidoS / 1000),
    perdas,
    maiorBuracoMs: Math.round(maiorBuracoS * 1000),
  }
}

/**
 * Lê alguns segundos do vídeo por um transporte e diz como veio. Não
 * decodifica — só conta os pacotes —, e por isso não pesa no processador nem
 * na placa: o custo é o de uma sessão RTSP a mais por 2,5 s.
 */
export function medirConexao(
  url: string,
  transporte: 'udp' | 'tcp',
): Promise<MedidaDeConexao> {
  const inicio = Date.now()
  return new Promise((responder) => {
    execFile(
      'ffprobe',
      [
        '-v',
        'warning',
        '-rtsp_transport',
        transporte,
        '-select_streams',
        'v:0',
        '-show_entries',
        'packet=pts_time,size',
        '-of',
        'csv=p=0',
        '-read_intervals',
        `%+${String(SEGUNDOS_DE_VIDEO)}`,
        url,
      ],
      { timeout: PRAZO_DA_MEDIDA_MS, windowsHide: true },
      (_erro, saida, avisos) => {
        responder(lerMedida(transporte, saida, avisos, Date.now() - inicio))
      },
    )
  })
}

/**
 * Quanto a câmera leva para responder: a mediana de três apertos de mão TCP
 * na porta do RTSP, um de cada vez. É o "ping" que vale — o do caminho que o
 * vídeo usa, e sem depender de a câmera responder a ICMP.
 */
export async function medirLatencia(
  ip: string,
  porta: number,
): Promise<number | undefined> {
  const tempos: number[] = []
  for (let batida = 0; batida < BATIDAS_DA_LATENCIA; batida += 1) {
    const tempo = await apertoDeMao(ip, porta)
    if (tempo !== undefined) tempos.push(tempo)
  }
  tempos.sort((a, b) => a - b)
  return tempos[Math.floor(tempos.length / 2)]
}

function apertoDeMao(ip: string, porta: number): Promise<number | undefined> {
  return new Promise((responder) => {
    const socket = new Socket()
    const inicio = process.hrtime.bigint()
    const fim = (tempo: number | undefined): void => {
      socket.destroy()
      responder(tempo)
    }
    socket.setTimeout(PRAZO_DA_LATENCIA_MS)
    socket.once('connect', () => {
      fim(Math.round(Number(process.hrtime.bigint() - inicio) / 100_000) / 10)
    })
    socket.once('timeout', () => {
      fim(undefined)
    })
    socket.once('error', () => {
      fim(undefined)
    })
    socket.connect(porta, ip)
  })
}
