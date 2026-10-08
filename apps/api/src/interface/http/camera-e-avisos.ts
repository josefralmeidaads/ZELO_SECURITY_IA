import { appendFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import type { FastifyInstance } from 'fastify'

import {
  AvisarPassagemNaCamera,
  type CanaisLigados,
} from '../../application/use-cases/avisar-passagem-na-camera.js'
import {
  AvisarVeiculoNaCamera,
  type RotuloDoVeiculo,
} from '../../application/use-cases/avisar-veiculo-na-camera.js'
import type { FotosDaPassagem } from '../../domain/ports/canal-de-aviso.js'
import { marcaEModelo } from '../../domain/services/veiculo.js'
import {
  avisoDeQueda,
  avisoDeVolta,
} from '../../domain/services/vigia-das-cameras.js'
import { ArquivoDePassagens } from '../../infrastructure/camera/arquivo-de-passagens.js'
import { CamerasSalvas } from '../../infrastructure/camera/cameras-salvas.js'
import { LinkPublico } from '../../infrastructure/camera/link-publico.js'
import { CamerasAoVivo } from '../../infrastructure/camera/cameras-ao-vivo.js'
import type {
  PonteDaCamera,
  RostoNaCamera,
} from '../../infrastructure/camera/ponte-da-camera.js'
import { RostosConhecidos } from '../../infrastructure/camera/rostos-conhecidos.js'
import { VeiculosConhecidos } from '../../infrastructure/camera/veiculos-conhecidos.js'
import { ConsultaDePlacaNaWeb } from '../../infrastructure/veiculo/consulta-de-placa-na-web.js'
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
  CANAIS_DA_INVASAO,
  CANAIS_DO_VEICULO,
  registrarRotasDeNotificacoes,
  REGRAS_DE_AVISO,
  lerVigilancia,
} from './rotas/notificacoes.js'
import { limitesDeCameras } from '../../domain/services/limites-de-cameras.js'
import type { PerfilGravado } from '../../domain/value-objects/perfil-de-maquina.js'
import {
  normalizarRegras,
  type RegrasDeAviso,
} from '../../domain/value-objects/regras-de-aviso.js'
import type { Preferencias, RotasDoPainel } from './rotas/painel.js'
import { registrarRotasPublicas } from './rotas/publico.js'

