import { networkInterfaces } from 'node:os'

import type { FastifyInstance } from 'fastify'

import {
  PedidoDeCamerasSchema,
  type CameraEncontrada,
  type EventoDeCameras,
  type FluxoEncontrado,
  type PedidoDeCameras,
} from '@zelo/contracts'

import {
  indicarFluxos,
  limitesDeCameras,
} from '../../../domain/services/limites-de-cameras.js'
import {
  entramSemAlvo,
  estaVigiada,
} from '../../../domain/services/alvos-da-vigilancia.js'
import { casaNome } from '../../../domain/services/lugar-da-camera.js'
import { escolherConexao } from '../../../domain/services/melhor-conexao.js'
import {
  cameraSalvaDe,
  mudarDeEndereco,
  reenderecar,
  urlRtsp,
  type CameraSalva,
} from '../../../domain/services/reconhecer-camera.js'
import {
  buscarCameras,
  enderecoResponde,
  redesLocais,
  type Busca,
  type Encontrada,
} from '../../../infrastructure/camera/buscador-de-cameras.js'
import type { CamerasAoVivo } from '../../../infrastructure/camera/cameras-ao-vivo.js'
import type { CamerasSalvas } from '../../../infrastructure/camera/cameras-salvas.js'
import {
  medirConexao,
  medirLatencia,
} from '../../../infrastructure/camera/medidor-de-conexao.js'
import {
  reencontrarCamera,
  type Reencontro,
} from '../../../infrastructure/camera/reencontrar-camera.js'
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

/**
 * De quanto em quanto tempo o Zelo confere se as câmeras salvas ainda
 * respondem no endereço delas — **uma conexão por aparelho**. Era uma
 * varredura da rede inteira a cada 10 minutos, e ela derrubava o vídeo de
 * toda câmera aberta (2026-10-06).
 */
const CONFERENCIA_MS = 10 * 60_000
/** De quanto em quanto tempo se olha quem está fora do ar com alguém vendo. */
const OLHADA_MS = 30_000
/** Fora do ar por isto, com alguém contando com ela: confere o endereço. */
const FORA_ANTES_DE_PROCURAR_MS = 60_000
/**
 * Entre duas procuras do mesmo aparelho que não foi achado: 5 minutos, e
 * dobrando até uma hora. Câmera desligada da tomada não vira varredura atrás
 * de varredura.
 */
const ESPERA_DA_PROCURA_MS = 5 * 60_000
const ESPERA_MAXIMA_DA_PROCURA_MS = 60 * 60_000

/** Onde a última busca do dono fica guardada, ao lado das câmeras salvas. */
const ULTIMA_BUSCA = 'camera.busca'

/**
 * As zonas que o dono desenha numa câmera: onde o desenho fica salvo, a marca
 * de desligada, e como a resposta a chama.
 */
const ZONAS = {
  porta: {
    campo: 'zonaDaPorta',
    desligada: 'zonaDaPortaDesligada',
    nome: 'da porta',
  },
  invasao: {
    campo: 'zonaDeInvasao',
    desligada: 'zonaDeInvasaoDesligada',
    nome: 'de invasão',
  },
  // Spec E3.6: o que fica quase inteiro dentro dela não conta.
  ignorar: {
    campo: 'zonaDeIgnorar',
    desligada: 'zonaDeIgnorarDesligada',
    nome: 'de ignorar',
  },
} as const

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
 * Por socket, como o resto do painel. A busca que o dono pede leva perto de
 * um minuto (varre em ritmo, pergunta e **abre o vídeo** de cada câmera); o
 * painel vê cada passo dela (`etapa`) e o resultado sem perguntar de novo.
 * Depois dela, em segundo plano, a medição da melhor conexão de cada vídeo.
 *
 * **Câmera que mudou de IP:** no boot, a cada 10 minutos e quando uma câmera
 * que alguém está vendo passa de um minuto fora do ar, o Zelo confere se o
 * endereço salvo ainda responde — uma conexão por aparelho. Não respondendo,
 * procura o aparelho na rede dele (`reencontrar-camera.ts`) e troca o
 * endereço das salvas; a ponte reabre no novo. O botão "procurar de novo" faz
 * o mesmo na hora.
 *
 * **Uma coisa de cada vez na rede:** busca e procura passam pela mesma fila.
 */
