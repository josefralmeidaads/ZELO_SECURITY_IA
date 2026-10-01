import { dirname, join, resolve } from 'node:path'

import type { FastifyInstance } from 'fastify'

import { AvisarPassagemNaCamera } from '../../application/use-cases/avisar-passagem-na-camera.js'
import type { FotosDaPassagem } from '../../domain/ports/canal-de-aviso.js'
import { ArquivoDePassagens } from '../../infrastructure/camera/arquivo-de-passagens.js'
import { LinkPublico } from '../../infrastructure/camera/link-publico.js'
import { PonteDaCamera } from '../../infrastructure/camera/ponte-da-camera.js'
import { RostosConhecidos } from '../../infrastructure/camera/rostos-conhecidos.js'
import type { Ambiente } from '../../infrastructure/config/ambiente.js'
import { AvisoPorPush } from '../../infrastructure/notificacao/aviso-por-push.js'
import { AvisoPorWhatsApp } from '../../infrastructure/notificacao/aviso-por-whatsapp.js'
import { CampainhaDaAlexa } from '../../infrastructure/notificacao/campainha-da-alexa.js'
import { RelogioDoSistema } from '../../infrastructure/relogio-do-sistema.js'
import { registrarRotaDaCamera } from './rotas/camera.js'
import {
  registrarRotasDeNotificacoes,
  VIGILANCIA,
} from './rotas/notificacoes.js'
import type { Preferencias, RotasDoPainel } from './rotas/painel.js'
import { registrarRotasPublicas } from './rotas/publico.js'

/**
 * A câmera da Entrada e o que acontece quando ela vê alguém: o push na hora,
 * a voz do Jarvis e o WhatsApp com as fotos quando a pessoa entra inteira no
 * quadro, a conversa do "você conhece?", o nome de quem já passou, e a
 * campainha — Jarvis, navegadores e Alexa — quando ela chega à porta.
 *
 * Montado aqui, e não no `servidor.ts`, porque são peças que só fazem sentido
 * juntas — e o servidor já tem o suficiente para cuidar.
 */
