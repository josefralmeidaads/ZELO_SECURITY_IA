import type { FastifyInstance } from 'fastify'

import {
  avaliarRegrasDeAviso,
  type MaquinaDosAvisos,
} from '../../../domain/services/avaliar-regras-de-aviso.js'
import {
  FAIXAS,
  MODELOS_DE_AVISO,
  normalizarRegras,
  REGRAS_PADRAO,
  type RegrasDeAviso,
} from '../../../domain/value-objects/regras-de-aviso.js'
import {
  PedidoDeNotificacaoSchema,
  TAMANHO_DO_REF,
  type CanaisDaCampainha,
  type EventoDeNotificacao,
  type PassagemDaCamera,
  type PessoaDaPassagem,
  type PedidoDeNotificacao,
} from '@zelo/contracts'

import type {
  CanalDeAviso,
  FotosDaPassagem,
} from '../../../domain/ports/canal-de-aviso.js'
import {
  SEGUNDOS_DA_COLETA,
  type CadastrarBiometria,
  type RetratoDoCadastro,
} from '../../../application/use-cases/cadastrar-biometria.js'
import type {
  ArquivoDePassagens,
  Passagem,
  PessoaComNome,
} from '../../../infrastructure/camera/arquivo-de-passagens.js'
import type { RostosConhecidos } from '../../../infrastructure/camera/rostos-conhecidos.js'
import type { VeiculosConhecidos } from '../../../infrastructure/camera/veiculos-conhecidos.js'
import {
  caracteristicas,
  marcaEModelo,
  type DadosDaPlaca,
} from '../../../domain/services/veiculo.js'
import type { AvisoPorPush } from '../../../infrastructure/notificacao/aviso-por-push.js'
import type { AvisoPorWhatsApp } from '../../../infrastructure/notificacao/aviso-por-whatsapp.js'
import type { CampainhaDaAlexa } from '../../../infrastructure/notificacao/campainha-da-alexa.js'
import type { Preferencias } from './painel.js'

