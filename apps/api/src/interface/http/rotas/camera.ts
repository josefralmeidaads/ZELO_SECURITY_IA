import type { FastifyInstance, FastifyRequest } from 'fastify'

import type {
  ArquivoDePassagens,
  QualFoto,
} from '../../../infrastructure/camera/arquivo-de-passagens.js'
import type { CamerasAoVivo } from '../../../infrastructure/camera/cameras-ao-vivo.js'
import type { RostosConhecidos } from '../../../infrastructure/camera/rostos-conhecidos.js'
import {
  DIRECOES,
  type Direcao,
  type Espectador,
} from '../../../infrastructure/camera/ponte-da-camera.js'

/** O lado do navegador. `bufferedAmount` é o que diz se ele está ficando para trás. */
interface SocketDaCamera {
  send(dados: string | Uint8Array): void
  readonly bufferedAmount: number
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

/**
 * Quanto pode acumular no socket de um espectador antes de ele pular quadros.
 *
 * Um quadro-chave de 1080p tem ~170KB; 2MB é mais de um segundo de vídeo
 * parado na fila. Passou disso, esperar só o atrasaria mais: melhor descartar
 * e recomeçar do próximo IDR — ao vivo, ver menos quadros agora é melhor que
 * ver todos tarde.
 */
const LIMITE_DE_ATRASO = 2_000_000

/**
 * `/camera` — o vídeo da Entrada para o painel, com as pessoas marcadas, o som
 * e o controle de PTZ no sentido contrário.
 *
 * Passa pela API, e não direto do navegador para a ponte, pelo mesmo motivo do
 * resto do painel: um socket só com a API, o token de D5 cobrado num lugar, e
 * o celular pelo Tailscale funcionando sem abrir outra porta.
 */
export function registrarRotaDaCamera(
  servidor: FastifyInstance,
  cameras: CamerasAoVivo,
  passagens: ArquivoDePassagens,
  rostos: RostosConhecidos,
): void {
  // `?id=` escolhe a câmera; sem ele, a principal.
  servidor.get(
    '/camera',
    { websocket: true },
    (
      socket: SocketDaCamera & { close(): void },
      requisicao: FastifyRequest<{
        Querystring: { id?: string; deteccao?: string }
      }>,
    ) => {
      // Id que não casa (câmera recadastrada, aba velha) abre a principal em
      // vez de fechar: tela preta com "não abriu" não diz o que fazer.
      const camera =
        cameras.ponte(requisicao.query.id?.split('?')[0]) ?? cameras.ponte()
      if (camera === undefined) {
        socket.send(
          JSON.stringify({
            tipo: 'estado',
            fase: 'erro',
            mensagem: 'nenhuma câmera salva — veja o Config. Câmera (atalho 9)',
          }),
        )
        socket.close()
        return
      }
      const espectador: Espectador = {
        video: (quadro) => {
          if (socket.bufferedAmount > LIMITE_DE_ATRASO) {
            camera.pedirQuadroChave(espectador)
            return
          }
          socket.send(quadro)
        },
        audio: (quadro) => {
          // Som atrasado é pior que som faltando: pula, e o próximo toca.
          if (socket.bufferedAmount <= LIMITE_DE_ATRASO) socket.send(quadro)
        },
        evento: (texto) => {
          socket.send(texto)
        },
      }
      // `?deteccao=0`: o azulejo do mosaico que só quer o vídeo. A câmera só
      // para de detectar se **ninguém** mais precisar — a vigilância e quem a
      // abre sozinha continuam contando.
      const sair = camera.assistir(
        espectador,
        requisicao.query.deteccao?.split('?')[0] === '0',
      )

      socket.on('message', (dados: unknown) => {
        try {
          const pedido = JSON.parse(String(dados)) as {
            tipo?: unknown
            direcao?: unknown
            ligar?: unknown
            fps?: unknown
          }
          // O painel do essencial escondido ou parado pausa o próprio vídeo
          // (spec E6); o estado e os eventos continuam chegando.
          if (pedido.tipo === 'video' && typeof pedido.ligar === 'boolean') {
            camera.pausarVideo(espectador, !pedido.ligar)
          }
          // O seletor de FPS do vídeo (branch aux): só o encode e o desenho.
          if (
            pedido.tipo === 'fps_do_video' &&
            typeof pedido.fps === 'number'
          ) {
            camera.definirFpsDoVideo(pedido.fps)
          }
          // O botão "YOLO" do azulejo, sem reabrir o vídeo.
          if (pedido.tipo === 'deteccao' && typeof pedido.ligar === 'boolean') {
            camera.querDeteccao(espectador, pedido.ligar)
          }
          if (pedido.tipo === 'quadro-chave')
            camera.pedirQuadroChave(espectador)
          if (
            pedido.tipo === 'ptz' &&
            typeof pedido.direcao === 'string' &&
            DIRECOES.has(pedido.direcao)
          ) {
            camera.mover(pedido.direcao as Direcao)
          }
          if (pedido.tipo === 'seguir' && typeof pedido.ligar === 'boolean') {
            camera.seguir(pedido.ligar)
          }
        } catch {
          // Quadro malformado não derruba quem está assistindo.
        }
      })

      let saiu = false
      const encerrar = (): void => {
        if (saiu) return
        saiu = true
        sair()
      }
      socket.on('close', encerrar)
      socket.on('error', encerrar)
    },
  )

  /**
   * As fotos de uma passagem — o que o push abre quando é tocado.
   *
   * GET simples, e não pelo socket: é o `src` de um `<img>`, que não passa por
   * CORS nem preflight. O token de D5 continua cobrado pelo hook de sempre.
   */
  servidor.get<{ Params: { id: string; qual?: string } }>(
    '/camera/fotos/:id/:qual?',
    (requisicao, resposta) => {
      // O arquivo valida o nome: `rosto`, `placa`, a foto pequena de uma
      // amostra (`amostra-3-rosto`)… Sem nome, a foto inteira.
      const qual: QualFoto = requisicao.params.qual ?? 'original'
      const jpeg = passagens.foto(requisicao.params.id, qual)
      if (jpeg === undefined) {
        return resposta
          .status(404)
          .send({ codigo: 'foto_expirada', mensagem: 'Foto não encontrada.' })
      }
      return resposta
        .header('content-type', 'image/jpeg')
        .header('cache-control', 'private, max-age=86400')
        .send(jpeg)
    },
  )

  /**
   * A foto do mosaico do console do `essencial` (spec E5): o último quadro
   * que a detecção da câmera viu. O console pede a cada 3 s, só com o mosaico
   * na tela — daí o log só de aviso para cima. Câmera fechada não abre por
   * isto: 404, e o console mostra "fechada".
   */
  servidor.get<{ Params: { id: string } }>(
    '/camera/miniatura/:id',
    { logLevel: 'warn' },
    async (requisicao, resposta) => {
      const camera = cameras.ponte(requisicao.params.id)
      const jpeg = camera === undefined ? undefined : await camera.miniatura()
      if (jpeg === undefined) {
        return resposta.status(404).send({
          codigo: 'sem_miniatura',
          mensagem: 'Câmera fechada ou sem detecção agora.',
        })
      }
      return resposta
        .header('content-type', 'image/jpeg')
        .header('cache-control', 'no-store')
        .send(jpeg)
    },
  )

  /** A foto de uma amostra da biometria — o `src` da tela Biometria. */
  servidor.get<{ Params: { id: string } }>(
    '/camera/biometria/:id',
    (requisicao, resposta) => {
      const jpeg = rostos.foto(requisicao.params.id)
      if (jpeg === undefined) {
        return resposta
          .status(404)
          .send({ codigo: 'sem_foto', mensagem: 'Amostra sem foto.' })
      }
      return resposta
        .header('content-type', 'image/jpeg')
        .header('cache-control', 'private, max-age=86400')
        .send(jpeg)
    },
  )
}
