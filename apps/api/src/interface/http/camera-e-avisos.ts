import { appendFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import type { FastifyInstance } from 'fastify'

import {
  AvisarPassagemNaCamera,
  type CanaisLigados,
} from '../../application/use-cases/avisar-passagem-na-camera.js'
import type { FotosDaPassagem } from '../../domain/ports/canal-de-aviso.js'
import { ArquivoDePassagens } from '../../infrastructure/camera/arquivo-de-passagens.js'
import { CamerasSalvas } from '../../infrastructure/camera/cameras-salvas.js'
import { LinkPublico } from '../../infrastructure/camera/link-publico.js'
import { CamerasAoVivo } from '../../infrastructure/camera/cameras-ao-vivo.js'
import type { PonteDaCamera } from '../../infrastructure/camera/ponte-da-camera.js'
import { RostosConhecidos } from '../../infrastructure/camera/rostos-conhecidos.js'
import type { Ambiente } from '../../infrastructure/config/ambiente.js'
import { AvisoPorPush } from '../../infrastructure/notificacao/aviso-por-push.js'
import { AvisoPorWhatsApp } from '../../infrastructure/notificacao/aviso-por-whatsapp.js'
import { CampainhaDaAlexa } from '../../infrastructure/notificacao/campainha-da-alexa.js'
import {
  CadastrarBiometria,
  type RetratoDoCadastro,
} from '../../application/use-cases/cadastrar-biometria.js'
import { RelogioDoSistema } from '../../infrastructure/relogio-do-sistema.js'
import { registrarRotaDaCamera } from './rotas/camera.js'
import { registrarRotasDeCameras } from './rotas/cameras.js'
import {
  CANAIS_DA_CAMPAINHA,
  registrarRotasDeNotificacoes,
  VIGILANCIA,
} from './rotas/notificacoes.js'
import type { Preferencias, RotasDoPainel } from './rotas/painel.js'
import { registrarRotasPublicas } from './rotas/publico.js'

/**
 * A câmera da Entrada e o que acontece quando ela vê alguém: o push na hora,
 * a voz do Zelo e o WhatsApp com as fotos quando a pessoa entra inteira no
 * quadro, a conversa do "você conhece?", o nome de quem já passou, e a
 * campainha — Zelo, navegadores e Alexa — quando ela chega à porta.
 *
 * Montado aqui, e não no `servidor.ts`, porque são peças que só fazem sentido
 * juntas — e o servidor já tem o suficiente para cuidar.
 */
export function montarCameraEAvisos(
  servidor: FastifyInstance,
  ambiente: Ambiente,
  preferencias: Preferencias,
  painel: RotasDoPainel,
  aoVivo = new CamerasAoVivo(ambiente.PONTE_CAMERA_URL),
): void {
  // Ao lado do banco, e portanto dentro de `dados/` — fora do Git. As fotos são
  // de gente, e a sessão do WhatsApp é credencial.
  const dados = dirname(resolve(ambiente.BANCO_CAMINHO))
  const passagens = new ArquivoDePassagens(join(dados, 'camera'))
  const rostos = new RostosConhecidos(
    preferencias,
    join(dados, 'camera', 'biometria'),
  )
  // Primeiro de tudo: a fonte tem de estar escolhida antes de a vigilância
  // abrir o primeiro socket com a ponte.
  const cameras = new CamerasSalvas(preferencias)
  registrarRotasDeCameras(servidor, { cameras, aoVivo })
  const canais = (): CanaisLigados => {
    const salvos = preferencias.ler(CANAIS_DA_CAMPAINHA)
    if (salvos === null) {
      return { zelo: true, alexa: true, push: true, whatsapp: true }
    }
    // Salvo antes de o Jarvis virar Zelo (2026-10-01): a chave era `jarvis`.
    const lidos = JSON.parse(salvos) as Partial<CanaisLigados> & {
      jarvis?: boolean
    }
    return {
      zelo: lidos.zelo ?? lidos.jarvis ?? true,
      alexa: lidos.alexa ?? true,
      push: lidos.push ?? true,
      whatsapp: lidos.whatsapp ?? true,
    }
  }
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

  const campainhas = [
    {
      // A campainha e a frase nas caixas do PC e em todo navegador com o
      // painel aberto — o pipeline manda o mesmo áudio aos dois.
      nome: 'zelo',
      tocar: (frase: string) => {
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
  ]
  const relogio = new RelogioDoSistema()

  // O cadastro da tela Biometria: as amostras chegam pela ponte da câmera
  // escolhida (ou da principal, para as fotos do navegador) e a tela vê pelo
  // socket de notificações.
  const ouvintesDaBiometria = new Set<(retrato: RetratoDoCadastro) => void>()
  const cadastro = new CadastrarBiometria({
    rostos,
    relogio,
    aoMudar: (retrato) => {
      for (const ouvinte of ouvintesDaBiometria) ouvinte(retrato)
    },
  })

  // O resultado do "as câmeras estão com erro" sai pela voz do Zelo.
  aoVivo.definirAnunciador((texto) => {
    painel.mandarAoPipeline({ tipo: 'falar', texto })
  })

  /** Um caso de uso por câmera: cada uma tem a sua passagem em andamento. */
  const novoAviso = (id: string): AvisarPassagemNaCamera =>
    new AvisarPassagemNaCamera({
      imediatos: [push],
      comFoto: [whatsapp],
      voz: {
        dizer: (texto) => {
          painel.mandarAoPipeline({ tipo: 'falar', texto })
        },
      },
      campainhas,
      fotosDa: (passagemId) => fotosDaPassagem(passagens, passagemId),
      camera: () =>
        cameras.listar().find((camera) => camera.id === id)?.nome ?? 'Entrada',
      canais,
      relogio,
      // Cada toque, uma linha: quando, quem, e o que cada canal respondeu.
      aoTocarCampainha: (registro) => {
        try {
          appendFileSync(
            join(dados, 'camera', 'campainha.log'),
            `${JSON.stringify({ em: new Date().toISOString(), ...registro })}
`,
          )
        } catch {
          // Sem o arquivo a campainha tocou do mesmo jeito.
        }
        servidor.log.info(registro, 'câmera: campainha')
      },
      rostos,
      passagens,
      perguntar: (passagemId, hora, sugestao) =>
        whatsapp.perguntar(passagemId, hora, sugestao),
      aoFalhar: (canal, erro) => {
        servidor.log.warn(
          { canal, erro: erro instanceof Error ? erro.message : String(erro) },
          'câmera: aviso não entregue',
        )
      },
    })
  const avisos = new Map<string, AvisarPassagemNaCamera>()

  /**
   * Passagem → em qual câmera e trilha ela está: é onde o nome dado pelo dono
   * pendura no overlay. Sai quando a pessoa vai embora.
   */
  const emCena = new Map<string, { ponte: PonteDaCamera; trilha?: number }>()

  /**
   * Nomeada pelo dono (WhatsApp ou tela da foto) com a pessoa ainda em cena:
   * o overlay passa a dizer o nome na hora, com 100% — foi o dono quem disse.
   * Nomear é igual em toda câmera (os rostos são da casa, não da câmera).
   */
  const nomear = (id: string, nome: string | null): string => {
    const aviso = avisos.values().next().value ?? novoAviso('entrada')
    const confirmacao = aviso.nomear(id, nome)
    const cena = emCena.get(id)
    if (nome !== null && cena?.trilha !== undefined) {
      // Com rosto na foto, o nome vale como reconhecido pelo rosto; sem ele,
      // a ponte continua de olho e confere quando o rosto aparecer.
      const comRosto = passagens.assinaturasDe(id)?.rosto !== undefined
      cena.ponte.rotular(cena.trilha, nome, 1, comRosto ? 'rosto' : 'aparencia')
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

  // Cada câmera salva ganha os seus ouvidos — as que já existem e as que o
  // "Config. Câmera" criar depois.
  aoVivo.aoCriar((cameraId, ponte) => {
    const avisar = novoAviso(cameraId)
    avisos.set(cameraId, avisar)
    const nome = (): string =>
      cameras.listar().find((camera) => camera.id === cameraId)?.nome ?? '?'

    // A passagem em andamento: a foto chega da ponte sem id — ela só sabe
    // que é a da pessoa que acabou de chegar.
    let atual: string | undefined

    ponte.ouvir({
      aoDetectar: (deteccao) => {
        const passagem = passagens.abrir(deteccao)
        atual = passagem.id
        emCena.set(passagem.id, { ponte })
        servidor.log.info(
          {
            camera: nome(),
            passagem: passagem.id,
            confianca: deteccao.confianca,
          },
          'câmera: pessoa detectada',
        )
        void avisar.detectou({ passagemId: passagem.id, ...deteccao })
      },
      aoFotografar: (foto) => {
        const id = atual
        if (id === undefined) return
        emCena.set(id, {
          ponte,
          ...(foto.trilha === undefined ? {} : { trilha: foto.trilha }),
        })
        const assinaturas = {
          rosto: foto.assinatura,
          aparencia: foto.aparencia,
          qualidade: foto.qualidade,
        }
        const miniaturas = {
          ...(foto.miniatura === undefined
            ? {}
            : { miniatura: foto.miniatura }),
          ...(foto.corpo === undefined ? {} : { corpo: foto.corpo }),
        }
        passagens.fotografar(id, {
          ...(foto.original === undefined ? {} : { original: foto.original }),
          ...(foto.recorte === undefined ? {} : { recorte: foto.recorte }),
          assinaturas,
          ...miniaturas,
        })
        servidor.log.info(
          {
            camera: nome(),
            passagem: id,
            rosto: foto.assinatura !== undefined,
            qualidade: foto.qualidade,
          },
          'câmera: foto tirada',
        )
        void avisar
          .fotografou({
            passagemId: id,
            ...(foto.original === undefined ? {} : { original: foto.original }),
            ...(foto.recorte === undefined ? {} : { rosto: foto.recorte }),
            assinaturas,
            ...miniaturas,
            ...(foto.trilha === undefined ? {} : { trilha: foto.trilha }),
          })
          .then((reconhecida) => {
            passagens.anotarReconhecimento(id, reconhecida)
            // O overlay passa a dizer quem é, com a semelhança de que é ela.
            if (reconhecida !== undefined && foto.trilha !== undefined) {
              ponte.rotular(
                foto.trilha,
                reconhecida.nome,
                reconhecida.semelhanca,
                reconhecida.por,
              )
            }
          })
      },
      aoReverRosto: (rosto) => {
        const reconhecida = avisar.reviu({
          trilha: rosto.trilha,
          assinaturas: {
            rosto: rosto.assinatura,
            aparencia: rosto.aparencia,
            qualidade: rosto.qualidade,
          },
          ...(rosto.miniatura === undefined
            ? {}
            : { miniatura: rosto.miniatura }),
          ...(rosto.corpo === undefined ? {} : { corpo: rosto.corpo }),
        })
        servidor.log.info(
          {
            camera: nome(),
            passagem: atual,
            trilha: rosto.trilha,
            qualidade: rosto.qualidade,
            reconhecida: reconhecida?.nome,
          },
          'câmera: rosto visto de novo',
        )
        if (reconhecida !== undefined) {
          ponte.rotular(
            rosto.trilha,
            reconhecida.nome,
            reconhecida.semelhanca,
            reconhecida.por,
          )
        }
      },
      aoMelhorarRosto: (jpeg) => {
        const id = atual
        if (id === undefined) return
        passagens.melhorarRosto(id, jpeg)
        if (canais().whatsapp) {
          whatsapp.enviarRostoMelhorado(id, jpeg).catch((erro: unknown) => {
            servidor.log.warn({ erro }, 'câmera: rosto melhorado não foi')
          })
        }
      },
      aoChegarNaPorta: (chegada) => {
        servidor.log.info(
          { camera: nome(), passagem: atual, ...chegada },
          'câmera: na porta',
        )
        void avisar
          .naPorta({
            motivo: chegada.motivo === 'entrou' ? 'entrou' : 'parada',
            ...(atual === undefined ? {} : { passagemId: atual }),
            ...(chegada.trilha === undefined ? {} : { trilha: chegada.trilha }),
            ...(chegada.nome === undefined ? {} : { nome: chegada.nome }),
          })
          .then((quem) => {
            // A campainha disse um nome que o overlay não mostrava (a trilha
            // na porta não era a da foto): passa a mostrar.
            if (
              quem !== undefined &&
              chegada.nome === undefined &&
              chegada.trilha !== undefined
            ) {
              ponte.rotular(
                chegada.trilha,
                quem.nome,
                quem.semelhanca,
                quem.por,
              )
            }
          })
      },
      aoSair: (duracaoS) => {
        servidor.log.info({ camera: nome(), duracaoS }, 'câmera: a pessoa saiu')
        if (atual !== undefined) emCena.delete(atual)
        atual = undefined
        void avisar.saiu(duracaoS)
      },
      aoColetar: (amostra) => {
        cadastro.receber(amostra)
      },
      aoTerminarAColeta: () => {
        cadastro.terminouAColeta()
      },
      aoAnalisar: (_id, resultado) => {
        if (typeof resultado === 'string') cadastro.recusar(resultado)
        else cadastro.receber(resultado)
      },
      aoPararDeSeguir: (motivo) => {
        servidor.log.info({ camera: nome(), motivo }, 'câmera: parou de seguir')
        painel.mandarAoPipeline({
          tipo: 'falar',
          texto: 'Senhor, perdi a pessoa de vista e parei de seguir.',
        })
      },
    })
  })

  registrarRotaDaCamera(servidor, aoVivo, passagens, rostos)
  registrarRotasPublicas(servidor, { passagens, link, nomear })
  registrarRotasDeNotificacoes(servidor, {
    push,
    whatsapp,
    alexa,
    camera: aoVivo,
    biometria: {
      cadastro,
      ouvir: (ouvinte) => {
        ouvintesDaBiometria.add(ouvinte)
      },
      cameras: () =>
        cameras
          .listar()
          .map((camera) => ({ id: camera.id, nome: camera.nome })),
      coletar: (id, segundos) => {
        const ponte = aoVivo.ponte(id)
        if (ponte === undefined) return 'Essa câmera não está cadastrada.'
        ponte.coletar(segundos)
        return undefined
      },
      analisar: (id, jpeg) => {
        const ponte = aoVivo.ponte()
        if (ponte === undefined)
          return 'Nenhuma câmera cadastrada para analisar.'
        ponte.analisar(id, jpeg)
        return undefined
      },
    },
    preferencias,
    passagens,
    rostos,
    nomear,
    canais,
    // Como se alguém tivesse chegado agora à principal, com a foto da última
    // passagem.
    testarCampainha: async () => {
      const ultima = passagens.ultimaComFoto()
      const principal = cameras.ativa().id
      const aviso = avisos.get(principal) ?? novoAviso(principal)
      await aviso.naPorta(ultima === undefined ? {} : { passagemId: ultima.id })
    },
  })

  // A vigilância sobrevive a reiniciar a API: desligar foi decisão do dono, e
  // um `tsx watch` salvando arquivo não é o dono.
  if (preferencias.ler(VIGILANCIA) === 'true') aoVivo.vigiar(true)
  // Em teste, nunca: o servidor de teste usa a mesma `dados/` e retomaria a
  // sessão **de verdade** do WhatsApp do dono — um segundo Chrome no perfil
  // em uso pelo Zelo, que ninguém fechava, e o processo de teste não terminava
  // (2026-10-01: o `autenticacao.test.ts` preso por 8 minutos).
  if (ambiente.NODE_ENV !== 'test') {
    void whatsapp.retomar()
    alexa.retomar()
  }
  // A sessão da Alexa arma um timer de renovação de 4 dias: sem soltá-lo, o
  // servidor fechado (o `tsx watch`, os testes) não encerra o processo.
  servidor.addHook('onClose', (_instancia, pronto) => {
    alexa.parar()
    aoVivo.encerrar()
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
