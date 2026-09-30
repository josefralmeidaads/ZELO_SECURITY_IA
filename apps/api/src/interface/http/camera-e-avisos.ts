import { dirname, join, resolve } from 'node:path'

import type { FastifyInstance } from 'fastify'

import { AvisarPassagemNaCamera } from '../../application/use-cases/avisar-passagem-na-camera.js'
import { ArquivoDePassagens } from '../../infrastructure/camera/arquivo-de-passagens.js'
import { PonteDaCamera } from '../../infrastructure/camera/ponte-da-camera.js'
import { RostosConhecidos } from '../../infrastructure/camera/rostos-conhecidos.js'
import type { Ambiente } from '../../infrastructure/config/ambiente.js'
import { AvisoPorPush } from '../../infrastructure/notificacao/aviso-por-push.js'
import { AvisoPorWhatsApp } from '../../infrastructure/notificacao/aviso-por-whatsapp.js'
import { RelogioDoSistema } from '../../infrastructure/relogio-do-sistema.js'
import { registrarRotaDaCamera } from './rotas/camera.js'
import {
  registrarRotasDeNotificacoes,
  VIGILANCIA,
} from './rotas/notificacoes.js'
import type { Preferencias, RotasDoPainel } from './rotas/painel.js'

/**
 * A câmera da Entrada e o que acontece quando ela vê alguém: a voz do Jarvis,
 * o push no celular, o WhatsApp com as fotos, e o nome de quem já passou.
 *
 * Montado aqui, e não no `servidor.ts`, porque são peças que só fazem sentido
 * juntas — e o servidor já tem o suficiente para cuidar.
 */
export function montarCameraEAvisos(
  servidor: FastifyInstance,
  ambiente: Ambiente,
  preferencias: Preferencias,
  painel: RotasDoPainel,
): void {
  // Ao lado do banco, e portanto dentro de `dados/` — fora do Git. As fotos são
  // de gente, e a sessão do WhatsApp é credencial.
  const dados = dirname(resolve(ambiente.BANCO_CAMINHO))
  const passagens = new ArquivoDePassagens(join(dados, 'camera'))
  const rostos = new RostosConhecidos(preferencias)
  const push = new AvisoPorPush(preferencias)
  const whatsapp = new AvisoPorWhatsApp(join(dados, 'whatsapp'), preferencias)

  const avisar = new AvisarPassagemNaCamera({
    canais: [push, whatsapp],
    voz: {
      dizer: (texto) => {
        painel.mandarAoPipeline({ tipo: 'falar', texto })
      },
    },
    relogio: new RelogioDoSistema(),
    rostos,
    passagens,
    perguntarNome: (id) => whatsapp.perguntarNome(id),
    aoFalhar: (canal, erro) => {
      servidor.log.warn(
        { canal, erro: erro instanceof Error ? erro.message : String(erro) },
        'câmera: aviso não entregue',
      )
    },
  })

  // A resposta do nome pelo WhatsApp: guarda, e confirma na mesma conversa.
  whatsapp.on(
    'nome',
    ({ passagemId, nome }: { passagemId: string; nome: string | null }) => {
      const confirmacao = avisar.nomear(passagemId, nome)
      servidor.log.info({ passagemId, nome }, 'câmera: passagem nomeada')
      whatsapp.responder(confirmacao).catch((erro: unknown) => {
        servidor.log.warn({ erro }, 'câmera: confirmação do nome não saiu')
      })
    },
  )

  const camera = new PonteDaCamera(ambiente.PONTE_CAMERA_URL, {
    aoChegar: (chegada) => {
      const passagem = passagens.guardar(chegada)
      servidor.log.info(
        {
          passagem: passagem.id,
          confianca: chegada.confianca,
          rosto: chegada.assinatura !== undefined,
        },
        'câmera: pessoa identificada',
      )
      void avisar
        .chegou({ passagemId: passagem.id, ...chegada })
        .then((reconhecida) => {
          passagens.anotarReconhecimento(passagem.id, reconhecida)
        })
    },
    aoSair: (duracaoS) => {
      servidor.log.info({ duracaoS }, 'câmera: a pessoa saiu')
      void avisar.saiu(duracaoS)
    },
  })

  registrarRotaDaCamera(servidor, camera, passagens)
  registrarRotasDeNotificacoes(servidor, {
    push,
    whatsapp,
    camera,
    preferencias,
    passagens,
    rostos,
    nomear: (id, nome) => avisar.nomear(id, nome),
  })

  // A vigilância sobrevive a reiniciar a API: desligar foi decisão do dono, e
  // um `tsx watch` salvando arquivo não é o dono.
  if (preferencias.ler(VIGILANCIA) === 'true') camera.vigiar(true)
  void whatsapp.retomar()
}
