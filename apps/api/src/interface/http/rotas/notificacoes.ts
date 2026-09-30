import type { FastifyInstance } from 'fastify'

import {
  PedidoDeNotificacaoSchema,
  type EventoDeNotificacao,
  type PedidoDeNotificacao,
} from '@iron/contracts'

import type {
  CanalDeAviso,
  FotosDaPassagem,
  RepositorioDeRostos,
} from '../../../domain/ports/canal-de-aviso.js'
import type { ArquivoDePassagens } from '../../../infrastructure/camera/arquivo-de-passagens.js'
import type { PonteDaCamera } from '../../../infrastructure/camera/ponte-da-camera.js'
import type { AvisoPorPush } from '../../../infrastructure/notificacao/aviso-por-push.js'
import type { AvisoPorWhatsApp } from '../../../infrastructure/notificacao/aviso-por-whatsapp.js'
import type { Preferencias } from './painel.js'

interface SocketDeNotificacoes {
  send(dados: string): void
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

export const VIGILANCIA = 'camera.vigilancia'

export interface DependenciasDeNotificacoes {
  readonly push: AvisoPorPush
  readonly whatsapp: AvisoPorWhatsApp
  readonly camera: PonteDaCamera
  readonly preferencias: Preferencias
  readonly passagens: ArquivoDePassagens
  readonly rostos: RepositorioDeRostos
  /** O mesmo `nomear` que a resposta do WhatsApp usa. */
  readonly nomear: (id: string, nome: string | null) => string
}

/**
 * `/notificacoes` — vincular o celular ao push, parear o WhatsApp pelo QR, e
 * ligar a vigilância contínua.
 *
 * Por socket, como o resto do painel (pedido do Jose depois de dois defeitos
 * de CORS que só o fetch tinha). O QR muda sozinho a cada ~20s enquanto
 * ninguém escaneia, e o socket é o que o faz aparecer sem recarregar — o mesmo
 * desenho da seção de Mídia do imw-guiricema.
 */
export function registrarRotasDeNotificacoes(
  servidor: FastifyInstance,
  {
    push,
    whatsapp,
    camera,
    preferencias,
    passagens,
    rostos,
    nomear,
  }: DependenciasDeNotificacoes,
): void {
  const sockets = new Set<SocketDeNotificacoes>()

  function estado(): EventoDeNotificacao {
    return {
      tipo: 'estado',
      push: {
        chavePublica: push.chavePublica,
        aparelhos: push.aparelhos().map((aparelho) => ({
          endpoint: aparelho.assinatura.endpoint,
          nome: aparelho.nome,
          em: aparelho.em,
        })),
      },
      whatsapp: whatsapp.retrato(),
      vigilancia: camera.vigiando,
      conhecidos: rostos.listar().map((pessoa) => ({
        nome: pessoa.nome,
        fotos: pessoa.assinaturas.length,
      })),
    }
  }

  function passagem(id: string): EventoDeNotificacao | undefined {
    const lida = passagens.ler(id)
    if (lida === undefined) return undefined
    return {
      tipo: 'passagem',
      id: lida.id,
      em: lida.em,
      confianca: lida.confianca,
      temRosto: lida.temRosto,
      reconhecivel: lida.assinatura !== null,
      reconhecida: lida.reconhecida,
      ...(lida.nome === undefined ? {} : { nome: lida.nome }),
    }
  }

  function transmitir(evento: EventoDeNotificacao = estado()): void {
    const texto = JSON.stringify(evento)
    for (const socket of sockets) {
      try {
        socket.send(texto)
      } catch {
        // Socket morrendo; o `close` o tira do conjunto.
      }
    }
  }

  whatsapp.on('mudou', () => {
    transmitir()
  })

  async function atender(
    pedido: PedidoDeNotificacao,
    socket: SocketDeNotificacoes,
  ): Promise<void> {
    switch (pedido.tipo) {
      case 'passagem.ler': {
        const lida = passagem(pedido.id)
        socket.send(
          JSON.stringify(
            lida ?? {
              tipo: 'resultado',
              ok: false,
              mensagem: 'Essa foto já saiu do arquivo (ficam as 50 últimas).',
            },
          ),
        )
        return
      }
      case 'passagem.nomear': {
        const confirmacao = nomear(pedido.id, pedido.nome)
        const lida = passagem(pedido.id)
        if (lida !== undefined) socket.send(JSON.stringify(lida))
        socket.send(
          JSON.stringify({
            tipo: 'resultado',
            ok: true,
            mensagem: confirmacao,
          } satisfies EventoDeNotificacao),
        )
        break
      }
      case 'rosto.esquecer':
        rostos.esquecer(pedido.nome)
        break
      case 'push.vincular':
        push.vincular(pedido.assinatura, pedido.origem, pedido.nome)
        break
      case 'push.desvincular':
        push.desvincular(pedido.endpoint)
        break
      case 'whatsapp.conectar':
        // Não aguardado: o QR chega pelo evento `mudou`, segundos depois.
        void whatsapp.conectar()
        return
      case 'whatsapp.desconectar':
        await whatsapp.desconectar()
        return
      case 'whatsapp.numero':
        whatsapp.definirNumero(pedido.numero)
        return
      case 'vigilancia':
        preferencias.gravar(VIGILANCIA, String(pedido.ligada))
        camera.vigiar(pedido.ligada)
        break
      case 'testar':
        transmitir(
          await testar(
            push.aparelhos().length === 0 ? [whatsapp] : [push, whatsapp],
            push.aparelhos().length === 0
              ? ['push: nenhum aparelho vinculado']
              : [],
            fotosDaUltima(passagens),
          ),
        )
        return
    }
    transmitir()
  }

  servidor.get(
    '/notificacoes',
    { websocket: true },
    (socket: SocketDeNotificacoes) => {
      sockets.add(socket)
      socket.send(JSON.stringify(estado()))

      socket.on('message', (dados: unknown) => {
        let pedido: PedidoDeNotificacao
        try {
          pedido = PedidoDeNotificacaoSchema.parse(JSON.parse(String(dados)))
        } catch {
          return
        }
        atender(pedido, socket).catch((erro: unknown) => {
          socket.send(
            JSON.stringify({
              tipo: 'resultado',
              ok: false,
              mensagem:
                erro instanceof Error ? erro.message : 'falha inesperada',
            } satisfies EventoDeNotificacao),
          )
        })
      })

      const sair = (): void => {
        sockets.delete(socket)
      }
      socket.on('close', sair)
      socket.on('error', sair)
    },
  )
}

/** Um aviso de mentira pelos canais de verdade — sem a voz, que não é teste. */
/**
 * As fotos da última passagem, para o teste mandar imagem de verdade.
 *
 * Testar só com texto escondeu o defeito de 2026-09-30: o texto chegava, e a
 * foto — o caminho que falhava — nunca era exercitada pelo botão de teste.
 */
function fotosDaUltima(
  passagens: ArquivoDePassagens,
): FotosDaPassagem | undefined {
  const ultima = passagens.ultima()
  const original =
    ultima === undefined ? undefined : passagens.foto(ultima.id, 'original')
  if (ultima === undefined || original === undefined) return undefined
  const rosto = passagens.foto(ultima.id, 'rosto')
  return {
    passagemId: ultima.id,
    original,
    ...(rosto === undefined ? {} : { rosto }),
    rostoVisivel: ultima.assinatura !== null,
  }
}

async function testar(
  canais: readonly CanalDeAviso[],
  pulados: readonly string[],
  fotos: FotosDaPassagem | undefined,
): Promise<EventoDeNotificacao> {
  const resultados = await Promise.allSettled(
    canais.map((canal) =>
      canal.enviar({
        tipo: 'chegada',
        titulo: 'Teste do Jarvis',
        texto:
          fotos === undefined
            ? 'Se isto chegou, o aviso da câmera da entrada vai chegar também. (Sem foto: nenhuma passagem guardada ainda.)'
            : 'Se isto chegou com as duas fotos da última passagem, o aviso da câmera vai chegar igual.',
        ...(fotos === undefined ? {} : { fotos }),
      }),
    ),
  )
  const partes = resultados.map((resultado, indice) => {
    const nome = canais[indice]?.nome ?? '?'
    return resultado.status === 'fulfilled'
      ? `${nome}: enviado`
      : `${nome}: ${resultado.reason instanceof Error ? resultado.reason.message : 'falhou'}`
  })
  return {
    tipo: 'resultado',
    ok:
      pulados.length === 0 &&
      resultados.every((resultado) => resultado.status === 'fulfilled'),
    mensagem: [...pulados, ...partes].join(' · '),
  }
}
