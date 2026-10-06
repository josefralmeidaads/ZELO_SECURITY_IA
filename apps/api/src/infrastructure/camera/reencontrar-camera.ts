import type { FamiliaDeCamera } from '@zelo/contracts'

import {
  candidatosAoReencontro,
  familiaDoCaminho,
  normalizarMac,
  urlRtsp,
  type CameraSalva,
} from '../../domain/services/reconhecer-camera.js'
import {
  enderecoResponde,
  enderecosComAPorta,
  tabelaArp,
} from './buscador-de-cameras.js'
import { classificarErro, identificarFamilia } from './sonda-de-camera.js'
import { abrirRtsp, type Abertura } from './testador-de-rtsp.js'

export interface Reencontro {
  /**
   * `no_lugar`: o endereço salvo responde e o vídeo abriu. `mudou`: achada em
   * `ip`. `duvida`: mais de um aparelho abre com o mesmo endereço e a mesma
   * senha — o Zelo não escolhe sozinho.
   */
  readonly situacao: 'no_lugar' | 'mudou' | 'nao_achada' | 'duvida'
  readonly ip?: string
  readonly mensagem: string
}

/** O que a procura faz na rede — trocado por dublês no teste. */
export interface FerramentasDoReencontro {
  responde(ip: string, porta: number): Promise<boolean>
  arp(): Promise<Map<string, string>>
  comAPorta(
    prefixo: string,
    porta: number,
    aoAvancar?: (feitos: number, total: number) => void,
  ): Promise<string[]>
  familia(ip: string): Promise<FamiliaDeCamera>
  abrir(url: string, transporte: 'udp' | 'tcp'): Promise<Abertura>
}

const PRAZO_DO_VIDEO_MS = 8_000
/** 1 s de vídeo basta para saber que abriu — como na busca. */
const ANALISE = 1_000_000
/** Em quantos aparelhos, no máximo, a senha salva é tentada numa procura. */
const MAXIMO_DE_CANDIDATOS = 4

const REAIS: FerramentasDoReencontro = {
  responde: enderecoResponde,
  arp: tabelaArp,
  comAPorta: enderecosComAPorta,
  familia: identificarFamilia,
  abrir: (url, transporte) =>
    abrirRtsp(url, transporte, PRAZO_DO_VIDEO_MS, ANALISE),
}

/**
 * Procura na rede a câmera salva que mudou de IP (2026-10-06: o DVR Intelbras
 * saiu de `10.0.0.30` para `10.0.0.31`, e sem MAC visível atrás do outro
 * roteador o reconhecimento automático não o seguiu).
 *
 * 1. **O endereço salvo ainda vale?** Responde e o vídeo abre: nada a fazer.
 * 2. **Pelo MAC**, quando ela tem e o PC já o viu noutro endereço (a tabela
 *    ARP — não manda nada à rede).
 * 3. **Pelo que ela é**: os endereços da rede dela com o RTSP aberto, só os
 *    da mesma família, e o endereço salvo — caminho, usuário e senha — tem de
 *    **abrir o vídeo** ali. É a prova de que é o mesmo aparelho.
 *
 * **Senha recusada não se repete.** O aparelho que recusou entra em
 * `recusados` e não é tentado de novo: um DVR bloqueia a conta depois de
 * poucas senhas erradas, e a procura automática roda mais de uma vez.
 */
