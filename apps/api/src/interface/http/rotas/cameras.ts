import type { FastifyInstance } from 'fastify'

import {
  PedidoDeCamerasSchema,
  type CameraEncontrada,
  type EventoDeCameras,
  type PedidoDeCameras,
} from '@zelo/contracts'

import { casaNome } from '../../../domain/services/lugar-da-camera.js'
import {
  cameraSalvaDe,
  reenderecar,
  urlRtsp,
} from '../../../domain/services/reconhecer-camera.js'
import {
  buscarCameras,
  type Busca,
} from '../../../infrastructure/camera/buscador-de-cameras.js'
import type { CamerasAoVivo } from '../../../infrastructure/camera/cameras-ao-vivo.js'
import type { CamerasSalvas } from '../../../infrastructure/camera/cameras-salvas.js'
import { testarRtsp } from '../../../infrastructure/camera/testador-de-rtsp.js'

interface SocketDeCameras {
  send(dados: string): void
  on(evento: 'message', ouvinte: (dados: unknown) => void): void
  on(evento: 'close' | 'error', ouvinte: () => void): void
}

/** Com uma câmera RTSP ativa, a busca roda de tempos em tempos sozinha. */
const BUSCA_PERIODICA_MS = 10 * 60_000

/**
 * `/cameras` — o "Config. Câmera": buscar câmeras na rede, testar a senha,
 * salvar, escolher qual o Zelo assiste.
 *
 * Por socket, como o resto do painel. A busca leva uns 5s, e o painel vê o
 * "buscando…" e o resultado sem perguntar de novo.
 *
 * **Reconhecimento automático:** toda busca confere as câmeras salvas pelo
 * MAC; a que mudou de IP é atualizada, e se for a ativa a ponte reabre no
 * endereço novo. Roda no boot e a cada 10 minutos enquanto a ativa for RTSP.
 */
export function registrarRotasDeCameras(
  servidor: FastifyInstance,
  { cameras, aoVivo }: { cameras: CamerasSalvas; aoVivo: CamerasAoVivo },
): void {
  const sockets = new Set<SocketDeCameras>()
  let busca: Busca = { redes: [], encontradas: [] }
  let buscando: Promise<void> | undefined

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
    return {
      tipo: 'estado',
      cameras: cameras.paraPainel(),
      encontradas: busca.encontradas.map((vista): CameraEncontrada => {
        const salva = cameraSalvaDe(vista, salvas)
        return salva === undefined ? vista : { ...vista, configurada: salva.id }
      }),
      buscando: buscando !== undefined,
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

  function buscar(): Promise<void> {
    buscando ??= (async () => {
      transmitir()
      try {
        busca = await buscarCameras()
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
      case 'buscar':
        await buscar()
        return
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
        responder(resultado.ok, resultado.mensagem)
        return
      }
      case 'salvar': {
        const vista = busca.encontradas.find(
          (achada) => achada.ip === pedido.rtsp.ip,
        )
        const mac = pedido.mac ?? vista?.mac
        const salva = cameras.salvar({
          ...(pedido.id === undefined ? {} : { id: pedido.id }),
          nome: pedido.nome,
          tipo: 'rtsp',
          ...pedido.rtsp,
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