export function montarCameraEAvisos(
  servidor: FastifyInstance,
  ambiente: Ambiente,
  preferencias: Preferencias,
  painel: RotasDoPainel,
  camera = new PonteDaCamera(ambiente.PONTE_CAMERA_URL),
): void {
  // Ao lado do banco, e portanto dentro de `dados/` — fora do Git. As fotos são
  // de gente, e a sessão do WhatsApp é credencial.
  const dados = dirname(resolve(ambiente.BANCO_CAMINHO))
  const passagens = new ArquivoDePassagens(join(dados, 'camera'))
  const rostos = new RostosConhecidos(preferencias)
  const link = new LinkPublico(preferencias, ambiente.PUBLICO_URL)
  const push = new AvisoPorPush(preferencias, (id) => link.url(id))
  const whatsapp = new AvisoPorWhatsApp(join(dados, 'whatsapp'), preferencias)
  const alexa = new CampainhaDaAlexa(join(dados, 'alexa'), {
    dispositivos: ambiente.ALEXA_DISPOSITIVOS,
    som: ambiente.ALEXA_SOM,
    porta: ambiente.ALEXA_PORTA_LOGIN,
  })
  alexa.on('mudou', ({ estado, loginUrl, erro, dispositivos }) => {
    servidor.log.info(
      { estado, loginUrl, erro, dispositivos },
      'alexa: estado mudou',
    )
  })

  const avisar = new AvisarPassagemNaCamera({
    imediatos: [push],
    comFoto: [whatsapp],
    voz: {
      dizer: (texto) => {
        painel.mandarAoPipeline({ tipo: 'falar', texto })
      },
    },
    campainhas: [
      {
        // A campainha e a frase nas caixas do PC e em todo navegador com o
        // painel aberto — o pipeline manda o mesmo áudio aos dois.
        nome: 'jarvis',
        tocar: (frase) => {
          if (
            painel.mandarAoPipeline({
              tipo: 'falar',
              texto: frase,
              campainha: true,
            }) === 0
          ) {
            return Promise.reject(new Error('pipeline de voz fora do ar'))
          }
          return Promise.resolve()
        },
      },
      alexa,
    ],
    fotosDa: (id) => fotosDaPassagem(passagens, id),
    relogio: new RelogioDoSistema(),
    rostos,
    passagens,
    perguntar: (id, hora, sugestao) => whatsapp.perguntar(id, hora, sugestao),
    aoFalhar: (canal, erro) => {
      servidor.log.warn(
        { canal, erro: erro instanceof Error ? erro.message : String(erro) },
        'câmera: aviso não entregue',
      )
    },
  })

  // A passagem em andamento: a foto chega da ponte sem id — ela só sabe que
  // é a da pessoa que acabou de chegar. A trilha é onde o nome pendura no
  // overlay.
  let atual: string | undefined
  let trilhaAtual: number | undefined

  /**
   * Nomeada pelo dono (WhatsApp ou tela da foto) com a pessoa ainda em cena:
   * o overlay passa a dizer o nome na hora, com 100% — foi o dono quem disse.
   */
  const nomear = (id: string, nome: string | null): string => {
    const confirmacao = avisar.nomear(id, nome)
    if (nome !== null && id === atual && trilhaAtual !== undefined) {
      camera.rotular(trilhaAtual, nome, 1)
    }
    return confirmacao
  }

  // A resposta do chatbot pelo WhatsApp: guarda, e confirma na mesma conversa.
  whatsapp.on(
    'nome',
    ({ passagemId, nome }: { passagemId: string; nome: string | null }) => {
      const confirmacao = nomear(passagemId, nome)
      servidor.log.info({ passagemId, nome }, 'câmera: passagem nomeada')
      whatsapp.responder(confirmacao).catch((erro: unknown) => {
        servidor.log.warn({ erro }, 'câmera: confirmação do nome não saiu')
      })
    },
  )

  camera.ouvir({
    aoDetectar: (deteccao) => {
      const passagem = passagens.abrir(deteccao)
      atual = passagem.id
      trilhaAtual = undefined
      servidor.log.info(
        { passagem: passagem.id, confianca: deteccao.confianca },
        'câmera: pessoa detectada',
      )
      void avisar.detectou({ passagemId: passagem.id, ...deteccao })
    },
    aoFotografar: (foto) => {
      const id = atual
      if (id === undefined) return
      trilhaAtual = foto.trilha
      const assinaturas = {
        rosto: foto.assinatura,
        aparencia: foto.aparencia,
      }
      passagens.fotografar(id, {
        ...(foto.original === undefined ? {} : { original: foto.original }),
        ...(foto.recorte === undefined ? {} : { recorte: foto.recorte }),
        assinaturas,
      })
      servidor.log.info(
        { passagem: id, rosto: foto.assinatura !== undefined },
        'câmera: foto tirada',
      )
      void avisar
        .fotografou({
          passagemId: id,
          ...(foto.original === undefined ? {} : { original: foto.original }),
          ...(foto.recorte === undefined ? {} : { rosto: foto.recorte }),
          assinaturas,
          ...(foto.trilha === undefined ? {} : { trilha: foto.trilha }),
        })
        .then((reconhecida) => {
          passagens.anotarReconhecimento(id, reconhecida)
          // O overlay passa a dizer quem é, com a semelhança de que é ela.
          if (reconhecida !== undefined && foto.trilha !== undefined) {
            camera.rotular(
              foto.trilha,
              reconhecida.nome,
              reconhecida.semelhanca,
            )
          }
        })
    },
    aoChegarNaPorta: (chegada) => {
      servidor.log.info({ passagem: atual, ...chegada }, 'câmera: na porta')
      void avisar.naPorta({
        ...(atual === undefined ? {} : { passagemId: atual }),
        ...(chegada.trilha === undefined ? {} : { trilha: chegada.trilha }),
        ...(chegada.nome === undefined ? {} : { nome: chegada.nome }),
      })
    },
    aoSair: (duracaoS) => {
      servidor.log.info({ duracaoS }, 'câmera: a pessoa saiu')
      atual = undefined
      trilhaAtual = undefined
      void avisar.saiu(duracaoS)
    },
    aoPararDeSeguir: (motivo) => {
      servidor.log.info({ motivo }, 'câmera: parou de seguir')
      painel.mandarAoPipeline({
        tipo: 'falar',
        texto: 'Senhor, perdi a pessoa de vista e parei de seguir.',
      })
    },
  })

  registrarRotaDaCamera(servidor, camera, passagens)
  registrarRotasPublicas(servidor, { passagens, link, nomear })
  registrarRotasDeNotificacoes(servidor, {
    push,
    whatsapp,
    alexa,
    camera,
    preferencias,
    passagens,
    rostos,
    nomear,
    // Como se alguém tivesse chegado agora, com a foto da última passagem.
    testarCampainha: () => {
      const ultima = passagens.ultimaComFoto()
      return avisar.naPorta(
        ultima === undefined ? {} : { passagemId: ultima.id },
      )
    },
  })

  // A vigilância sobrevive a reiniciar a API: desligar foi decisão do dono, e
  // um `tsx watch` salvando arquivo não é o dono.
  if (preferencias.ler(VIGILANCIA) === 'true') camera.vigiar(true)
  void whatsapp.retomar()
  alexa.retomar()
  // A sessão da Alexa arma um timer de renovação de 4 dias: sem soltá-lo, o
  // servidor fechado (o `tsx watch`, os testes) não encerra o processo.
  servidor.addHook('onClose', (_instancia, pronto) => {
    alexa.parar()
    pronto()
  })
}

/** As fotos guardadas de uma passagem, no formato dos avisos. */
function fotosDaPassagem(
  passagens: ArquivoDePassagens,
  id: string,
): FotosDaPassagem | undefined {
  const original = passagens.foto(id, 'original')
  if (original === undefined) return undefined
  const rosto = passagens.foto(id, 'rosto')
  return {
    passagemId: id,
    original,
    ...(rosto === undefined ? {} : { rosto }),
    rostoVisivel: passagens.ler(id)?.assinatura != null,
  }
}
