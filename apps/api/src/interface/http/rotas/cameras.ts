import type { FastifyInstance } from 'fastify'

import {
  PedidoDeCamerasSchema,
  type CameraEncontrada,
  type EventoDeCameras,
  type PedidoDeCameras,
} from '@zelo/contracts'

import {
  indicarFluxos,
  limitesDeCameras,
} from '../../../domain/services/limites-de-cameras.js'
import { casaNome } from '../../../domain/services/lugar-da-camera.js'
import {
  cameraSalvaDe,
  reenderecar,
  urlRtsp,
} from '../../../domain/services/reconhecer-camera.js'
import {
  buscarCameras,
  type Busca,
  type Encontrada,
} from '../../../infrastructure/camera/buscador-de-cameras.js'
import type { CamerasAoVivo } from '../../../infrastructure/camera/cameras-ao-vivo.js'
import type { CamerasSalvas } from '../../../infrastructure/camera/cameras-salvas.js'
import {
  nomeDaFamilia,
  sondarEndereco,
  type Credencial,
} from '../../../infrastructure/camera/sonda-de-camera.js'
import { testarRtsp } from '../../../infrastructure/camera/testador-de-rtsp.js'
import type { PerfilGravado } from '../../../domain/value-objects/perfil-de-maquina.js'

