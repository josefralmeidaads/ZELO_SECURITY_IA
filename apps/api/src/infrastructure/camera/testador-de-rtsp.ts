import { execFile } from 'node:child_process'

export interface ResultadoDoTeste {
  readonly ok: boolean
  readonly mensagem: string
  /** O vídeo abriu (usuário e senha certos), ainda que num codec que não serve. */
  readonly abriu: boolean
}

const PRAZO_MS = 20_000

/**
 * O erro do ffprobe, dito para o dono — cada um aponta o que mexer.
 *
 * Os três primeiros foram os da Entrada em 2026-10-01: senha errada dá 400
 * (e não 401), e pedir TCP à Yoosee dá "Nonmatching transport".
 */
export function explicarErro(saida: string): string {
  if (/400 Bad Request|401 Unauthorized|403 Forbidden/i.test(saida)) {
    return 'A câmera recusou: usuário ou senha errados — ou o caminho não é o desta marca (as XM recusam assim também).'
  }
  if (/Nonmatching transport|461 Unsupported transport/i.test(saida)) {
    return 'A câmera não aceita esse transporte. Troque UDP por TCP, ou o contrário.'
  }
  if (/404 Not Found/i.test(saida)) {
    return 'Caminho errado. Na Yoosee é /onvif1; em outras, veja o manual (/stream1, /live, /h264).'
  }
  if (
    /Connection refused|Connection timed out|timed out|No route/i.test(saida)
  ) {
    return 'A câmera não respondeu. Ela está na mesma rede do PC?'
  }
  return saida.trim().split('\n').at(-1)?.slice(0, 200) ?? 'falhou'
}

/** O que o ffprobe viu: o vídeo, ou nada. */
export function lerFluxos(
  json: string,
): { codec: string; largura?: number; altura?: number } | undefined {
  try {
    const dado = JSON.parse(json) as {
      streams?: {
        codec_type?: string
        codec_name?: string
        width?: number
        height?: number
      }[]
    }
    const video = dado.streams?.find((fluxo) => fluxo.codec_type === 'video')
    if (video?.codec_name === undefined) return undefined
    return {
      codec: video.codec_name,
      ...(video.width ? { largura: video.width } : {}),
      ...(video.height ? { altura: video.height } : {}),
    }
  } catch {
    return undefined
  }
}

/** O vídeo que abriu, ou a saída de erro do ffprobe. */
export type Abertura =
  { codec: string; largura?: number; altura?: number } | { erro: string }

/**
 * Abre o RTSP com o ffprobe e diz o que veio. É o mesmo FFmpeg da ponte: o
 * que abre aqui, abre lá.
 */
export function abrirRtsp(
  url: string,
  transporte: 'udp' | 'tcp',
  prazoMs = PRAZO_MS,
  /** Microssegundos de vídeo lidos antes de responder. A busca usa menos. */
  analise = 5_000_000,
): Promise<Abertura> {
  return new Promise((responder) => {
    execFile(
      'ffprobe',
      [
        '-v',
        'error',
        '-rtsp_transport',
        transporte,
        '-analyzeduration',
        String(analise),
        '-probesize',
        String(analise),
        '-show_entries',
        'stream=codec_type,codec_name,width,height',
        '-of',
        'json',
        url,
      ],
      { timeout: prazoMs, windowsHide: true },
      (erro, saida, falha) => {
        const fluxos = lerFluxos(saida)
        if (fluxos !== undefined) {
          responder(fluxos)
          return
        }
        if (erro !== null && 'code' in erro && erro.code === 'ENOENT') {
          responder({ erro: 'ffprobe não encontrado no PATH do PC.' })
          return
        }
        responder({ erro: falha.trim() === '' ? 'timed out' : falha })
      },
    )
  })
}

/**
 * Abre a câmera de verdade antes de salvar — senha errada aparece aqui, e
 * não como uma tela preta depois.
 */
export async function testarRtsp(
  url: string,
  transporte: 'udp' | 'tcp',
): Promise<ResultadoDoTeste> {
  const aberta = await abrirRtsp(url, transporte)
  if ('erro' in aberta) {
    return {
      ok: false,
      abriu: false,
      mensagem: aberta.erro.startsWith('ffprobe não encontrado')
        ? aberta.erro
        : explicarErro(aberta.erro),
    }
  }
  const tamanho =
    aberta.largura === undefined
      ? ''
      : ` ${String(aberta.largura)}x${String(aberta.altura)}`
  const aviso =
    aberta.codec === 'hevc'
      ? ''
      : ` A ponte ainda só decodifica HEVC — esta manda ${aberta.codec}.`
  return {
    ok: aberta.codec === 'hevc',
    abriu: true,
    mensagem: `Vídeo aberto: ${aberta.codec.toUpperCase()}${tamanho}.${aviso}`,
  }
}