/** O que as outras rotas pedem às câmeras salvas. */
export interface RotasDeCameras {
  /**
   * Liga ou desliga a vigilância contínua — e devolve a detecção de pessoas e
   * veículos à câmera que entra nela sem nada para detectar (`entramSemAlvo`).
   */
  vigiar(ligada: boolean, escolhidas?: readonly string[] | null): void
}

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
): RotasDeCameras {
  const sockets = new Set<SocketDeCameras>()
  // A busca do dono sobrevive a reiniciar a API: a de rotina, rasa, tomava o
  // lugar dela a cada reinício, e o DVR Intelbras — que só a profunda acha,
  // na rede de cima — sumia da lista (2026-10-05).
  let busca: Busca = lerBusca(preferencias?.ler(ULTIMA_BUSCA) ?? null)
  /** Buscas e procuras, uma atrás da outra — nunca duas na rede. */
  let fila: Promise<unknown> = Promise.resolve()
  let emCurso = 0
  let buscaPedida = false
  let etapa: string | undefined
  /** A medição em curso; outra busca a aposenta. */
  let medicao = 0
  let medindo: string | undefined
  let aviso: string | undefined
  /** Endereço salvo → os aparelhos que já recusaram a senha dele. */
  const recusados = new Map<string, Set<string>>()
  /** Endereço salvo → quando procurar de novo, e de quanto é a espera. */
  const procuras = new Map<string, { proxima: number; espera: number }>()
  /** Câmera → desde quando está fora do ar com alguém contando com ela. */
  const foraDesde = new Map<string, number>()
  let conferindo = false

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
      buscando: emCurso > 0,
      ...(emCurso === 0 || etapa === undefined ? {} : { etapa }),
      ...(medindo === undefined ? {} : { medindo }),
      ...(aviso === undefined ? {} : { aviso }),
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

  /** O passo em que a busca (ou a procura) está, à vista do painel. */
  const avancar = (passo: string): void => {
    etapa = passo
    transmitir()
  }

  /**
   * Põe na fila o que mexe com a rede. Enquanto houver algo nela o painel
   * mostra o "buscando…" com a etapa — inclusive na procura automática.
   */
  function emSerie<T>(tarefa: () => Promise<T>): Promise<T | undefined> {
    emCurso += 1
    transmitir()
    const feita = fila
      .then(tarefa)
      .catch((erro: unknown) => {
        servidor.log.warn({ erro }, 'câmera: a busca falhou')
        return undefined
      })
      .finally(() => {
        emCurso -= 1
        if (emCurso === 0) etapa = undefined
        transmitir()
      })
    fila = feita
    return feita
  }

  const prefixoDe = (ip: string): string => ip.split('.').slice(0, 3).join('.')

  /**
   * A busca que o dono pediu: a rede do PC, as vizinhas e o vídeo de cada
   * câmera. Pedida duas vezes seguidas, é uma só.
   */
  function buscar(credencial?: Credencial): Promise<unknown> {
    if (buscaPedida) return fila
    buscaPedida = true
    return emSerie(async () => {
      try {
        // A medição da busca anterior não disputa a rede com esta.
        medicao += 1
        medindo = undefined
        avancar('começando…')
        const salvas = cameras.listar().filter((salva) => salva.tipo === 'rtsp')
        // As redes da última busca valem de novo se o PC ainda está no mesmo
        // lugar: o `tracert` que descobre a rede de cima falha com a internet
        // ruim, e o DVR sumia da busca junto.
        const aqui = redesLocais(networkInterfaces()).map(
          (rede) => `${rede.prefixo}.0/24`,
        )
        const deAntes = busca.redes.some((rede) => aqui.includes(rede))
          ? busca.redes.map((rede) => rede.replace(/\.0\/24$/, ''))
          : []
        busca = await buscarCameras({
          profunda: true,
          ...(credencial === undefined ? {} : { credencial }),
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
          redesExtras: [
            ...salvas.flatMap((salva) =>
              salva.ip === undefined ? [] : [prefixoDe(salva.ip)],
            ),
            ...deAntes,
          ],
          conhecidos: salvas.flatMap((salva) =>
            salva.ip === undefined ? [] : [salva.ip],
          ),
          aoAvancar: avancar,
        })
        preferencias?.gravar(ULTIMA_BUSCA, JSON.stringify(busca))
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
        // Em segundo plano: a lista já está na tela, os números vão chegando.
        void medirConexoes(credencial)
      } finally {
        buscaPedida = false
      }
    })
  }

  /** Troca uma câmera achada por outra versão dela, e conta ao painel. */
  const trocarVista = (
    ip: string,
    mudar: (vista: Encontrada) => Encontrada,
  ): void => {
    busca = {
      ...busca,
      encontradas: busca.encontradas.map((vista) =>
        vista.ip === ip ? mudar(vista) : vista,
      ),
    }
    transmitir()
  }

  /** A senha de um vídeo achado: a da busca, ou a já salva daquele aparelho. */
  const senhaDoFluxo = (
    vista: Encontrada,
    fluxo: FluxoEncontrado,
    credencial: Credencial | undefined,
  ): string | undefined => {
    if (fluxo.usuario === '') return ''
    if (credencial?.usuario === fluxo.usuario) return credencial.senha
    const enderecos = [vista.ip, ...(vista.ips ?? [])]
    return cameras
      .listar()
      .find(
        (salva) =>
          salva.tipo === 'rtsp' &&
          salva.ip !== undefined &&
          enderecos.includes(salva.ip) &&
          salva.usuario === fluxo.usuario &&
          salva.senha !== undefined &&
          salva.senha !== '',
      )?.senha
  }

  /**
   * A melhor conexão de cada vídeo achado (pedido do Jose em 2026-10-06):
   * quanto a câmera demora a responder e, por TCP e por UDP, quantos quadros
   * chegam, com que taxa, quanto demora a abrir e quantos pacotes se perdem.
   *
   * **Sem pesar:** um vídeo de cada vez, 2,5 s cada, só contando pacotes — o
   * ffprobe não decodifica nada. Vídeo que pede senha sem haver uma à mão não
   * é medido: seria uma tentativa de login errada.
   */
  async function medirConexoes(
    credencial: Credencial | undefined,
  ): Promise<void> {
    medicao += 1
    const minha = medicao
    const vigente = (): boolean => minha === medicao
    const alvos = busca.encontradas.flatMap((vista) =>
      (vista.fluxos ?? [])
        .filter((fluxo) => fluxo.serve)
        .map((fluxo) => ({ vista, fluxo })),
    )
    const medidos = new Set<string>()
    let feitos = 0
    try {
      for (const { vista, fluxo } of alvos) {
        if (!vigente()) return
        feitos += 1
        medindo = `medindo a conexão de ${vista.ip} — vídeo ${String(feitos)} de ${String(alvos.length)}…`
        transmitir()
        if (!medidos.has(vista.ip)) {
          medidos.add(vista.ip)
          const latenciaMs = await medirLatencia(vista.ip, fluxo.porta)
          if (!vigente()) return
          if (latenciaMs !== undefined) {
            trocarVista(vista.ip, (atual) => ({ ...atual, latenciaMs }))
          }
        }
        const senha = senhaDoFluxo(vista, fluxo, credencial)
        const url =
          senha === undefined
            ? undefined
            : urlRtsp({
                id: '',
                nome: '',
                tipo: 'rtsp',
                ip: vista.ip,
                porta: fluxo.porta,
                caminho: fluxo.caminho,
                usuario: fluxo.usuario,
                senha,
              })
        if (url === undefined) continue
        const medidas = [await medirConexao(url, 'tcp')]
        if (!vigente()) return
        medidas.push(await medirConexao(url, 'udp'))
        if (!vigente()) return
        const melhor = escolherConexao(medidas)
        trocarVista(vista.ip, (atual) => ({
          ...atual,
          ...(atual.fluxos === undefined
            ? {}
            : {
                fluxos: atual.fluxos.map((outro) =>
                  outro.porta === fluxo.porta && outro.caminho === fluxo.caminho
                    ? {
                        ...outro,
                        medidas,
                        transporte: melhor?.transporte ?? outro.transporte,
                      }
                    : outro,
                ),
              }),
        }))
      }
      preferencias?.gravar(ULTIMA_BUSCA, JSON.stringify(busca))
    } catch (erro) {
      servidor.log.warn({ erro }, 'câmera: a medição da conexão falhou')
    } finally {
      if (vigente()) {
        medindo = undefined
        transmitir()
      }
    }
  }

  /** "Canal 1, Canal 2 e Canal 3". */
  const juntar = (nomes: readonly string[]): string =>
    nomes.length <= 1
      ? nomes.join('')
      : `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1) ?? ''}`

  /**
   * Procura o aparelho que estava em `ip` e, achando, troca o endereço de
   * **todas** as salvas dele — os canais do DVR mudam juntos.
   */
  async function reencontrar(ip: string): Promise<Reencontro | undefined> {
    const salvas = cameras.listar()
    const primeira = salvas.find(
      (salva) => salva.tipo === 'rtsp' && salva.ip === ip,
    )
    if (primeira === undefined) return undefined
    const jaRecusaram = recusados.get(ip) ?? new Set<string>()
    recusados.set(ip, jaRecusaram)
    const achado = await reencontrarCamera(
      primeira,
      salvas,
      jaRecusaram,
      avancar,
    )
    if (achado.situacao !== 'mudou' || achado.ip === undefined) return achado
    const mudadas = mudarDeEndereco(salvas, ip, achado.ip)
    for (const mudada of mudadas) cameras.salvar(mudada)
    sincronizar()
    recusados.delete(ip)
    procuras.delete(ip)
    const nomes = juntar(mudadas.map((mudada) => mudada.nome))
    const hora = new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    })
    aviso = `${nomes} ${mudadas.length === 1 ? 'mudou' : 'mudaram'} de ${ip} para ${achado.ip} às ${hora} — endereço atualizado.`
    servidor.log.info(
      {
        cameras: mudadas.map((mudada) => mudada.nome),
        de: ip,
        para: achado.ip,
      },
      'câmera achada num IP novo',
    )
    return {
      ...achado,
      mensagem:
        mudadas.length === 1
          ? `${achado.mensagem} Endereço atualizado.`
          : `O aparelho mudou de ${ip} para ${achado.ip}: ${nomes} atualizadas.`,
    }
  }

  /** Os aparelhos das câmeras RTSP salvas: endereço → porta do RTSP. */
  const aparelhos = (): Map<string, number> => {
    const lista = new Map<string, number>()
    for (const salva of cameras.listar()) {
      if (salva.tipo !== 'rtsp' || salva.ip === undefined) continue
      if (!lista.has(salva.ip)) lista.set(salva.ip, salva.porta ?? 554)
    }
    return lista
  }

  /**
   * Confere se cada aparelho salvo (ou só os de `quais`) responde no endereço
   * dele; o que não responde é procurado na rede. É o que roda sozinho.
   */
  async function conferir(quais?: ReadonlySet<string>): Promise<void> {
    if (conferindo) return
    conferindo = true
    try {
      for (const [ip, porta] of aparelhos()) {
        if (quais !== undefined && !quais.has(ip)) continue
        const marca = procuras.get(ip)
        if (marca !== undefined && Date.now() < marca.proxima) continue
        if (await enderecoResponde(ip, porta)) {
          procuras.delete(ip)
          continue
        }
        const espera = Math.min(
          marca === undefined ? ESPERA_DA_PROCURA_MS : marca.espera * 2,
          ESPERA_MAXIMA_DA_PROCURA_MS,
        )
        procuras.set(ip, { proxima: Date.now() + espera, espera })
        servidor.log.warn(
          { ip },
          'câmera: o endereço salvo não responde — procurando o aparelho na rede',
        )
        await emSerie(() => reencontrar(ip))
      }
    } catch (erro) {
      servidor.log.warn({ erro }, 'câmera: a conferência dos endereços falhou')
    } finally {
      conferindo = false
    }
  }

  /**
   * Câmera que alguém está vendo (o painel, a vigilância) e que passou de um
   * minuto fora do ar: confere o endereço dela agora, sem esperar os 10
   * minutos da rotina.
   */
  function olhar(): void {
    const agora = Date.now()
    const urgentes = new Set<string>()
    const presentes = new Set<string>()
    for (const salva of cameras.listar()) {
      if (salva.tipo !== 'rtsp' || salva.ip === undefined) continue
      const ponte = aoVivo.ponte(salva.id)
      if (ponte === undefined || !ponte.esperada || ponte.noAr) continue
      presentes.add(salva.id)
      const desde = foraDesde.get(salva.id) ?? agora
      foraDesde.set(salva.id, desde)
      if (agora - desde >= FORA_ANTES_DE_PROCURAR_MS) urgentes.add(salva.ip)
    }
    for (const id of [...foraDesde.keys()]) {
      if (!presentes.has(id)) foraDesde.delete(id)
    }
    if (urgentes.size > 0) void conferir(urgentes)
  }

  /** Grava o que a câmera detecta e aplica na ponte, sem reabrir a câmera. */
  function definirAlvos(
    salva: CameraSalva,
    pessoas: boolean,
    veiculos: boolean,
  ): void {
    const {
      vigiarPessoas: _pessoas,
      vigiarVeiculos: _veiculos,
      ...resto
    } = salva
    cameras.trocar({
      ...resto,
      ...(pessoas ? {} : { vigiarPessoas: false }),
      ...(veiculos ? {} : { vigiarVeiculos: false }),
    })
    aoVivo.ponte(salva.id)?.definirAlvos(pessoas, veiculos)
  }

  function vigiar(
    ligada: boolean,
    escolhidas: readonly string[] | null = aoVivo.vigiadas,
  ): void {
    const antes = { ligada: aoVivo.vigiando, cameras: aoVivo.vigiadas }
    aoVivo.vigiar(ligada, escolhidas)
    const acordadas = entramSemAlvo(cameras.listar(), antes, {
      ligada,
      cameras: escolhidas,
    })
    for (const salva of acordadas) definirAlvos(salva, true, true)
    // Os botões "pessoas" e "veículos" acendem em quem está com o painel aberto.
    if (acordadas.length > 0) transmitir()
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
        await buscar(
          senha === ''
            ? undefined
            : { usuario: (pedido.usuario ?? '').trim() || 'admin', senha },
        )
        return
      }
      case 'reencontrar': {
        const salva = cameras.listar().find((item) => item.id === pedido.id)
        if (salva === undefined) {
          responder(false, 'Essa câmera não existe mais.')
          return
        }
        if (salva.tipo !== 'rtsp' || salva.ip === undefined) {
          responder(
            false,
            `${salva.nome} entra pela conta Yoosee: quem a acha na rede é a nuvem dela.`,
          )
          return
        }
        const { ip } = salva
        // O dono pediu: a espera da procura automática e as recusas de antes
        // não valem para o clique dele.
        procuras.delete(ip)
        recusados.delete(ip)
        const achado = await emSerie(() => reencontrar(ip))
        responder(
          achado?.situacao === 'mudou' || achado?.situacao === 'no_lugar',
          achado?.mensagem ?? 'A procura falhou — tente de novo.',
        )
        return
      }
      case 'transporte': {
        const salva = cameras.listar().find((item) => item.id === pedido.id)
        if (salva === undefined || salva.tipo !== 'rtsp') return
        cameras.salvar({ ...salva, transporte: pedido.transporte })
        sincronizar()
        responder(
          true,
          `${salva.nome} agora abre por ${pedido.transporte.toUpperCase()}.`,
        )
        break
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
          // Todas de uma vez — e desenhar de novo começa ligada.
          const {
            zonaDaPortaDesligada: _p,
            zonaDeInvasaoDesligada: _i,
            zonaDeIgnorarDesligada: _g,
            ...resto
          } = salva
          cameras.trocar({
            ...resto,
            zonaDaPorta: '',
            zonaDeInvasao: '',
            zonaDeIgnorar: '',
          })
          aoVivo.ponte(salva.id)?.definirZona('', 'porta')
          aoVivo.ponte(salva.id)?.definirZona('', 'invasao')
          aoVivo.ponte(salva.id)?.definirZona('', 'ignorar')
          responder(
            true,
            `Zonas da ${salva.nome} apagadas: nada de campainha, sirene nem área ignorada nela.`,
          )
          break
        }
        const { campo, desligada, nome } = ZONAS[qual]
        // Vazia fica salva **vazia**: ausente, a ponte usava a do `.env`, e a
        // zona apagada voltava (2026-10-02). Desenhada de novo, nasce ligada.
        const { [desligada]: _desligada, ...resto } = salva
        cameras.trocar({ ...resto, [campo]: pedido.zonaDaPorta })
        aoVivo.ponte(salva.id)?.definirZona(pedido.zonaDaPorta, qual)
        responder(
          true,
          pedido.zonaDaPorta === ''
            ? `Zona ${nome} da ${salva.nome} apagada.`
            : qual === 'invasao'
              ? `Zona de invasão da ${salva.nome} salva: quem pisar nela dispara a sirene.`
              : qual === 'ignorar'
                ? `Zona de ignorar da ${salva.nome} salva: o que ficar inteiro dentro dela não avisa.`
                : `Zona da porta da ${salva.nome} salva.`,
        )
        break
      }
      case 'zonaLigada': {
        const salva = cameras.listar().find((item) => item.id === pedido.id)
        if (salva === undefined) return
        const { campo: desenhada, desligada: campo, nome } = ZONAS[pedido.qual]
        const { [campo]: _antiga, ...resto } = salva
        cameras.trocar(pedido.ligada ? resto : { ...resto, [campo]: true })
        const desenho = salva[desenhada] ?? ''
        aoVivo
          .ponte(salva.id)
          ?.definirZona(pedido.ligada ? desenho : '', pedido.qual)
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
        definirAlvos(salva, pedido.pessoas, pedido.veiculos)
        const alvos = [
          ...(pedido.pessoas ? ['pessoas'] : []),
          ...(pedido.veiculos ? ['veículos'] : []),
        ].join(' e ')
        responder(
          true,
          alvos !== ''
            ? `${salva.nome}: vigiando ${alvos}.`
            : estaVigiada(salva.id, {
                  ligada: aoVivo.vigiando,
                  cameras: aoVivo.vigiadas,
                })
              ? `${salva.nome}: reconhecimento desligado — só o vídeo. Atenção: ela está na vigilância contínua e não avisa nada até ligar pessoas ou veículos — ao reabrir o Zelo, volta a detectar os dois. Para só o vídeo, tire-a da vigilância.`
              : `${salva.nome}: reconhecimento desligado — só o vídeo.`,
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

  // A conferência dos endereços: no boot e de tempos em tempos, uma conexão
  // por aparelho — e a olhada curta, para a câmera que alguém está vendo. As
  // Yoosee ficam de fora: quem as acha é a nuvem delas.
  const rotina = (): void => {
    void conferir()
  }
  const inicial = setTimeout(rotina, 5_000)
  const periodica = setInterval(rotina, CONFERENCIA_MS)
  const olhada = setInterval(olhar, OLHADA_MS)
  // Não seguram o processo vivo: os testes de rota encerram sem esperar.
  inicial.unref()
  periodica.unref()
  olhada.unref()
  servidor.addHook('onClose', (_instancia, pronto) => {
    clearTimeout(inicial)
    clearInterval(periodica)
    clearInterval(olhada)
    // Aposenta a medição em curso: ela não grava depois de o servidor fechar.
    medicao += 1
    pronto()
  })

  return { vigiar }
}