export async function reencontrarCamera(
  salva: CameraSalva,
  salvas: readonly CameraSalva[],
  recusados: Set<string>,
  aoAvancar: (etapa: string) => void = () => undefined,
  ferramentas: FerramentasDoReencontro = REAIS,
): Promise<Reencontro> {
  const { ip } = salva
  if (salva.tipo !== 'rtsp' || ip === undefined) {
    return {
      situacao: 'nao_achada',
      mensagem: `${salva.nome} entra pela conta Yoosee: quem a acha na rede é a nuvem dela.`,
    }
  }
  const porta = salva.porta ?? 554
  const transporte = salva.transporte ?? 'udp'
  const abrirEm = (endereco: string): Promise<Abertura> =>
    ferramentas.abrir(urlRtsp({ ...salva, ip: endereco }) ?? '', transporte)
  const serve = async (endereco: string): Promise<boolean> => {
    aoAvancar(`abrindo o vídeo de ${salva.nome} em ${endereco}…`)
    const aberta = await abrirEm(endereco)
    if (!('erro' in aberta)) return true
    if (classificarErro(aberta.erro) === 'senha') recusados.add(endereco)
    return false
  }

  aoAvancar(`conferindo ${salva.nome} em ${ip}…`)
  let ocupado = false
  if (await ferramentas.responde(ip, porta)) {
    // Já recusou a senha salva: não se bate de novo na mesma porta.
    if (!recusados.has(ip) && (await serve(ip))) {
      return {
        situacao: 'no_lugar',
        ip,
        mensagem: `${salva.nome} responde em ${ip} e o vídeo abriu — o endereço está certo.`,
      }
    }
    // Responde, mas não é ela (ou a senha mudou): outro aparelho pode ter
    // ficado com o endereço. A procura continua.
    ocupado = true
  }

  const mac = salva.mac === undefined ? undefined : normalizarMac(salva.mac)
  const pelaMac = async (): Promise<string | undefined> => {
    if (mac === undefined) return undefined
    const tabela = await ferramentas.arp()
    const enderecos = [...tabela]
      .filter(([, visto]) => visto === mac)
      .map(([endereco]) => endereco)
    if (enderecos.includes(ip)) return undefined
    for (const endereco of enderecos) {
      if (await serve(endereco)) return endereco
    }
    return undefined
  }
  const mudou = (endereco: string): Reencontro => ({
    situacao: 'mudou',
    ip: endereco,
    mensagem: `${salva.nome} mudou de ${ip} para ${endereco}.`,
  })

  const jaVista = await pelaMac()
  if (jaVista !== undefined) return mudou(jaVista)

  const prefixo = ip.split('.').slice(0, 3).join('.')
  const rede = `${prefixo}.0/24`
  aoAvancar(`procurando ${salva.nome} em ${rede}…`)
  const abertos = await ferramentas.comAPorta(
    prefixo,
    porta,
    (feitos, total) => {
      aoAvancar(
        `procurando ${salva.nome} em ${rede} — ${String(feitos)} de ${String(total)} endereços…`,
      )
    },
  )
  // A varredura falou com cada aparelho: agora a tabela ARP tem o MAC deles.
  const macs = await ferramentas.arp()
  const candidatos = candidatosAoReencontro(
    salva,
    abertos,
    salvas,
    recusados,
    macs,
  )
  const esperada = familiaDoCaminho(salva.caminho)
  const achados: string[] = []
  for (const candidato of candidatos.slice(0, MAXIMO_DE_CANDIDATOS)) {
    if (
      esperada !== undefined &&
      (await ferramentas.familia(candidato)) !== esperada
    ) {
      continue
    }
    if (await serve(candidato)) achados.push(candidato)
    if (achados.length > 1) break
  }

  const [achado, outro] = achados
  if (achado !== undefined && outro === undefined) return mudou(achado)
  if (achado !== undefined && outro !== undefined) {
    return {
      situacao: 'duvida',
      mensagem: `Dois aparelhos (${achado} e ${outro}) abrem com o endereço e a senha de ${salva.nome}. Não troquei sozinho: edite a câmera e ponha o IP certo.`,
    }
  }
  return {
    situacao: 'nao_achada',
    mensagem: ocupado
      ? `${ip} responde, mas não abriu o vídeo de ${salva.nome} com a senha salva, e nenhum outro aparelho de ${rede} abriu. A senha mudou?`
      : `Não achei ${salva.nome} em ${rede}: ${ip} não responde e nenhum outro aparelho abriu com o endereço e a senha salvos. Ela está ligada e na rede?`,
  }
}