/** As regras guardadas — ou as de sempre, se o que está lá não se lê. */
function lerRegrasDeAviso(guardadas: string | null): RegrasDeAviso {
  try {
    return normalizarRegras(JSON.parse(guardadas ?? 'null'))
  } catch {
    return normalizarRegras(null)
  }
}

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
  /** O perfil de máquina escolhido: dá os tetos do mosaico de câmeras. */
  perfilGravado: () => PerfilGravado | null = () => null,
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
  const rotasDeCameras = registrarRotasDeCameras(servidor, {
    cameras,
    aoVivo,
    preferencias,
    perfilGravado,
  })
  const canais = (): CanaisLigados => lerCanais(CANAIS_DA_CAMPAINHA)
  // As regras de aviso do dono, lidas uma vez e trocadas pelo painel: os
  // casos de uso as leem a cada aviso, então mudar vale na hora.
  let regrasDeAviso = lerRegrasDeAviso(preferencias.ler(REGRAS_DE_AVISO))
  // A invasão tem os próprios: o dono pode querer a sirene só no celular.
  const canaisDaInvasao = (): CanaisLigados => lerCanais(CANAIS_DA_INVASAO)
  // E os do veículo: carro na garagem não precisa tocar na Alexa, se o dono
  // não quiser.
  const canaisDoVeiculo = (): CanaisLigados => lerCanais(CANAIS_DO_VEICULO)
  // Os veículos que passaram, pela placa, e a consulta dela (2026-10-02).
  const veiculos = new VeiculosConhecidos(
    join(dados, 'camera', 'veiculos.json'),
  )
  const consulta =
    ambiente.PLACA_CONSULTA === 'web' ? new ConsultaDePlacaNaWeb() : undefined
  function lerCanais(chave: string): CanaisLigados {
    const salvos = preferencias.ler(chave)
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
  // Perfil `essencial` (spec E2, 2026-10-08): só push, WhatsApp, a voz dos
  // avisos e o alarme. A Alexa existe para as rotas do painel responderem
  // "desligada", mas não toca nem retoma a sessão — nenhuma conexão com a
  // Amazon, nenhum proxy de login, nenhum timer.
  const semAlexa = ambiente.ZELO_PERFIL === 'essencial'
  const alexa = new CampainhaDaAlexa(join(dados, 'alexa'), {
    dispositivos: ambiente.ALEXA_DISPOSITIVOS,
    som: ambiente.ALEXA_SOM,
    sirene: ambiente.ALEXA_SIRENE,
    porta: ambiente.ALEXA_PORTA_LOGIN,
  })
  alexa.on('mudou', ({ estado, loginUrl, erro, dispositivos }) => {
    servidor.log.info(
      { estado, loginUrl, erro, dispositivos },
      'alexa: estado mudou',
    )
  })

  /** Uma frase com som antes, nas caixas do PC e em todo painel aberto. */
  const falarComSom = (
    frase: string,
    som: { campainha: true } | { sirene: true },
  ): Promise<void> =>
    painel.mandarAoPipeline({ tipo: 'falar', texto: frase, ...som }) === 0
      ? Promise.reject(new Error('pipeline de voz fora do ar'))
      : Promise.resolve()

  const campainhas = [
    {
      // A campainha e a frase nas caixas do PC e em todo navegador com o
      // painel aberto — o pipeline manda o mesmo áudio aos dois.
      nome: 'zelo',
      tocar: (frase: string) => falarComSom(frase, { campainha: true }),
      // A zona de invasão: a sirene no lugar do "dim-dom".
      sirene: (frase: string) => falarComSom(frase, { sirene: true }),
    },
    // No `essencial` a Alexa fica de fora: nem toca, nem conecta (spec E2).
    ...(semAlexa ? [] : [alexa]),
  ]
  const relogio = new RelogioDoSistema()
  // O perfil `essencial` não reconhece ninguém: a foto é informativa e
  // nenhum canal pergunta "você conhece?" (pedido do Jose em 2026-10-07).
  const nomeavel = ambiente.CAMERA_RECONHECIMENTO === 'ligado'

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

  // Câmera fora do ar há mais de um minuto: push com o nome dela (tocar
  // reinicia) e a voz do Zelo dizendo como pedir o reinício. Quando volta, só
  // o push — voltar não pede nada do dono.
  aoVivo.vigiarConexao(({ cairam, voltaram }) => {
    if (cairam.length > 0) {
      const aviso = avisoDeQueda(cairam)
      servidor.log.warn({ cameras: cairam }, 'câmera: fora do ar')
      painel.mandarAoPipeline({ tipo: 'falar', texto: aviso.fala })
      push
        .enviar({
          tipo: 'fora_do_ar',
          titulo: aviso.titulo,
          texto: aviso.texto,
        })
        .catch((erro: unknown) => {
          servidor.log.warn({ erro }, 'câmera: push de fora do ar não saiu')
        })
    }
    if (voltaram.length > 0) {
      const aviso = avisoDeVolta(voltaram)
      servidor.log.info({ cameras: voltaram }, 'câmera: de volta ao ar')
      push
        .enviar({ tipo: 'de_volta', titulo: aviso.titulo, texto: aviso.texto })
        .catch((erro: unknown) => {
          servidor.log.warn({ erro }, 'câmera: push de volta não saiu')
        })
    }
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
      canaisDaInvasao,
      regras: () => regrasDeAviso,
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
      nomeavel,
      ...(nomeavel
        ? {
            perguntar: (passagemId: string, hora: string, sugestao?: string) =>
              whatsapp.perguntar(passagemId, hora, sugestao),
          }
        : {}),
      aoFalhar: (canal, erro) => {
        servidor.log.warn(
          { canal, erro: erro instanceof Error ? erro.message : String(erro) },
          'câmera: aviso não entregue',
        )
      },
    })
  const avisos = new Map<string, AvisarPassagemNaCamera>()

  /**
   * Passagem de veículo → em qual câmera e com que número a ponte a conhece:
   * é por ele que o overlay fica verde e ganha nome, modelo e cor.
   */
  const veiculosEmCena = new Map<
    string,
    {
      readonly ponte: PonteDaCamera
      readonly numero: number
      readonly camera: string
    }
  >()
  const rotularVeiculo = (
    passagemId: string,
    rotulo: RotuloDoVeiculo,
  ): void => {
    const cena = veiculosEmCena.get(passagemId)
    if (cena === undefined || rotulo.placa === undefined) return
    cena.ponte.rotularVeiculo(cena.numero, rotulo)
  }

  /** Um caso de uso de veículo por câmera, como o de pessoa. */
  const novoAvisoDeVeiculo = (id: string): AvisarVeiculoNaCamera =>
    new AvisarVeiculoNaCamera({
      imediatos: [push],
      comFoto: [whatsapp],
      voz: {
        dizer: (texto) => {
          painel.mandarAoPipeline({ tipo: 'falar', texto })
        },
      },
      campainhas,
      camera: () =>
        cameras.listar().find((camera) => camera.id === id)?.nome ?? 'Entrada',
      canais: canaisDoVeiculo,
      regras: () => regrasDeAviso,
      relogio,
      veiculos,
      passagens,
      ...(consulta === undefined || !nomeavel ? {} : { consulta }),
      semPlaca: !nomeavel,
      ...(nomeavel
        ? {
            perguntar: (
              passagemId: string,
              hora: string,
              pergunta: Parameters<
                NonNullable<
                  ConstructorParameters<
                    typeof AvisarVeiculoNaCamera
                  >[0]['perguntar']
                >
              >[2],
            ) =>
              whatsapp.perguntar(
                passagemId,
                hora,
                pergunta.sugestao,
                pergunta.veiculo,
              ),
          }
        : {}),
      aoRotular: rotularVeiculo,
      aoRegistrar: (registro) => {
        try {
          appendFileSync(
            join(dados, 'camera', 'veiculos.log'),
            `${JSON.stringify({ em: new Date().toISOString(), camera: id, ...registro })}
`,
          )
        } catch {
          // Sem o arquivo o aviso saiu do mesmo jeito.
        }
        servidor.log.info(registro, 'câmera: aviso de veículo')
      },
      aoFalhar: (canal, erro) => {
        servidor.log.warn(
          { canal, erro: erro instanceof Error ? erro.message : String(erro) },
          'câmera: aviso de veículo não entregue',
        )
      },
    })
  const avisosDeVeiculo = new Map<string, AvisarVeiculoNaCamera>()
  const avisoDeVeiculo = (id: string): AvisarVeiculoNaCamera => {
    let aviso = avisosDeVeiculo.get(id)
    if (aviso === undefined) {
      aviso = novoAvisoDeVeiculo(id)
      avisosDeVeiculo.set(id, aviso)
    }
    return aviso
  }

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
  const nomear = (id: string, nome: string | null, pessoa?: string): string => {
    // Passagem de veículo: o nome vai para a placa.
    if (passagens.ler(id)?.veiculo !== undefined) {
      const camera =
        veiculosEmCena.get(id)?.camera ??
        avisosDeVeiculo.keys().next().value ??
        cameras.ativa().id
      return avisoDeVeiculo(camera).nomear(id, nome)
    }
    const aviso = avisos.values().next().value ?? novoAviso('entrada')
    const confirmacao = aviso.nomear(id, nome, pessoa)
    const cena = emCena.get(id)
    if (nome === null || cena === undefined) return confirmacao
    if (pessoa !== undefined) {
      // Uma das pessoas da passagem: o nome pendura nas trilhas **dela**.
      const dela = passagens.pessoasDe(id).find((item) => item.chave === pessoa)
      const comRosto =
        dela?.amostras.some((amostra) => amostra.rosto !== undefined) === true
      for (const trilha of dela?.trilhas ?? []) {
        cena.ponte.rotular(trilha, nome, 1, comRosto ? 'rosto' : 'aparencia')
      }
      return confirmacao
    }
    if (cena.trilha !== undefined) {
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
    // Veículos: cada um com a sua passagem, pelo número que a ponte deu.
    const avisarVeiculo = avisoDeVeiculo(cameraId)
    const passagemDoVeiculo = new Map<number, string>()
    const abrirVeiculo = (
      numero: number,
      tipo: 'carro' | 'moto' | 'veiculo',
      confianca: number,
    ): string => {
      const ja = passagemDoVeiculo.get(numero)
      if (ja !== undefined) return ja
      const passagem = passagens.abrirVeiculo({
        tipo,
        confianca,
        camera: nome(),
      })
      passagemDoVeiculo.set(numero, passagem.id)
      veiculosEmCena.set(passagem.id, { ponte, numero, camera: cameraId })
      avisarVeiculo.chegou(passagem.id, tipo)
      return passagem.id
    }

    /**
     * Um rosto ou uma roupa de alguém da passagem: guarda como amostra dela,
     * tenta reconhecer e, reconhecendo, escreve o nome no vídeo.
     */
    const reverRosto = (rosto: RostoNaCamera): void => {
      // Cada rosto e roupa revistos somam à passagem: nomeá-la depois ensina
      // todos, e não só a foto (2026-10-02).
      if (atual !== undefined) {
        passagens.guardarAmostra(atual, {
          trilha: rosto.trilha,
          assinaturas: {
            ...(rosto.assinatura === undefined
              ? {}
              : { rosto: rosto.assinatura }),
            ...(rosto.aparencia === undefined
              ? {}
              : { aparencia: rosto.aparencia }),
            ...(rosto.qualidade === undefined
              ? {}
              : { qualidade: rosto.qualidade }),
          },
          ...(rosto.miniatura === undefined
            ? {}
            : { miniatura: rosto.miniatura }),
          ...(rosto.corpo === undefined ? {} : { corpo: rosto.corpo }),
        })
      }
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
        ...(rosto.naPorta === undefined ? {} : { naPorta: rosto.naPorta }),
        ...(rosto.naInvasao === undefined
          ? {}
          : { naInvasao: rosto.naInvasao }),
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
        if (atual !== undefined) {
          passagens.anotarReconhecimentoDaTrilha(
            atual,
            rosto.trilha,
            reconhecida,
          )
        }
        ponte.rotular(
          rosto.trilha,
          reconhecida.nome,
          reconhecida.semelhanca,
          reconhecida.por,
        )
        // Reconhecida pelo rosto depois da foto: sai da "Chamada" — a
        // passagem já tem nome. Só se for a pessoa da foto.
        const passagem = atual === undefined ? undefined : passagens.ler(atual)
        if (
          passagem !== undefined &&
          reconhecida.por === 'rosto' &&
          passagem.reconhecida?.por !== 'rosto' &&
          (passagem.trilha === undefined || passagem.trilha === rosto.trilha)
        ) {
          passagens.anotarReconhecimento(passagem.id, reconhecida)
        }
      }
    }

    ponte.ouvir({
      aoDetectar: (deteccao) => {
        const passagem = passagens.abrir({ ...deteccao, camera: nome() })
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
          ...(foto.trilha === undefined ? {} : { trilha: foto.trilha }),
          ...(foto.pessoas === undefined
            ? {}
            : {
                caixas: foto.pessoas.map(
                  ({ trilha, x, y, w, h, confianca }) => ({
                    trilha,
                    x,
                    y,
                    w,
                    h,
                    ...(confianca === undefined ? {} : { confianca }),
                  }),
                ),
              }),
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
            ...(foto.naPorta === undefined ? {} : { naPorta: foto.naPorta }),
            ...(foto.naInvasao === undefined
              ? {}
              : { naInvasao: foto.naInvasao }),
          })
          .then((reconhecida) => {
            passagens.anotarReconhecimento(id, reconhecida)
            // O overlay passa a dizer quem é, com a semelhança de que é ela.
            if (reconhecida !== undefined && foto.trilha !== undefined) {
              passagens.anotarReconhecimentoDaTrilha(
                id,
                foto.trilha,
                reconhecida,
              )
              ponte.rotular(
                foto.trilha,
                reconhecida.nome,
                reconhecida.semelhanca,
                reconhecida.por,
              )
            }
          })
        // Os outros que estão na foto: cada um com o rosto e a roupa que a
        // ponte tirou no mesmo quadro. Entram como se tivessem sido revistos,
        // e é isso que dá a cada um a própria vez de ganhar nome (2026-10-05).
        for (const outra of foto.pessoas ?? []) {
          if (outra.trilha === foto.trilha) continue
          if (outra.assinatura === undefined && outra.aparencia === undefined) {
            continue
          }
          const { x: _x, y: _y, w: _w, h: _h, ...revista } = outra
          reverRosto(revista)
        }
      },
      aoReverRosto: reverRosto,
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
      aoInvadir: (chegada) => {
        servidor.log.warn(
          { camera: nome(), passagem: atual, ...chegada },
          'câmera: invasão',
        )
        void avisar.invadiu({
          motivo: chegada.motivo === 'entrou' ? 'entrou' : 'parada',
          ...(atual === undefined ? {} : { passagemId: atual }),
          ...(chegada.trilha === undefined ? {} : { trilha: chegada.trilha }),
          ...(chegada.nome === undefined ? {} : { nome: chegada.nome }),
        })
      },
      aoSair: (duracaoS) => {
        servidor.log.info({ camera: nome(), duracaoS }, 'câmera: a pessoa saiu')
        if (atual !== undefined) emCena.delete(atual)
        atual = undefined
        void avisar.saiu(duracaoS)
      },
      aoVerVeiculo: (veiculo) => {
        const id = abrirVeiculo(
          veiculo.passagem,
          veiculo.tipo,
          veiculo.confianca,
        )
        servidor.log.info(
          { camera: nome(), passagem: id, tipo: veiculo.tipo },
          'câmera: veículo detectado',
        )
      },
      aoFotografarVeiculo: (foto) => {
        const id = abrirVeiculo(foto.passagem, foto.tipo, foto.confianca)
        // Os outros veículos da foto, cada um pela passagem dele: é o que deixa
        // dar nome ao caminhão e ao carro do mesmo quadro (2026-10-05).
        const naFoto = (foto.naFoto ?? []).flatMap((outro) => {
          const passagemId = passagemDoVeiculo.get(outro.passagem)
          return passagemId === undefined
            ? []
            : [
                {
                  passagemId,
                  x: outro.x,
                  y: outro.y,
                  w: outro.w,
                  h: outro.h,
                  ...(outro.confianca === undefined
                    ? {}
                    : { confianca: outro.confianca }),
                },
              ]
        })
        if (naFoto.length > 0) passagens.anotarVeiculosNaFoto(id, naFoto)
        servidor.log.info(
          {
            camera: nome(),
            passagem: id,
            tipo: foto.tipo,
            placa: foto.placa,
            placaCerta: foto.placaCerta,
            cor: foto.cor,
          },
          'câmera: foto do veículo',
        )
        void avisarVeiculo
          .fotografou({
            passagemId: id,
            tipo: foto.tipo,
            ...(foto.original === undefined ? {} : { original: foto.original }),
            ...(foto.ampliada === undefined ? {} : { ampliada: foto.ampliada }),
            ampliadaEPlaca: foto.ampliadaEPlaca,
            ...(foto.placa === undefined ? {} : { placa: foto.placa }),
            placaCerta: foto.placaCerta,
            ...(foto.certezaDaPlaca === undefined
              ? {}
              : { certezaDaPlaca: foto.certezaDaPlaca }),
            leituras: foto.leituras,
            ...(foto.cor === undefined ? {} : { cor: foto.cor }),
          })
          .then((rotulo) => {
            rotularVeiculo(id, rotulo)
          })
          .catch((erro: unknown) => {
            servidor.log.warn({ erro }, 'câmera: aviso do veículo falhou')
          })
      },
      aoLerPlaca: (lida) => {
        const id = passagemDoVeiculo.get(lida.passagem)
        if (id === undefined) return
        servidor.log.info(
          { camera: nome(), passagem: id, placa: lida.placa },
          'câmera: placa lida depois da foto',
        )
        void avisarVeiculo
          .placaDepois({
            passagemId: id,
            placa: lida.placa,
            ...(lida.ampliada === undefined ? {} : { ampliada: lida.ampliada }),
          })
          .then((rotulo) => {
            rotularVeiculo(id, rotulo)
          })
          .catch((erro: unknown) => {
            servidor.log.warn({ erro }, 'câmera: aviso da placa falhou')
          })
      },
      aoSairVeiculo: (saida) => {
        const id = passagemDoVeiculo.get(saida.passagem)
        passagemDoVeiculo.delete(saida.passagem)
        if (id === undefined) return
        veiculosEmCena.delete(id)
        servidor.log.info(
          { camera: nome(), passagem: id, duracaoS: saida.duracaoS },
          'câmera: o veículo saiu',
        )
        void avisarVeiculo.saiu(id, saida.duracaoS)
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
  registrarRotasPublicas(servidor, { passagens, link, nomear, nomeavel })
  registrarRotasDeNotificacoes(servidor, {
    push,
    whatsapp,
    alexa,
    semAlexa,
    // Marcar a vigilância passa pelas câmeras salvas: a que entra sem nada
    // para detectar volta a detectar pessoas e veículos.
    camera: {
      vigiar: (ligada, escolhidas) => {
        rotasDeCameras.vigiar(ligada, escolhidas)
      },
      get vigiando() {
        return aoVivo.vigiando
      },
      get vigiadas() {
        return aoVivo.vigiadas
      },
    },
    regras: {
      ler: () => regrasDeAviso,
      gravar: (novas) => {
        regrasDeAviso = normalizarRegras(novas)
        preferencias.gravar(REGRAS_DE_AVISO, JSON.stringify(regrasDeAviso))
        return regrasDeAviso
      },
      // Sem placa que sirva, o YOLO e a voz dividem o mesmo processador — é
      // o que muda o que a tela alerta.
      maquina: () => {
        const limites = limitesDeCameras(perfilGravado())
        return {
          perfil: limites.perfil,
          yoloNoProcessador: limites.video !== null,
        }
      },
    },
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
    nomeavel,
    canais,
    canaisDaInvasao,
    veiculos: {
      repositorio: veiculos,
      canais: canaisDoVeiculo,
      renomear: (placa, nome) => {
        const veiculo = veiculos.nomear(placa, nome)
        if (veiculo === undefined) return `A placa ${placa} não está na lista.`
        // Em cena agora: o overlay troca o nome na hora.
        for (const [passagemId, cena] of veiculosEmCena) {
          if (passagens.ler(passagemId)?.veiculo?.placa !== placa) continue
          cena.ponte.rotularVeiculo(cena.numero, {
            placa,
            ...(nome === null ? {} : { nome }),
          })
        }
        return nome === null
          ? `Placa ${placa} sem nome.`
          : `Placa ${placa} agora é ${nome}.`
      },
      consultar: async (placa) => {
        if (consulta === undefined) {
          return 'A consulta de placa está desligada (PLACA_CONSULTA=desligada).'
        }
        const dadosDaPlaca = await consulta.consultar(placa)
        if (dadosDaPlaca === undefined) {
          return `${placa}: a consulta não achou a placa.`
        }
        veiculos.guardarDados(placa, dadosDaPlaca, Date.now())
        return `${placa}: ${marcaEModelo(dadosDaPlaca) ?? 'sem modelo'} (${dadosDaPlaca.fonte}).`
      },
    },
    // Como se alguém tivesse chegado agora à principal, com a foto da última
    // passagem.
    testarCampainha: async () => {
      const ultima = passagens.ultimaComFoto()
      const principal = cameras.ativa().id
      const aviso = avisos.get(principal) ?? novoAviso(principal)
      await aviso.naPorta(ultima === undefined ? {} : { passagemId: ultima.id })
    },
    testarSirene: async () => {
      const ultima = passagens.ultimaComFoto()
      const principal = cameras.ativa().id
      const aviso = avisos.get(principal) ?? novoAviso(principal)
      await aviso.invadiu(ultima === undefined ? {} : { passagemId: ultima.id })
    },
  })

  // A vigilância sobrevive a reiniciar a API: desligar foi decisão do dono, e
  // um `tsx watch` salvando arquivo não é o dono.
  // Com a escolha de câmeras (2026-10-03); sem ela guardada, todas.
  // Pelas câmeras salvas: abrir o Zelo conta como entrar na vigilância, e a
  // câmera vigiada que ficou sem nada para detectar volta a detectar — o
  // Canal 3 de 2026-10-07 seguiu mudo depois de reabrir, marcado e parado.
  const guardada = lerVigilancia(preferencias)
  rotasDeCameras.vigiar(guardada.ligada, guardada.cameras)
  // Em teste, nunca: o servidor de teste usa a mesma `dados/` e retomaria a
  // sessão **de verdade** do WhatsApp do dono — um segundo Chrome no perfil
  // em uso pelo Zelo, que ninguém fechava, e o processo de teste não terminava
  // (2026-10-01: o `autenticacao.test.ts` preso por 8 minutos).
  if (ambiente.NODE_ENV !== 'test') {
    void whatsapp.retomar()
    if (!semAlexa) alexa.retomar()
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
