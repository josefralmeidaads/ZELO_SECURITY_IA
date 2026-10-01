import { execFile } from 'node:child_process'

export interface ResultadoDoTeste {
  readonly ok: boolean
  readonly mensagem: string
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
    return 'A câmera recusou: usuário ou senha errados.'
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

/**
 * Abre a câmera de verdade antes de salvar — senha errada aparece aqui, e
 * não como uma tela preta depois.
 */
export function testarRtsp(
  url: string,
  transporte: 'udp' | 'tcp',
): Promise<ResultadoDoTeste> {
  return new Promise((responder) => {
    execFile(
      'ffprobe',
      [
        '-v',
        'error',
        '-rtsp_transport',
        transporte,
        '-analyzeduration',
        '5000000',
        '-probesize',
        '5000000',
        '-show_entries',
        'stream=codec_type,codec_name,width,height',
        '-of',
        'json',
        url,
      ],
      { timeout: PRAZO_MS, windowsHide: true },
      (erro, saida, falha) => {
        const fluxos = lerFluxos(saida)
        if (fluxos !== undefined) {
          const tamanho =
            fluxos.largura === undefined
              ? ''
              : ` ${String(fluxos.largura)}x${String(fluxos.altura)}`
          const aviso =
            fluxos.codec === 'hevc'
              ? ''
              : ` A ponte ainda só decodifica HEVC — esta manda ${fluxos.codec}.`
          responder({
            ok: fluxos.codec === 'hevc',
            mensagem: `Vídeo aberto: ${fluxos.codec.toUpperCase()}${tamanho}.${aviso}`,
          })
          return
        }
        if (erro !== null && 'code' in erro && erro.code === 'ENOENT') {
          responder({
            ok: false,
            mensagem: 'ffprobe não encontrado no PATH do PC.',
          })
          return
        }
        responder({ ok: false, mensagem: explicarErro(falha) })
      },
    )
  })
}