interface SocketDeNotificacoes {
  send(dados: string): void
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

export const VIGILANCIA = 'camera.vigilancia'
/** Quais câmeras a vigilância cobre: `todas` ou a lista de ids, em JSON. */
export const CAMERAS_VIGIADAS = 'camera.vigilancia.cameras'

/** A escolha guardada; `null` = todas (também o que valia antes de existir). */
export function lerCamerasVigiadas(valor: string | null): string[] | null {
  if (valor === null || valor === 'todas') return null
  try {
    const lida: unknown = JSON.parse(valor)
    return Array.isArray(lida)
      ? lida.filter((id): id is string => typeof id === 'string')
      : null
  } catch {
    return null
  }
}

/** A vigilância contínua como o dono a deixou. */
export interface VigilanciaGuardada {
  readonly ligada: boolean
  /** As câmeras escolhidas, por id; `null` = todas. */
  readonly cameras: string[] | null
}

/**
 * Guarda a vigilância contínua **como o dono a marcou** — ligada ou
 * desligada, e em quais câmeras — no banco que fica ao lado do Zelo
 * (`dados/iron.db`, nesta máquina). É o que faz a escolha valer depois de
 * fechar e abrir o Zelo, e ser a mesma no PC e no celular: ela é do Zelo, e
 * não do navegador de quem marcou.
 */
export function guardarVigilancia(
  preferencias: Pick<Preferencias, 'gravar'>,
  ligada: boolean,
  cameras: readonly string[] | null,
): void {
  preferencias.gravar(VIGILANCIA, String(ligada))
  preferencias.gravar(
    CAMERAS_VIGIADAS,
    cameras === null ? 'todas' : JSON.stringify(cameras),
  )
}

/** A escolha guardada. Sem nada guardado: desligada, que é o padrão. */
export function lerVigilancia(
  preferencias: Pick<Preferencias, 'ler'>,
): VigilanciaGuardada {
  return {
    ligada: preferencias.ler(VIGILANCIA) === 'true',
    cameras: lerCamerasVigiadas(preferencias.ler(CAMERAS_VIGIADAS)),
  }
}

export const CANAIS_DA_CAMPAINHA = 'campainha.canais'
export const CANAIS_DA_INVASAO = 'invasao.canais'
export const CANAIS_DO_VEICULO = 'veiculo.canais'
/** As regras de aviso do dono, em JSON. Ausente: as de sempre. */
export const REGRAS_DE_AVISO = 'avisos.regras'

export interface DependenciasDeNotificacoes {
  readonly push: AvisoPorPush
  readonly whatsapp: AvisoPorWhatsApp
  readonly alexa: CampainhaDaAlexa
  /**
   * Perfil `essencial` (spec E2): a Alexa fica de fora — o painel pedir para
   * conectar não abre o proxy de login da Amazon. Ausente: como sempre.
   */
  readonly semAlexa?: boolean
  /** Todas as câmeras: a vigilância contínua liga e desliga as de uma vez. */
  readonly camera: {
    vigiar(ligada: boolean, cameras?: readonly string[] | null): void
    readonly vigiando: boolean
    /** Por id; `null` = todas. */
    readonly vigiadas: readonly string[] | null
  }
  readonly preferencias: Preferencias
  readonly passagens: ArquivoDePassagens
  readonly rostos: RostosConhecidos
  /** O mesmo `nomear` que a resposta do WhatsApp usa. */
  readonly nomear: (id: string, nome: string | null, pessoa?: string) => string
  /**
   * `false` no perfil `essencial`: as passagens saem `nomeavel: false` e a
   * "Chamada" do PC fica vazia — não há o que perguntar. Ausente: nomeável.
   */
  readonly nomeavel?: boolean
  /** Onde a campainha toca — lido das preferências a cada toque. */
  readonly canais: () => CanaisDaCampainha
  readonly canaisDaInvasao: () => CanaisDaCampainha
  /** Os veículos conhecidos pela placa, e onde o aviso deles sai. */
  readonly veiculos?: {
    readonly repositorio: VeiculosConhecidos
    readonly canais: () => CanaisDaCampainha
    /** O nome de uma placa pela tela "Veículos" — devolve a confirmação. */
    renomear(placa: string, nome: string | null): string
    /** A consulta de novo — devolve o que achou, ou por que não achou. */
    consultar(placa: string): Promise<string>
  }
  /**
   * As regras de aviso: as em vigor, como trocá-las, e a máquina contra a
   * qual a tela confere o que o dono está escolhendo.
   */
  readonly regras?: {
    ler(): RegrasDeAviso
    gravar(regras: unknown): RegrasDeAviso
    maquina(): MaquinaDosAvisos
  }
  /** Toca a campainha como se alguém tivesse chegado à porta agora. */
  readonly testarCampainha: () => Promise<void>
  readonly testarSirene: () => Promise<void>
  /** O cadastro da tela Biometria. */
  readonly biometria?: {
    readonly cadastro: CadastrarBiometria
    ouvir(ouvinte: (retrato: RetratoDoCadastro) => void): void
    cameras(): { id: string; nome: string }[]
    /** Devolve o erro, ou `undefined` se a coleta começou. */
    coletar(camera: string | undefined, segundos: number): string | undefined
    analisar(id: string, jpeg: Uint8Array): string | undefined
  }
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
    alexa,
    semAlexa = false,
    camera,
    preferencias,
    passagens,
    rostos,
    nomear,
    nomeavel = true,
    canais,
    canaisDaInvasao,
    testarCampainha,
    testarSirene,
    biometria,
    veiculos,
    regras,
  }: DependenciasDeNotificacoes,
): void {
  const sockets = new Set<SocketDeNotificacoes>()
  const temFoto = (id: string | undefined): boolean => rostos.temFoto(id)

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
      alexa: alexa.retrato(),
      campainha: canais(),
      invasao: canaisDaInvasao(),
      ...(regras === undefined
        ? {}
        : {
            avisos: {
              regras: regras.ler(),
              padrao: REGRAS_PADRAO,
              faixas: Object.fromEntries(
                Object.entries(FAIXAS).map(([campo, [minimo, maximo]]) => [
                  campo,
                  [minimo, maximo] as [number, number],
                ]),
              ),
              modelos: MODELOS_DE_AVISO.map((modelo) => ({
                ...modelo,
                variaveis: [...modelo.variaveis],
              })),
              alertas: avaliarRegrasDeAviso(regras.ler(), regras.maquina()),
              perfil: regras.maquina().perfil,
            },
          }),
      veiculo: veiculos?.canais() ?? canaisDaInvasao(),
      veiculos: (veiculos?.repositorio.listar() ?? []).map((veiculo) => {
        const consulta = daConsulta(veiculo.dados)
        return {
          placa: veiculo.placa,
          ...(veiculo.nome === undefined ? {} : { nome: veiculo.nome }),
          tipo: veiculo.tipo,
          ...(veiculo.cor === undefined ? {} : { cor: veiculo.cor }),
          ...consulta,
          avistamentos: veiculo.avistamentos,
          confirmacoes: veiculo.confirmacoes,
          primeiraVez: new Date(veiculo.primeiraVez).toISOString(),
          ultimaVez: new Date(veiculo.ultimaVez).toISOString(),
          ...(veiculo.ultimaCamera === undefined
            ? {}
            : { ultimaCamera: veiculo.ultimaCamera }),
          passagens: [...veiculo.passagens]
            .reverse()
            .filter((id) => passagens.ler(id)?.temFoto === true),
        }
      }),
      vigilancia: camera.vigiando,
      vigiadas: camera.vigiadas === null ? null : [...camera.vigiadas],
      camerasSalvas: biometria?.cameras() ?? [],
      conhecidos: rostos.listar().map((pessoa) => ({
        nome: pessoa.nome,
        ...(pessoa.genero === undefined ? {} : { genero: pessoa.genero }),
        fotos: pessoa.rostos.length,
        rostos: pessoa.rostos.map((amostra) => ({
          id: amostra.id,
          origem: amostra.origem,
          qualidade: amostra.qualidade,
          em: amostra.em > 0 ? new Date(amostra.em).toISOString() : null,
          temFoto: temFoto(amostra.id),
        })),
        roupas: (pessoa.aparencias ?? []).map((vista) => ({
          id: vista.id ?? '',
          origem: vista.origem ?? 'passagem',
          qualidade: null,
          em: new Date(vista.em).toISOString(),
          temFoto: temFoto(vista.id),
        })),
      })),
    }
  }

  function passagem(id: string): PassagemDaCamera | undefined {
    const lida = passagens.ler(id)
    return lida === undefined ? undefined : paraPainel(lida)
  }

  function paraPainel(lida: Passagem): PassagemDaCamera {
    const amostras = lida.amostras ?? []
    return {
      tipo: 'passagem',
      id: lida.id,
      em: lida.em,
      confianca: lida.confianca,
      ...(lida.camera === undefined ? {} : { camera: lida.camera }),
      temFoto: lida.temFoto,
      temRecorte: lida.temRecorte,
      temRostoIA: lida.temRostoIA === true,
      rostoVisivel: lida.assinatura !== null,
      reconhecivel: lida.assinatura !== null || lida.aparencia !== null,
      ...(nomeavel ? {} : { nomeavel: false }),
      reconhecida: lida.reconhecida,
      ...(lida.nome === undefined ? {} : { nome: lida.nome }),
      ...(lida.veiculo === undefined
        ? {}
        : {
            veiculo: {
              tipo: lida.veiculo.tipo,
              placaCerta: lida.veiculo.placaCerta,
              ampliadaEPlaca: lida.veiculo.ampliadaEPlaca,
              ...(lida.veiculo.placa === undefined
                ? {}
                : { placa: lida.veiculo.placa }),
              ...(lida.veiculo.cor === undefined
                ? {}
                : { cor: lida.veiculo.cor }),
              ...(lida.veiculo.conhecido === undefined
                ? {}
                : { conhecido: lida.veiculo.conhecido }),
              ...daConsulta(lida.veiculo.dados),
              ...(lida.veiculosNaFoto === undefined
                ? {}
                : { naFoto: veiculosNaFoto(lida) }),
            },
          }),
      amostras: {
        rostos:
          amostras.filter((amostra) => amostra.rosto !== undefined).length +
          (lida.assinatura === null ? 0 : 1),
        roupas:
          amostras.filter((amostra) => amostra.aparencia !== undefined).length +
          (lida.aparencia === null ? 0 : 1),
      },
      ...(lida.veiculo === undefined
        ? { pessoas: passagens.pessoasDe(lida.id).map(pessoaParaPainel) }
        : {}),
    }
  }

  /** Os veículos da foto como a tela precisa — cada um pela passagem dele. */
  function veiculosNaFoto(
    lida: Passagem,
  ): NonNullable<NonNullable<PassagemDaCamera['veiculo']>['naFoto']> {
    return (lida.veiculosNaFoto ?? []).flatMap((naFoto) => {
      const outra = passagens.ler(naFoto.passagemId)
      const veiculo = outra?.veiculo
      if (outra === undefined || veiculo === undefined) return []
      const nome = outra.nome ?? veiculo.conhecido ?? undefined
      return [
        {
          id: outra.id,
          tipo: veiculo.tipo,
          caixa: {
            x: naFoto.x,
            y: naFoto.y,
            w: naFoto.w,
            h: naFoto.h,
            ...(naFoto.confianca === undefined
              ? {}
              : { confianca: naFoto.confianca }),
          },
          ...(veiculo.placa === undefined ? {} : { placa: veiculo.placa }),
          placaCerta: veiculo.placaCerta,
          ...(veiculo.cor === undefined ? {} : { cor: veiculo.cor }),
          ...(nome === undefined ? {} : { nome }),
          temAmpliada: outra.temRecorte,
          ampliadaEPlaca: veiculo.ampliadaEPlaca,
          esta: outra.id === lida.id,
        },
      ]
    })
  }

  /** Uma pessoa da passagem como a tela precisa: as fotos, a caixa e o nome. */
  function pessoaParaPainel(pessoa: PessoaComNome): PessoaDaPassagem {
    // A foto do rosto de melhor qualidade; a de corpo, a primeira que houver.
    // A amostra 0 é a da própria foto, guardada com outro nome.
    const arquivo = (i: number, qual: 'rosto' | 'corpo'): string =>
      i === 0
        ? qual === 'rosto'
          ? 'miniatura'
          : 'corpo'
        : `amostra-${String(i)}-${qual}`
    const comRosto = pessoa.amostras
      .filter((amostra) => amostra.temMiniatura)
      .toSorted((a, b) => (b.qualidade ?? 0) - (a.qualidade ?? 0))[0]
    const comCorpo = pessoa.amostras.find((amostra) => amostra.temCorpo)
    return {
      chave: pessoa.chave,
      daFoto: pessoa.daFoto,
      ...(pessoa.caixa === undefined ? {} : { caixa: pessoa.caixa }),
      ...(comRosto === undefined
        ? {}
        : { fotoDoRosto: arquivo(comRosto.i, 'rosto') }),
      ...(comCorpo === undefined
        ? {}
        : { fotoDoCorpo: arquivo(comCorpo.i, 'corpo') }),
      rostos: pessoa.amostras.filter((amostra) => amostra.rosto !== undefined)
        .length,
      roupas: pessoa.amostras.filter(
        (amostra) => amostra.aparencia !== undefined,
      ).length,
      ...(pessoa.nome === undefined ? {} : { nome: pessoa.nome }),
      ...(pessoa.reconhecida === undefined
        ? {}
        : { reconhecida: pessoa.reconhecida }),
    }
  }

  function chamada(): EventoDeNotificacao {
    return {
      tipo: 'chamada',
      // Sem reconhecimento não há o que perguntar: a Chamada fica vazia.
      pendentes: nomeavel ? passagens.pendentes().map(paraPainel) : [],
    }
  }

  // A lista da "Chamada" muda a cada amostra guardada — durante uma passagem,
  // uma por segundo. Junta as mudanças de meio segundo num envio só.
  let chamadaAgendada: ReturnType<typeof setTimeout> | undefined

  function eventoDaBiometria(retrato: RetratoDoCadastro): EventoDeNotificacao {
    return {
      tipo: 'biometria',
      estado: retrato.estado,
      ...(retrato.nome === undefined ? {} : { nome: retrato.nome }),
      ...(retrato.origem === undefined ? {} : { origem: retrato.origem }),
      ...(retrato.termina === undefined
        ? {}
        : { termina: new Date(retrato.termina).toISOString() }),
      amostras: retrato.amostras.map((amostra) => ({
        indice: amostra.indice,
        tipo: amostra.tipo,
        qualidade: amostra.qualidade ?? null,
        foto:
          amostra.foto === undefined
            ? null
            : `data:image/jpeg;base64,${Buffer.from(amostra.foto).toString('base64')}`,
      })),
      ...(retrato.mensagem === undefined ? {} : { mensagem: retrato.mensagem }),
      cameras: biometria?.cameras() ?? [],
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
  biometria?.ouvir((retrato) => {
    transmitir(eventoDaBiometria(retrato))
  })
  alexa.on('mudou', () => {
    transmitir()
  })
  // A lista de veículos muda a cada placa vista — junta num envio só.
  let estadoAgendado: ReturnType<typeof setTimeout> | undefined
  veiculos?.repositorio.aoMudar(() => {
    estadoAgendado ??= setTimeout(() => {
      estadoAgendado = undefined
      transmitir()
    }, 500)
  })
  // A foto chega depois da detecção: a tela aberta num push atualiza sozinha.
  passagens.aoMudar((mudada) => {
    const evento = passagem(mudada.id)
    if (evento !== undefined) transmitir(evento)
    chamadaAgendada ??= setTimeout(() => {
      chamadaAgendada = undefined
      transmitir(chamada())
    }, 500)
  })

  async function atender(
    pedido: PedidoDeNotificacao,
    socket: Pick<SocketDeNotificacoes, 'send'>,
  ): Promise<void> {
    switch (pedido.tipo) {
      case 'chamada.ler':
        socket.send(JSON.stringify(chamada()))
        return
      case 'passagens.recentes':
        socket.send(
          JSON.stringify({
            tipo: 'recentes',
            de: pedido.de,
            passagens: passagens.recentes(pedido.de).map(paraPainel),
          } satisfies EventoDeNotificacao),
        )
        return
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
        if (pedido.conhece && pedido.nome === undefined) {
          socket.send(
            JSON.stringify({
              tipo: 'resultado',
              ok: false,
              mensagem: 'Diga o nome da pessoa, ou escolha "Não".',
            } satisfies EventoDeNotificacao),
          )
          return
        }
        const confirmacao = nomear(
          pedido.id,
          pedido.conhece ? (pedido.nome ?? null) : null,
          pedido.pessoa,
        )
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
      case 'rosto.genero':
        rostos.definirGenero(pedido.nome, pedido.genero)
        break
      case 'rosto.esquecerAmostra':
        rostos.esquecerAmostra(pedido.id)
        break
      case 'biometria.comecar': {
        if (biometria === undefined) return
        const erro =
          biometria.cadastro.comecar(pedido.nome, pedido.fonte) ??
          (pedido.fonte === 'camera'
            ? biometria.coletar(pedido.camera, SEGUNDOS_DA_COLETA)
            : undefined)
        if (erro !== undefined) {
          biometria.cadastro.cancelar()
          responder(socket, false, erro)
        }
        return
      }
      case 'biometria.foto': {
        if (biometria === undefined) return
        const erro = biometria.analisar(
          String(Date.now()),
          Buffer.from(pedido.jpeg, 'base64'),
        )
        if (erro !== undefined) responder(socket, false, erro)
        return
      }
      case 'biometria.descartar':
        biometria?.cadastro.descartar(pedido.indice)
        return
      case 'biometria.salvar':
        if (biometria === undefined) return
        responder(socket, true, biometria.cadastro.salvar())
        break
      case 'biometria.cancelar':
        biometria?.cadastro.cancelar()
        return
      case 'push.vincular':
        push.vincular(pedido.assinatura, pedido.origem, pedido.nome)
        break
      case 'push.desvincular':
        push.desvincular(pedido.endpoint)
        break
      case 'push.renomear':
        push.renomear(pedido.endpoint, pedido.nome)
        break
      case 'whatsapp.conectar':
        // Não aguardado: o QR chega pelo evento `mudou`, segundos depois.
        void whatsapp.conectar()
        return
      case 'whatsapp.desconectar':
        await whatsapp.desconectar()
        return
      case 'whatsapp.numeros':
        whatsapp.definirNumeros(pedido.numeros)
        return
      case 'alexa.conectar':
        if (semAlexa) return
        // Sem sessão, o endereço do login chega pelo evento `mudou`.
        alexa.conectar()
        return
      case 'alexa.desconectar':
        alexa.desconectar()
        return
      case 'avisos.regras':
        if (regras === undefined) return
        regras.gravar(pedido.regras)
        responder(
          socket,
          true,
          'Regras de aviso salvas — valem a partir do próximo aviso.',
        )
        break
      case 'avisos.avaliar':
        if (regras === undefined) return
        // Só confere o que está na tela; nada é guardado.
        socket.send(
          JSON.stringify({
            tipo: 'avisos.alertas',
            alertas: avaliarRegrasDeAviso(
              normalizarRegras(pedido.regras),
              regras.maquina(),
            ),
          } satisfies EventoDeNotificacao),
        )
        return
      case 'invasao.canais':
        preferencias.gravar(CANAIS_DA_INVASAO, JSON.stringify(pedido.canais))
        break
      case 'veiculo.canais':
        preferencias.gravar(CANAIS_DO_VEICULO, JSON.stringify(pedido.canais))
        break
      case 'veiculo.renomear':
        if (veiculos === undefined) return
        responder(socket, true, veiculos.renomear(pedido.placa, pedido.nome))
        break
      case 'veiculo.esquecer':
        veiculos?.repositorio.esquecer(pedido.placa)
        break
      case 'veiculo.consultar':
        if (veiculos === undefined) return
        responder(socket, true, await veiculos.consultar(pedido.placa))
        break
      case 'campainha.canais':
        preferencias.gravar(CANAIS_DA_CAMPAINHA, JSON.stringify(pedido.canais))
        break
      case 'campainha.testar':
        await testarCampainha()
        socket.send(
          JSON.stringify({
            tipo: 'resultado',
            ok: true,
            mensagem: camera.vigiando
              ? 'Campainha tocada: Zelo, navegadores, Alexa, push e WhatsApp.'
              : 'Campainha tocada. Atenção: com a vigilância desligada, a câmera só toca a campainha com o painel dela aberto.',
          } satisfies EventoDeNotificacao),
        )
        return
      case 'sirene.testar':
        await testarSirene()
        socket.send(
          JSON.stringify({
            tipo: 'resultado',
            ok: true,
            mensagem: camera.vigiando
              ? 'Sirene tocada: Zelo, navegadores, Alexa, push e WhatsApp.'
              : 'Sirene tocada. Atenção: com a vigilância desligada, a zona de invasão só vale com o painel da câmera aberto.',
          } satisfies EventoDeNotificacao),
        )
        return
      case 'vigilancia': {
        // Sem `cameras`, o liga/desliga de sempre: a escolha fica como está.
        const cameras =
          pedido.cameras === undefined ? camera.vigiadas : pedido.cameras
        guardarVigilancia(preferencias, pedido.ligada, cameras)
        camera.vigiar(pedido.ligada, cameras)
        break
      }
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

  function responder(
    socket: Pick<SocketDeNotificacoes, 'send'>,
    ok: boolean,
    mensagem: string,
  ): void {
    socket.send(
      JSON.stringify({
        tipo: 'resultado',
        ok,
        mensagem,
      } satisfies EventoDeNotificacao),
    )
  }

  servidor.get(
    '/notificacoes',
    { websocket: true },
    (socket: SocketDeNotificacoes) => {
      sockets.add(socket)
      socket.send(JSON.stringify(estado()))
      if (biometria !== undefined) {
        socket.send(
          JSON.stringify(eventoDaBiometria(biometria.cadastro.retrato())),
        )
      }

      socket.on('message', (dados: unknown) => {
        let bruto: unknown
        try {
          bruto = JSON.parse(String(dados))
        } catch {
          bruto = undefined
        }
        const ref = refDoPedido(bruto)
        // As respostas deste pedido levam o `ref` dele: é assim que o cartão
        // clicado sabe que o "salvo" é dele.
        const resposta = ref === undefined ? socket : comRef(socket, ref)
        const lido = PedidoDeNotificacaoSchema.safeParse(bruto)
        if (!lido.success) {
          // Responde sempre (2026-10-05): calado, o botão parecia morto.
          resposta.send(
            JSON.stringify({
              tipo: 'resultado',
              ok: false,
              mensagem:
                'O Zelo não entendeu este pedido — recarregue a página e tente de novo.',
            } satisfies EventoDeNotificacao),
          )
          return
        }
        atender(lido.data, resposta).catch((erro: unknown) => {
          resposta.send(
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

/** A consulta da placa nos campos do painel — o que houver. */
function daConsulta(dados: DadosDaPlaca | undefined): {
  modelo?: string
  caracteristicas?: string
  fipe?: string
  fonte?: string
} {
  if (dados === undefined) return {}
  const modelo = marcaEModelo(dados)
  const linha = caracteristicas(dados)
  const fipe = dados.fipe?.[0]
  return {
    ...(modelo === undefined ? {} : { modelo }),
    ...(linha === undefined ? {} : { caracteristicas: linha }),
    ...(fipe === undefined ? {} : { fipe: `${fipe.modelo}: ${fipe.valor}` }),
    fonte: dados.fonte,
  }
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
  const ultima = passagens.ultimaComFoto()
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
        titulo: 'Teste do Zelo',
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

/** O `ref` de um pedido, lido do JSON cru — fora do schema, em qualquer tipo. */
export function refDoPedido(bruto: unknown): string | undefined {
  if (typeof bruto !== 'object' || bruto === null || !('ref' in bruto)) {
    return undefined
  }
  const { ref } = bruto
  return typeof ref === 'string' && ref.length > 0
    ? ref.slice(0, TAMANHO_DO_REF)
    : undefined
}

/** O socket que acrescenta o `ref` a cada `resultado` que manda. */
export function comRef(
  socket: Pick<SocketDeNotificacoes, 'send'>,
  ref: string,
): Pick<SocketDeNotificacoes, 'send'> {
  return {
    send(dados: string): void {
      const evento = JSON.parse(dados) as { tipo?: unknown }
      socket.send(
        evento.tipo === 'resultado'
          ? JSON.stringify({ ...evento, ref })
          : dados,
      )
    },
  }
}