interface SocketDeCameras {
  send(dados: string): void
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

/** Com uma câmera RTSP ativa, a busca roda de tempos em tempos sozinha. */
const BUSCA_PERIODICA_MS = 10 * 60_000

/** Onde a última busca do dono fica guardada, ao lado das câmeras salvas. */
const ULTIMA_BUSCA = 'camera.busca'

interface Guardado {
  ler(chave: string): string | null
  gravar(chave: string, valor: string): void
}

/** A busca guardada — ou vazia, se o que está lá não é uma busca. */
function lerBusca(guardada: string | null): Busca {
  try {
    const lida = JSON.parse(guardada ?? 'null') as Partial<Busca> | null
    if (Array.isArray(lida?.redes) && Array.isArray(lida.encontradas)) {
      return { redes: lida.redes, encontradas: lida.encontradas }
    }
  } catch {
    // Guardado ilegível: começa do zero.
  }
  return { redes: [], encontradas: [] }
}

/**
 * `/cameras` — o "Config. Câmera": buscar câmeras na rede, testar a senha,
 * salvar, escolher qual o Zelo assiste.
 *
 * Por socket, como o resto do painel. A busca que o dono pede leva de 10 a
 * 30s (varre, pergunta e **abre o vídeo** de cada câmera); o painel vê cada
 * passo dela (`etapa`) e o resultado sem perguntar de novo.
 *
 * **Reconhecimento automático:** toda busca confere as câmeras salvas pelo
 * MAC; a que mudou de IP é atualizada, e se for a ativa a ponte reabre no
 * endereço novo. Roda no boot e a cada 10 minutos enquanto a ativa for RTSP.
 */
export function registrarRotasDeCameras(
  servidor: FastifyInstance,
  {
    cameras,
    aoVivo,
    preferencias,
    perfilGravado = () => null,
  }: {
    cameras: CamerasSalvas
    aoVivo: CamerasAoVivo
    /** Onde a última busca fica guardada. Sem isto, ela some ao reiniciar. */
    preferencias?: Guardado
    perfilGravado?: () => PerfilGravado | null
  },
): void {
  const sockets = new Set<SocketDeCameras>()
  // A busca do dono sobrevive a reiniciar a API: a de rotina, rasa, tomava o
  // lugar dela a cada reinício, e o DVR Intelbras — que só a profunda acha,
  // na rede de cima — sumia da lista (2026-10-05).
  let busca: Busca = lerBusca(preferencias?.ler(ULTIMA_BUSCA) ?? null)
  let buscando: Promise<void> | undefined
  let etapa: string | undefined
  let profundaEmCurso = false

  /** As conexões com a ponte seguem a lista salva — todas, ao mesmo tempo. */
  const sincronizar = (): void => {
    aoVivo.sincronizar(cameras.fontes(), cameras.ativa().id)
  }
  sincronizar()

  // A voz: "abra a câmera do quintal" torna a do quintal principal, e o
  // painel aberto passa para ela pelo estado que sai daqui.
  aoVivo.definirCatalogo({
    escolherPorNome: (nome) => {
      const achada = cameras
        .listar()
        .find((camera) => casaNome(nome, camera.nome))
      if (achada === undefined) return undefined
      cameras.ativar(achada.id)
      sincronizar()
      transmitir()
      return achada.nome
    },
    nomes: () => cameras.listar().map((camera) => camera.nome),
  })

  function estado(): EventoDeCameras {
    const salvas = cameras.listar()
    const perfil = perfilGravado()
    const vigiadas = aoVivo.vigiando ? aoVivo.vigiadas : []
    return {
      tipo: 'estado',
      cameras: cameras
        .paraPainel()
        .map((camera) =>
          vigiadas === null || vigiadas.includes(camera.id)
            ? { ...camera, vigiada: true }
            : camera,
        ),
      limites: limitesDeCameras(perfil),
      encontradas: busca.encontradas.map((vista): CameraEncontrada => {
        const salva = cameraSalvaDe(vista, salvas)
        const enderecos = [vista.ip, ...(vista.ips ?? [])]
        // Cada vídeo do aparelho é uma câmera à parte (os canais do DVR): o
        // que já foi salvo se reconhece pelo endereço inteiro.
        const indicados =
          vista.fluxos === undefined
            ? undefined
            : indicarFluxos(vista.fluxos, perfil?.perfil ?? null)
        const fluxos = indicados?.map((fluxo) => {
          const dona = salvas.find(
            (camera) =>
              camera.tipo === 'rtsp' &&
              camera.ip !== undefined &&
              enderecos.includes(camera.ip) &&
              (camera.porta ?? 554) === fluxo.porta &&
              camera.caminho === fluxo.caminho,
          )
          return dona === undefined ? fluxo : { ...fluxo, configurada: dona.id }
        })
        return {
          ...vista,
          ...(fluxos === undefined ? {} : { fluxos }),
          ...(salva === undefined ? {} : { configurada: salva.id }),
        }
      }),
      buscando: buscando !== undefined,
      ...(buscando === undefined || etapa === undefined ? {} : { etapa }),
      redes: busca.redes,
    }
  }

  function transmitir(evento: EventoDeCameras = estado()): void {
    const texto = JSON.stringify(evento)
    for (const socket of sockets) {
      try {
        socket.send(texto)
      } catch {
        // Socket morrendo; o `close` o tira do conjunto.
      }
    }
  }

  /** O que a última busca profunda soube de cada aparelho, pelo MAC ou IP. */
  const chaveDe = (vista: Encontrada): string => vista.mac ?? vista.ip

  /**
   * `profunda`: a que o dono pediu — redes vizinhas e o vídeo de cada câmera.
   * A de rotina só confere os IPs, e guarda o que a profunda já descobriu.
   */
  function buscar(
    opcoes: { profunda?: boolean; credencial?: Credencial } = {},
  ): Promise<void> {
    // O dono pediu no meio da busca de rotina: a dele vem logo depois, e não
    // é engolida por ela (que não abre vídeo nenhum).
    if (
      buscando !== undefined &&
      opcoes.profunda === true &&
      !profundaEmCurso
    ) {
      return buscando.then(() => buscar(opcoes))
    }
    buscando ??= (async () => {
      profundaEmCurso = opcoes.profunda === true
      etapa = 'começando…'
      transmitir()
      try {
        const salvas = cameras.listar().filter((salva) => salva.tipo === 'rtsp')
        const nova = await buscarCameras(
          opcoes.profunda === true
            ? {
                profunda: true,
                ...(opcoes.credencial === undefined
                  ? {}
                  : { credencial: opcoes.credencial }),
                // A senha salva de um aparelho só é tentada nele mesmo.
                credenciaisSalvas: new Map(
                  salvas.flatMap((salva) =>
                    salva.ip !== undefined &&
                    salva.usuario !== undefined &&
                    salva.usuario !== '' &&
                    salva.senha !== undefined
                      ? [
                          [
                            salva.ip,
                            { usuario: salva.usuario, senha: salva.senha },
                          ] as const,
                        ]
                      : [],
                  ),
                ),
                redesExtras: salvas.flatMap((salva) =>
                  salva.ip === undefined
                    ? []
                    : [salva.ip.split('.').slice(0, 3).join('.')],
                ),
                conhecidos: salvas.flatMap((salva) =>
                  salva.ip === undefined ? [] : [salva.ip],
                ),
                aoAvancar: (passo) => {
                  etapa = passo
                  transmitir()
                },
              }
            : {},
        )
        if (opcoes.profunda === true) {
          busca = nova
          preferencias?.gravar(ULTIMA_BUSCA, JSON.stringify(busca))
        } else {
          const sabidas = new Map(
            busca.encontradas.map((vista) => [chaveDe(vista), vista]),
          )
          busca = {
            // A de rotina não vê a rede de cima: o que a profunda achou lá fica.
            redes: [...new Set([...nova.redes, ...busca.redes])],
            encontradas: [
              ...nova.encontradas.map((vista) => {
                const antes = sabidas.get(chaveDe(vista))
                sabidas.delete(chaveDe(vista))
                if (antes?.fluxos === undefined) return vista
                // O endereço principal é o que a câmera declarou — se ela
                // ainda responde nele.
                const enderecos = [vista.ip, ...(vista.ips ?? [])]
                const principal = enderecos.includes(antes.ip)
                  ? antes.ip
                  : vista.ip
                const outros = enderecos.filter((ip) => ip !== principal)
                const { ips: _ips, ...resto } = vista
                return {
                  ...resto,
                  ip: principal,
                  ...(outros.length === 0 ? {} : { ips: outros }),
                  ...(antes.familia === undefined
                    ? {}
                    : { familia: antes.familia }),
                  fluxos: antes.fluxos,
                }
              }),
              ...[...sabidas.values()].filter(
                (vista) =>
                  !nova.redes.includes(
                    `${vista.ip.split('.').slice(0, 3).join('.')}.0/24`,
                  ),
              ),
            ],
          }
        }
        let mudou = false
        for (const mudada of reenderecar(busca.encontradas, cameras.listar())) {
          cameras.salvar(mudada)
          servidor.log.info(
            { camera: mudada.nome, ip: mudada.ip },
            'câmera reconhecida pelo MAC num IP novo',
          )
          mudou = true
        }
        if (mudou) sincronizar()
      } catch (erro) {
        servidor.log.warn({ erro }, 'câmera: a busca falhou')
      }
    })().finally(() => {
      buscando = undefined
      etapa = undefined
      profundaEmCurso = false
      transmitir()
    })
    return buscando
  }

  async function atender(
    pedido: PedidoDeCameras,
    socket: SocketDeCameras,
  ): Promise<void> {
    const responder = (ok: boolean, mensagem: string): void => {
      socket.send(
        JSON.stringify({
          tipo: 'resultado',
          ok,
          mensagem,
        } satisfies EventoDeCameras),
      )
    }

    switch (pedido.tipo) {
      case 'buscar': {
        const senha = pedido.senha ?? ''
        await buscar({
          profunda: true,
          ...(senha === ''
            ? {}
            : {
                credencial: {
                  usuario: (pedido.usuario ?? '').trim() || 'admin',
                  senha,
                },
              }),
        })
        return
      }
      case 'testar': {
        const { senha, ...dados } = pedido.rtsp
        // Senha vazia: a da câmera salva neste IP, se houver.
        const salva = cameras
          .listar()
          .find((camera) => camera.tipo === 'rtsp' && camera.ip === dados.ip)
        const url = urlRtsp({
          id: '',
          nome: '',
          tipo: 'rtsp',
          ...dados,
          senha: senha === '' ? (salva?.senha ?? '') : senha,
        })
        if (url === undefined) return
        const resultado = await testarRtsp(url, dados.transporte)
        if (resultado.ok || resultado.mensagem.startsWith('ffprobe')) {
          responder(resultado.ok, resultado.mensagem)
          return
        }
        // Não abriu: pergunta à própria câmera qual é o endereço dela. A senha
        // só vai junto se acabou de abrir o vídeo — recusada, não se repete.
        const sondagem = await sondarEndereco(
          dados.ip,
          resultado.abriu && dados.usuario !== ''
            ? {
                usuario: dados.usuario,
                senha: senha === '' ? (salva?.senha ?? '') : senha,
              }
            : undefined,
        )
        const certo = sondagem.fluxos.find(
          (fluxo) => fluxo.serve && fluxo.caminho !== dados.caminho,
        )
        if (certo === undefined) {
          responder(false, resultado.mensagem)
          return
        }
        const tamanho =
          certo.largura === undefined
            ? ''
            : ` ${String(certo.largura)}x${String(certo.altura)}`
        socket.send(
          JSON.stringify({
            tipo: 'resultado',
            ok: false,
            mensagem: resultado.abriu
              ? `${resultado.mensagem} Mas esta câmera tem outro vídeo que serve: ${certo.nome}, ${certo.codec.toUpperCase()}${tamanho}.`
              : `Não abriu com esse endereço. Esta câmera é ${nomeDaFamilia(sondagem.familia)}: ${
                  certo.usuario === ''
                    ? 'ela não usa esse usuário nem esse caminho — a credencial vai dentro do endereço'
                    : 'o caminho dela é outro'
                }. O endereço que ela mesma informa abriu: ${certo.codec.toUpperCase()}${tamanho} por ${certo.transporte.toUpperCase()}.`,
            sugestao: {
              ip: sondagem.ipDeclarado ?? dados.ip,
              porta: certo.porta,
              caminho: certo.caminho,
              usuario: certo.usuario,
              transporte: certo.transporte,
            },
          } satisfies EventoDeCameras),
        )
        return
      }
      case 'salvar': {
        const vista = busca.encontradas.find(
          (achada) =>
            achada.ip === pedido.rtsp.ip ||
            achada.ips?.includes(pedido.rtsp.ip) === true,
        )
        const mac = pedido.mac ?? vista?.mac
        // Outro canal do mesmo DVR, sem senha digitada: a que já está salva
        // para aquele aparelho e usuário.
        const emprestada =
          pedido.id === undefined &&
          pedido.rtsp.senha === '' &&
          pedido.rtsp.usuario !== ''
            ? cameras
                .listar()
                .find(
                  (outra) =>
                    outra.tipo === 'rtsp' &&
                    outra.ip === pedido.rtsp.ip &&
                    outra.usuario === pedido.rtsp.usuario,
                )?.senha
            : undefined
        const salva = cameras.salvar({
          ...(pedido.id === undefined ? {} : { id: pedido.id }),
          nome: pedido.nome,
          tipo: 'rtsp',
          ...pedido.rtsp,
          ...(emprestada === undefined ? {} : { senha: emprestada }),
          ...(mac === undefined ? {} : { mac }),
          ...(vista?.fabricante === undefined
            ? {}
            : { fabricante: vista.fabricante }),
          ...(vista?.modelo === undefined ? {} : { modelo: vista.modelo }),
          ...(pedido.zonaDaPorta === undefined
            ? {}
            : { zonaDaPorta: pedido.zonaDaPorta }),
          ...(pedido.abaixar === undefined ? {} : { abaixar: pedido.abaixar }),
        })
        sincronizar()
        responder(true, `${salva.nome} salva.`)
        break
      }
      case 'salvarYoosee': {
        const salva = cameras.salvar({
          ...(pedido.id === undefined ? {} : { id: pedido.id }),
          nome: pedido.nome,
          tipo: 'yoosee',
          dispositivo: pedido.dispositivo,
          ...(pedido.mac === undefined ? {} : { mac: pedido.mac }),
          ...(pedido.zonaDaPorta === undefined
            ? {}
            : { zonaDaPorta: pedido.zonaDaPorta }),
          ...(pedido.abaixar === undefined ? {} : { abaixar: pedido.abaixar }),
        })
        sincronizar()
        responder(true, `${salva.nome} salva.`)
        break
      }
      case 'ativar': {
        const ativada = cameras.ativar(pedido.id)
        if (ativada === undefined) {
          responder(false, 'Essa câmera não existe mais.')
          return
        }
        sincronizar()
        responder(
          true,
          `${ativada.nome} é a principal: a voz move esta, e o painel abre nela.`,
        )
        break
      }
      case 'zona': {
        const salva = cameras.listar().find((item) => item.id === pedido.id)
        if (salva === undefined) return
        const qual = pedido.qual ?? 'porta'
        if (qual === 'todas') {
          // As duas de uma vez — e desenhar de novo começa ligada.
          const {
            zonaDaPortaDesligada: _p,
            zonaDeInvasaoDesligada: _i,
            ...resto
          } = salva
          cameras.trocar({ ...resto, zonaDaPorta: '', zonaDeInvasao: '' })
          aoVivo.ponte(salva.id)?.definirZona('', 'porta')
          aoVivo.ponte(salva.id)?.definirZona('', 'invasao')
          responder(
            true,
            `Zonas da ${salva.nome} apagadas: nada de campainha nem sirene nela.`,
          )
          break
        }
        const campo = qual === 'invasao' ? 'zonaDeInvasao' : 'zonaDaPorta'
        const desligada =
          qual === 'invasao' ? 'zonaDeInvasaoDesligada' : 'zonaDaPortaDesligada'
        // Vazia fica salva **vazia**: ausente, a ponte usava a do `.env`, e a
        // zona apagada voltava (2026-10-02). Desenhada de novo, nasce ligada.
        const { [desligada]: _desligada, ...resto } = salva
        cameras.trocar({ ...resto, [campo]: pedido.zonaDaPorta })
        aoVivo.ponte(salva.id)?.definirZona(pedido.zonaDaPorta, qual)
        responder(
          true,
          pedido.zonaDaPorta === ''
            ? `Zona ${qual === 'invasao' ? 'de invasão' : 'da porta'} da ${salva.nome} apagada.`
            : qual === 'invasao'
              ? `Zona de invasão da ${salva.nome} salva: quem pisar nela dispara a sirene.`
              : `Zona da porta da ${salva.nome} salva.`,
        )
        break
      }
      case 'zonaLigada': {
        const salva = cameras.listar().find((item) => item.id === pedido.id)
        if (salva === undefined) return
        const campo =
          pedido.qual === 'invasao'
            ? 'zonaDeInvasaoDesligada'
            : 'zonaDaPortaDesligada'
        const { [campo]: _antiga, ...resto } = salva
        cameras.trocar(pedido.ligada ? resto : { ...resto, [campo]: true })
        const desenho =
          (pedido.qual === 'invasao'
            ? salva.zonaDeInvasao
            : salva.zonaDaPorta) ?? ''
        aoVivo
          .ponte(salva.id)
          ?.definirZona(pedido.ligada ? desenho : '', pedido.qual)
        const nome = pedido.qual === 'invasao' ? 'de invasão' : 'da porta'
        responder(
          true,
          pedido.ligada
            ? `Zona ${nome} da ${salva.nome} ligada.`
            : `Zona ${nome} da ${salva.nome} desligada — o desenho fica salvo.`,
        )
        break
      }
      case 'alvos': {
        const salva = cameras.listar().find((item) => item.id === pedido.id)
        if (salva === undefined) return
        const {
          vigiarPessoas: _pessoas,
          vigiarVeiculos: _veiculos,
          ...resto
        } = salva
        cameras.trocar({
          ...resto,
          ...(pedido.pessoas ? {} : { vigiarPessoas: false }),
          ...(pedido.veiculos ? {} : { vigiarVeiculos: false }),
        })
        aoVivo.ponte(salva.id)?.definirAlvos(pedido.pessoas, pedido.veiculos)
        const alvos = [
          ...(pedido.pessoas ? ['pessoas'] : []),
          ...(pedido.veiculos ? ['veículos'] : []),
        ].join(' e ')
        responder(
          true,
          alvos === ''
            ? `${salva.nome}: reconhecimento desligado — só o vídeo.`
            : `${salva.nome}: vigiando ${alvos}.`,
        )
        break
      }
      case 'reiniciar':
        aoVivo.reiniciar(pedido.id)
        responder(true, 'Reiniciando a câmera — leva de 3 a 15 segundos.')
        return
      case 'remover':
        if (!cameras.remover(pedido.id)) {
          responder(false, 'Escolha outra principal antes de remover esta.')
          return
        }
        sincronizar()
        break
    }
    transmitir()
  }

  servidor.get('/cameras', { websocket: true }, (socket: SocketDeCameras) => {
    sockets.add(socket)
    socket.send(JSON.stringify(estado()))

    socket.on('message', (dados: unknown) => {
      let pedido: PedidoDeCameras
      try {
        pedido = PedidoDeCamerasSchema.parse(JSON.parse(String(dados)))
      } catch {
        return
      }
      atender(pedido, socket).catch((erro: unknown) => {
        socket.send(
          JSON.stringify({
            tipo: 'resultado',
            ok: false,
            mensagem: erro instanceof Error ? erro.message : 'falha inesperada',
          } satisfies EventoDeCameras),
        )
      })
    })

    const sair = (): void => {
      sockets.delete(socket)
    }
    socket.on('close', sair)
    socket.on('error', sair)
  })

  // Reconhecimento automático: no boot e de tempos em tempos, só quando a
  // ativa é RTSP — a Yoosee acha a câmera sozinha, pela nuvem dela.
  const vigiar = (): void => {
    if (cameras.ativa().tipo === 'rtsp') void buscar()
  }
  const inicial = setTimeout(vigiar, 5_000)
  const periodica = setInterval(vigiar, BUSCA_PERIODICA_MS)
  servidor.addHook('onClose', (_instancia, pronto) => {
    clearTimeout(inicial)
    clearInterval(periodica)
    pronto()
  })
}
