import { createHash, randomBytes } from 'node:crypto'
import { Socket } from 'node:net'

import type { FamiliaDeCamera, FluxoEncontrado } from '@zelo/contracts'

import { abrirRtsp, type Abertura } from './testador-de-rtsp.js'

export interface Credencial {
  readonly usuario: string
  readonly senha: string
}

/** O que a varredura já sabe de um aparelho antes de sondá-lo. */
export interface Alvo {
  readonly ip: string
  readonly rtsp: boolean
  readonly onvif?: number
  readonly fabricante?: string
  readonly yoosee: boolean
}

export interface Sondagem {
  readonly familia: FamiliaDeCamera
  readonly fluxos: FluxoEncontrado[]
  /** O endereço que a própria câmera declara (o do ONVIF) — o principal dela. */
  readonly ipDeclarado?: string
  readonly motivo?: string
}

/** Um vídeo a tentar: o endereço, e de onde veio a credencial. */
interface Candidato {
  /** O nome que a câmera escreve na imagem deste vídeo. */
  readonly titulo?: string
  readonly porta: number
  readonly caminho: string
  /** Vazios: a credencial já vai no caminho, ou a câmera não pede. */
  readonly usuario: string
  readonly senha: string
}

const PORTA_RTSP = 554
/** A porta de serviço de cada família — o app de cada marca fala por ela. */
const PORTA_DA_INTELBRAS = 37_777
const PORTA_DA_XM = 34_567
const PORTA_DA_HIKVISION = 8_000
const PRAZO_DA_PORTA_MS = 800
const PRAZO_DO_RTSP_MS = 3_000
const PRAZO_DO_ONVIF_MS = 4_000
const PRAZO_DO_VIDEO_MS = 7_000
/** 1 s de vídeo basta para o codec e o tamanho do HEVC (5 s levava o dobro). */
const ANALISE_DA_BUSCA = 1_000_000
/** Um DVR tem até 16 canais; o ONVIF de um de 4 já devolve 8 perfis. */
const MAXIMO_DE_FLUXOS = 16

const NOME_DA_FAMILIA: Record<FamiliaDeCamera, string> = {
  intelbras: 'Intelbras (linha Dahua)',
  xm: 'XM (app iCSee)',
  hikvision: 'Hikvision',
  yoosee: 'Yoosee',
  outra: 'câmera IP',
}

export function nomeDaFamilia(familia: FamiliaDeCamera): string {
  return NOME_DA_FAMILIA[familia]
}

/** O que o RTSP responde a quem chega sem senha: quem é, e se pede senha. */
export function lerCabecalhoRtsp(texto: string): {
  status?: number
  servidor?: string
  realm?: string
} {
  const status = /^RTSP\/1\.\d\s+(\d{3})/.exec(texto)?.[1]
  const servidor = /^Server:\s*(.+)$/im.exec(texto)?.[1]?.trim()
  const realm = /realm="([^"]*)"/i.exec(texto)?.[1]
  return {
    ...(status === undefined ? {} : { status: Number(status) }),
    ...(servidor === undefined ? {} : { servidor }),
    ...(realm === undefined ? {} : { realm }),
  }
}

/**
 * De que família é — pelo que cada uma deixa à vista sem senha.
 *
 * Medido em 2026-10-05: o DVR Intelbras tem a 37777 aberta e pede senha com
 * `realm="Login to <hash>"`; as XM têm a 34567 e respondem `Server: H264DVR`;
 * a Yoosee, pelo MAC da Gwell.
 */
export function familiaDe(sinais: {
  yoosee: boolean
  portas: ReadonlySet<number>
  servidor?: string
  realm?: string
  fabricante?: string
}): FamiliaDeCamera {
  const fabricante = sinais.fabricante ?? ''
  if (sinais.yoosee) return 'yoosee'
  if (
    sinais.portas.has(PORTA_DA_INTELBRAS) ||
    /^Login to /i.test(sinais.realm ?? '') ||
    /intelbras|dahua/i.test(fabricante)
  ) {
    return 'intelbras'
  }
  if (
    sinais.portas.has(PORTA_DA_XM) ||
    /H264DVR/i.test(sinais.servidor ?? '') ||
    /^H26[45]$|xiongmai|\bXM\b/i.test(fabricante)
  ) {
    return 'xm'
  }
  if (
    sinais.portas.has(PORTA_DA_HIKVISION) ||
    /hikvision|hikv/i.test(fabricante)
  ) {
    return 'hikvision'
  }
  return 'outra'
}

/**
 * Os perfis de **vídeo** do `GetProfiles` — cada um é um fluxo que a câmera
 * oferece. O perfil de foto (JPEG) fica de fora: pedido como vídeo, a XM
 * segura a conexão por 8 s e não manda nada (medido em 2026-10-05).
 */
export function lerPerfisOnvif(
  xml: string,
): { token: string; fonte?: string }[] {
  const perfis: { token: string; fonte?: string }[] = []
  // `Profiles` seguido de espaço ou `>`: o `GetProfilesResponse` não conta.
  const blocos = xml.split(/<[^>\s/]*Profiles(?=[\s>])/).slice(1)
  for (const bloco of blocos) {
    const token = /^[^>]*\stoken="([^"]+)"/.exec(bloco)?.[1]
    const codec = /<[^>\s/]*Encoding>\s*([^<\s]+)/.exec(bloco)?.[1]
    // A imagem de onde o perfil sai: o DVR tem uma por canal, e é nela que
    // mora o nome escrito no vídeo.
    const fonte = /VideoSourceConfiguration[^>]*\stoken="([^"]+)"/.exec(
      bloco,
    )?.[1]
    if (token === undefined || perfis.some((perfil) => perfil.token === token))
      continue
    if (codec !== undefined && /^jpeg$/i.test(codec)) continue
    perfis.push({ token, ...(fonte === undefined ? {} : { fonte }) })
  }
  return perfis
}

/**
 * O nome que a câmera escreve na imagem (`GetOSDs`) — o que o dono deu a ela
 * no app: "Garagem", "Recanto das Flores", "Canal1". É o melhor nome para a
 * câmera nascer no Zelo.
 */
export function lerTituloOnvif(xml: string): string | undefined {
  for (const [, texto] of xml.matchAll(/<[^>\s/]*PlainText>([^<]*)</g)) {
    const limpo = (texto ?? '').trim()
    if (limpo !== '') return limpo.slice(0, 40)
  }
  return undefined
}

/**
 * O endereço do `GetStreamUri`, desmontado. As XM põem usuário e senha **no
 * caminho** (`/user=abcd_password=…_channel=0_stream=0…`) e nada antes do `@`.
 */
export function lerUriDeFluxo(xml: string):
  | {
      ip: string
      porta: number
      caminho: string
      usuario: string
      senha: string
    }
  | undefined {
  const bruta = /<[^>\s]*Uri>\s*(rtsp:\/\/[^<\s]+)/i.exec(xml)?.[1]
  if (bruta === undefined) return undefined
  const uri = bruta.replace(/&amp;/g, '&')
  const partes =
    /^rtsp:\/\/(?:([^:@/]*)(?::([^@/]*))?@)?([^:/]+)(?::(\d+))?(\/.*)?$/.exec(
      uri,
    )
  if (partes === null) return undefined
  const [, usuario = '', senha = '', ip = '', porta, caminho = '/'] = partes
  return {
    ip,
    porta: porta === undefined ? PORTA_RTSP : Number(porta),
    caminho,
    usuario: decodeURIComponent(usuario),
    senha: decodeURIComponent(senha),
  }
}

/**
 * Os endereços de fábrica de cada família, para a câmera sem ONVIF. O canal
 * conta a partir de 1.
 */
export function caminhosDaFamilia(
  familia: FamiliaDeCamera,
  credencial: Credencial,
): { caminho: string; naCredencial: boolean }[] {
  const u = encodeURIComponent(credencial.usuario)
  const s = encodeURIComponent(credencial.senha)
  switch (familia) {
    case 'intelbras':
      return Array.from({ length: MAXIMO_DE_FLUXOS }, (_, canal) => ({
        caminho: `/cam/realmonitor?channel=${String(canal + 1)}&subtype=0`,
        naCredencial: true,
      }))
    case 'xm':
      return [
        {
          caminho: `/user=${u}&password=${s}&channel=1&stream=0.sdp?real_stream`,
          naCredencial: false,
        },
      ]
    case 'hikvision':
      return [{ caminho: '/Streaming/Channels/101', naCredencial: true }]
    case 'yoosee':
      return [{ caminho: '/onvif1', naCredencial: true }]
    case 'outra':
      return [
        { caminho: '/cam/realmonitor?channel=1&subtype=0', naCredencial: true },
        { caminho: '/Streaming/Channels/101', naCredencial: true },
        { caminho: '/onvif1', naCredencial: true },
        { caminho: '/stream1', naCredencial: true },
      ]
  }
}

/**
 * "canal 2 · principal": o canal só entra quando o aparelho tem mais de um
 * (o DVR). A Intelbras conta o canal de 1; a XM, de 0.
 */
export function nomearFluxos(caminhos: readonly string[]): string[] {
  return lerFluxosDosCaminhos(caminhos).map((lido) => lido.nome)
}

/** O nome e o canal (a contar de 1) de cada vídeo, pelo endereço dele. */
export function lerFluxosDosCaminhos(
  caminhos: readonly string[],
): { nome: string; canal: number }[] {
  const lidos = caminhos.map((caminho) => {
    const canal = /channel=(\d+)/i.exec(caminho)?.[1]
    const fluxo = /(?:subtype|stream)=(\d+)/i.exec(caminho)?.[1]
    return {
      canal: canal === undefined ? undefined : Number(canal),
      fluxo: fluxo === undefined ? undefined : Number(fluxo),
    }
  })
  const canais = new Set(lidos.map((lido) => lido.canal))
  const deZero = canais.has(0)
  return lidos.map(({ canal, fluxo }, indice) => {
    const qual =
      fluxo === 0 || (fluxo === undefined && indice === 0)
        ? 'principal'
        : fluxo === 1
          ? 'secundário'
          : `fluxo ${String((fluxo ?? indice) + 1)}`
    const numero = canal === undefined ? 1 : canal + (deZero ? 1 : 0)
    return {
      nome:
        canais.size > 1 && canal !== undefined
          ? `canal ${String(numero)} · ${qual}`
          : qual,
      canal: numero,
    }
  })
}

/** O erro do ffprobe, classificado — é ele que decide se a sonda insiste. */
export function classificarErro(
  erro: string,
): 'senha' | 'caminho' | 'transporte' | 'mudo' | 'outro' {
  if (/401 Unauthorized|400 Bad Request/i.test(erro)) return 'senha'
  if (/404 Not Found|403 Forbidden|454 |503 /i.test(erro)) return 'caminho'
  if (/Nonmatching transport|461 /i.test(erro)) return 'transporte'
  if (/timed out|Connection refused|No route/i.test(erro)) return 'mudo'
  return 'outro'
}

function urlDe(ip: string, candidato: Candidato): string {
  const credencial =
    candidato.usuario === ''
      ? ''
      : `${encodeURIComponent(candidato.usuario)}:${encodeURIComponent(candidato.senha)}@`
  return `rtsp://${credencial}${ip}:${String(candidato.porta)}${candidato.caminho}`
}

type Abrir = (url: string, transporte: 'udp' | 'tcp') => Promise<Abertura>

/**
 * Descobre como abrir o vídeo de **uma** câmera, sem saber a marca antes.
 *
 * 1. **Quem é**: as portas de serviço de cada família e o que o RTSP responde
 *    sem senha.
 * 2. **Pergunta à própria câmera** (ONVIF `GetProfiles` + `GetStreamUri`) — é
 *    ela quem sabe o endereço. As XM respondem sem senha e já põem a
 *    credencial delas no caminho; o DVR Intelbras só responde com a senha.
 * 3. **Sem ONVIF**, os endereços de fábrica da família.
 * 4. **Abre cada um** com o ffprobe, e só o que abriu vira fluxo.
 *
 * **Senha recusada, para.** Um DVR bloqueia a conta depois de poucas senhas
 * erradas; a sonda gasta no máximo duas tentativas por aparelho (uma no
 * ONVIF, uma no RTSP) e não insiste noutros caminhos com a mesma senha.
 */
export async function sondarCamera(
  alvo: Alvo,
  credencial: Credencial | undefined,
  abrir: Abrir = (url, transporte) =>
    abrirRtsp(url, transporte, PRAZO_DO_VIDEO_MS, ANALISE_DA_BUSCA),
): Promise<Sondagem> {
  const [portas, cabecalho] = await Promise.all([
    portasAbertas(alvo.ip, [
      PORTA_DA_INTELBRAS,
      PORTA_DA_XM,
      PORTA_DA_HIKVISION,
    ]),
    alvo.rtsp
      ? perguntarAoRtsp(alvo.ip)
      : Promise.resolve<ReturnType<typeof lerCabecalhoRtsp>>({}),
  ])
  let familia = familiaDe({
    yoosee: alvo.yoosee,
    portas,
    ...cabecalho,
    ...(alvo.fabricante === undefined ? {} : { fabricante: alvo.fabricante }),
  })

  if (familia === 'yoosee') {
    // Nem tenta: a Yoosee entra pela DLL, e a senha da busca (a de outra
    // câmera) seria uma tentativa de login errada numa câmera ao vivo.
    return {
      familia,
      fluxos: [],
      motivo:
        'Yoosee: entra pelo ID do app ("adicionar Yoosee pelo ID"), com PTZ e som.',
    }
  }

  let candidatos: Candidato[] = []
  let ipDeclarado: string | undefined
  let onvifRecusou = false
  if (alvo.onvif !== undefined) {
    const doOnvif = await fluxosDoOnvif(alvo.ip, alvo.onvif, credencial)
    onvifRecusou = doOnvif.recusou
    ipDeclarado = doOnvif.fluxos[0]?.ip
    // O ONVIF só respondeu com a senha: o RTSP vai pedir a mesma.
    const daBusca = doOnvif.comSenha ? credencial : undefined
    candidatos = doOnvif.fluxos.map((fluxo) => ({
      ...(fluxo.titulo === undefined ? {} : { titulo: fluxo.titulo }),
      porta: fluxo.porta,
      // O ONVIF da Intelbras acrescenta isto; o endereço de sempre é sem.
      caminho: fluxo.caminho.replace(/&unicast=true&proto=Onvif$/i, ''),
      usuario: fluxo.usuario || (daBusca?.usuario ?? ''),
      senha: fluxo.usuario === '' ? (daBusca?.senha ?? '') : fluxo.senha,
    }))
    // Câmera ocupada não responde às portas a tempo; o endereço que ela
    // informa entrega a família do mesmo jeito.
    const caminho = candidatos[0]?.caminho ?? ''
    if (familia === 'outra') {
      if (/^\/cam\/realmonitor/i.test(caminho)) familia = 'intelbras'
      else if (/^\/user=.*password=/i.test(caminho)) familia = 'xm'
      else if (/^\/Streaming\/Channels/i.test(caminho)) familia = 'hikvision'
    }
  }

  const pedeSenha = cabecalho.status === 401 || onvifRecusou
  if (candidatos.length === 0 && alvo.rtsp && !onvifRecusou) {
    if (credencial !== undefined) {
      candidatos = caminhosDaFamilia(familia, credencial).map((item) => ({
        porta: PORTA_RTSP,
        caminho: item.caminho,
        usuario: item.naCredencial ? credencial.usuario : '',
        senha: item.naCredencial ? credencial.senha : '',
      }))
    } else if (!pedeSenha) {
      // Câmera aberta, sem senha: os mesmos caminhos, sem credencial.
      candidatos = caminhosDaFamilia(familia, { usuario: '', senha: '' })
        .filter((item) => item.naCredencial)
        .map((item) => ({
          porta: PORTA_RTSP,
          caminho: item.caminho,
          usuario: '',
          senha: '',
        }))
    }
  }

  const base = {
    familia,
    ...(ipDeclarado === undefined ? {} : { ipDeclarado }),
  }
  if (candidatos.length === 0) {
    return {
      ...base,
      fluxos: [],
      motivo: onvifRecusou
        ? `Recusou o usuário ${credencial?.usuario ?? ''} e a senha da busca. Confira a senha no app da câmera.`
        : pedeSenha
          ? familia === 'intelbras'
            ? 'DVR ou câmera Intelbras: informe acima o usuário e a senha (os do app Intelbras) e busque de novo para listar os canais.'
            : 'Pede usuário e senha: preencha acima e busque de novo.'
          : alvo.rtsp
            ? 'Não informou o endereço do vídeo.'
            : 'Sem RTSP (porta 554 fechada): só o ONVIF respondeu.',
    }
  }

  // Um de cada vez: o DVR responde 503 a quem abre vários juntos (medido).
  const abertos: {
    candidato: Candidato
    fluxo: Omit<FluxoEncontrado, 'nome' | 'canal'>
  }[] = []
  let motivo: string | undefined
  // TCP primeiro, que não perde pacote; quem só fala UDP diz, e a sonda troca.
  let transporte: 'udp' | 'tcp' = 'tcp'
  const ip = ipDeclarado ?? alvo.ip
  const tentar = async (candidato: Candidato): Promise<Abertura> => {
    let aberta = await abrir(urlDe(ip, candidato), transporte)
    if ('erro' in aberta && classificarErro(aberta.erro) === 'transporte') {
      transporte = transporte === 'tcp' ? 'udp' : 'tcp'
      aberta = await abrir(urlDe(ip, candidato), transporte)
    }
    // Não respondeu a tempo: mais uma vez antes de desistir do aparelho. Com
    // a máquina ocupada (a API subindo, cinco câmeras reabrindo) uma busca
    // inteira saiu "parou de responder", e a seguinte achou tudo (2026-10-05).
    if ('erro' in aberta && classificarErro(aberta.erro) === 'mudo') {
      aberta = await abrir(urlDe(ip, candidato), transporte)
    }
    return aberta
  }
  for (const original of candidatos.slice(0, MAXIMO_DE_FLUXOS)) {
    let candidato = original
    let aberta = await tentar(candidato)
    // Recusou quem chegou sem senha (e sem credencial no caminho, que é o
    // jeito das XM): agora sim, a da busca.
    if (
      'erro' in aberta &&
      classificarErro(aberta.erro) === 'senha' &&
      candidato.usuario === '' &&
      !/password=/i.test(candidato.caminho)
    ) {
      if (credencial === undefined) {
        motivo = 'Pede usuário e senha: preencha acima e busque de novo.'
        break
      }
      candidato = { ...original, ...credencial }
      aberta = await tentar(candidato)
    }
    if ('erro' in aberta) {
      const tipo = classificarErro(aberta.erro)
      if (tipo === 'senha' && candidato.usuario !== '') {
        motivo = `Recusou o usuário ${candidato.usuario} e a senha da busca. Confira a senha no app da câmera.`
        break
      }
      if (tipo === 'mudo') {
        motivo = 'Parou de responder no meio do teste.'
        break
      }
      // Canal que não existe depois de um que abriu: o DVR acabou.
      if (
        abertos.length > 0 &&
        familia === 'intelbras' &&
        alvo.onvif === undefined
      ) {
        break
      }
      continue
    }
    abertos.push({
      candidato,
      fluxo: {
        ...(candidato.titulo === undefined ? {} : { titulo: candidato.titulo }),
        porta: candidato.porta,
        caminho: candidato.caminho,
        usuario: candidato.usuario,
        transporte,
        codec: aberta.codec,
        ...(aberta.largura === undefined ? {} : { largura: aberta.largura }),
        ...(aberta.altura === undefined ? {} : { altura: aberta.altura }),
        serve: aberta.codec === 'hevc',
        comSenha: candidato.usuario !== '',
      },
    })
  }

  const lidos = lerFluxosDosCaminhos(
    abertos.map(({ candidato }) => candidato.caminho),
  )
  const fluxos = abertos.map(({ fluxo }, indice) => ({
    nome: lidos[indice]?.nome ?? 'principal',
    canal: lidos[indice]?.canal ?? 1,
    ...fluxo,
  }))
  if (fluxos.length === 0) {
    motivo ??=
      credencial === undefined && pedeSenha
        ? 'Pede usuário e senha: preencha acima e busque de novo.'
        : 'Nenhum endereço conhecido abriu o vídeo.'
  }
  return {
    ...base,
    fluxos,
    ...(fluxos.length === 0 && motivo !== undefined ? { motivo } : {}),
  }
}

/** 5000 é a da Yoosee; 8899, a das XM; 80, a do padrão (e a do DVR). */
const PORTAS_ONVIF = [5000, 8899, 80] as const

/**
 * A sonda de **um** endereço, sem busca antes — o que o botão "testar" faz
 * quando a câmera recusa: descobre de que família ela é e o endereço certo.
 */
export async function sondarEndereco(
  ip: string,
  credencial: Credencial | undefined,
): Promise<Sondagem> {
  const abertas = await portasAbertas(ip, [PORTA_RTSP, ...PORTAS_ONVIF])
  const onvif = PORTAS_ONVIF.find((porta) => abertas.has(porta))
  return sondarCamera(
    {
      ip,
      rtsp: abertas.has(PORTA_RTSP),
      ...(onvif === undefined ? {} : { onvif }),
      yoosee: false,
    },
    credencial,
  )
}

/**
 * De que família é o aparelho neste endereço, **sem senha**: as portas de
 * serviço de cada marca e o que o RTSP responde a um `OPTIONS`. É o que a
 * procura de uma câmera que mudou de IP confere antes de gastar uma tentativa
 * de login num aparelho que nem é da mesma marca.
 */
export async function identificarFamilia(ip: string): Promise<FamiliaDeCamera> {
  const [portas, cabecalho] = await Promise.all([
    portasAbertas(ip, [PORTA_DA_INTELBRAS, PORTA_DA_XM, PORTA_DA_HIKVISION]),
    perguntarAoRtsp(ip),
  ])
  return familiaDe({ yoosee: false, portas, ...cabecalho })
}

function portasAbertas(
  ip: string,
  portas: readonly number[],
): Promise<Set<number>> {
  return Promise.all(
    portas.map(
      (porta) =>
        new Promise<number | undefined>((responder) => {
          const socket = new Socket()
          const fim = (aberta: boolean): void => {
            socket.destroy()
            responder(aberta ? porta : undefined)
          }
          socket.setTimeout(PRAZO_DA_PORTA_MS)
          socket.once('connect', () => {
            fim(true)
          })
          socket.once('timeout', () => {
            fim(false)
          })
          socket.once('error', () => {
            fim(false)
          })
          socket.connect(porta, ip)
        }),
    ),
  ).then((abertas) => new Set(abertas.filter((porta) => porta !== undefined)))
}

/** Um `OPTIONS` sem senha: não é tentativa de login, e a câmera já se entrega. */
function perguntarAoRtsp(
  ip: string,
): Promise<ReturnType<typeof lerCabecalhoRtsp>> {
  return new Promise((responder) => {
    const socket = new Socket()
    let dado = ''
    socket.setTimeout(PRAZO_DO_RTSP_MS)
    socket.on('data', (parte: Buffer) => {
      dado += parte.toString('latin1')
      if (dado.includes('\r\n\r\n')) socket.destroy()
    })
    socket.once('timeout', () => {
      socket.destroy()
    })
    socket.once('error', () => {
      socket.destroy()
    })
    socket.once('close', () => {
      responder(lerCabecalhoRtsp(dado))
    })
    socket.connect(PORTA_RTSP, ip, () => {
      socket.write(
        `OPTIONS rtsp://${ip}:${String(PORTA_RTSP)}/ RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: zelo\r\n\r\n`,
      )
    })
  })
}

/** O cabeçalho WS-Security do ONVIF: a senha vai como resumo, nunca em claro. */
function cabecalhoDeSeguranca(credencial: Credencial): string {
  const nonce = randomBytes(16)
  const criado = new Date().toISOString()
  const resumo = createHash('sha1')
    .update(
      Buffer.concat([
        nonce,
        Buffer.from(criado),
        Buffer.from(credencial.senha),
      ]),
    )
    .digest('base64')
  const oasis = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss'
  const usuario = credencial.usuario.replace(/[<>&]/g, '')
  return `<s:Header><Security s:mustUnderstand="1" xmlns="${oasis}-wssecurity-secext-1.0.xsd"><UsernameToken><Username>${usuario}</Username><Password Type="${oasis}-username-token-profile-1.0#PasswordDigest">${resumo}</Password><Nonce EncodingType="${oasis}-soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</Nonce><Created xmlns="${oasis}-wssecurity-utility-1.0.xsd">${criado}</Created></UsernameToken></Security></s:Header>`
}

async function pedirAoOnvif(
  ip: string,
  porta: number,
  corpo: string,
  credencial: Credencial | undefined,
): Promise<{ status: number; xml: string } | undefined> {
  try {
    const resposta = await fetch(
      `http://${ip}:${String(porta)}/onvif/media_service`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/soap+xml; charset=utf-8' },
        body: `<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope">${credencial === undefined ? '' : cabecalhoDeSeguranca(credencial)}<s:Body>${corpo}</s:Body></s:Envelope>`,
        signal: AbortSignal.timeout(PRAZO_DO_ONVIF_MS),
      },
    )
    return { status: resposta.status, xml: await resposta.text() }
  } catch {
    return undefined
  }
}

type FluxoDoOnvif = NonNullable<ReturnType<typeof lerUriDeFluxo>> & {
  titulo?: string
}

const MEDIA = 'http://www.onvif.org/ver10/media/wsdl'
const ESQUEMA = 'http://www.onvif.org/ver10/schema'

/**
 * Os vídeos que a câmera oferece, pelo ONVIF. Sem senha primeiro; recusada, e
 * havendo credencial, **uma** vez com ela.
 */
async function fluxosDoOnvif(
  ip: string,
  porta: number,
  credencial: Credencial | undefined,
): Promise<{
  fluxos: FluxoDoOnvif[]
  comSenha: boolean
  recusou: boolean
}> {
  const nada = { fluxos: [], comSenha: false, recusou: false }
  const pedirPerfis = `<GetProfiles xmlns="${MEDIA}"/>`
  let usar: Credencial | undefined
  let perfis = await pedirAoOnvif(ip, porta, pedirPerfis, undefined)
  if (perfis === undefined) return nada
  const negou = (resposta: { status: number; xml: string }): boolean =>
    resposta.status === 401 || /NotAuthorized|Unauthorized/i.test(resposta.xml)
  if (negou(perfis)) {
    if (credencial === undefined) return { ...nada, recusou: false }
    usar = credencial
    perfis = await pedirAoOnvif(ip, porta, pedirPerfis, usar)
    if (perfis === undefined) return nada
    if (negou(perfis)) return { ...nada, recusou: true }
  }
  const fluxos: FluxoDoOnvif[] = []
  const titulos = new Map<string, string | undefined>()
  for (const { token, fonte } of lerPerfisOnvif(perfis.xml).slice(
    0,
    MAXIMO_DE_FLUXOS,
  )) {
    const resposta = await pedirAoOnvif(
      ip,
      porta,
      `<GetStreamUri xmlns="${MEDIA}"><StreamSetup><Stream xmlns="${ESQUEMA}">RTP-Unicast</Stream><Transport xmlns="${ESQUEMA}"><Protocol>RTSP</Protocol></Transport></StreamSetup><ProfileToken>${token}</ProfileToken></GetStreamUri>`,
      usar,
    )
    const fluxo =
      resposta === undefined ? undefined : lerUriDeFluxo(resposta.xml)
    if (fluxo === undefined) continue
    if (fluxos.some((outro) => outro.caminho === fluxo.caminho)) continue
    // O nome escrito na imagem, uma pergunta por imagem (e não por perfil).
    if (fonte !== undefined && !titulos.has(fonte)) {
      const osd = await pedirAoOnvif(
        ip,
        porta,
        `<GetOSDs xmlns="${MEDIA}"><ConfigurationToken>${fonte}</ConfigurationToken></GetOSDs>`,
        usar,
      )
      titulos.set(
        fonte,
        osd === undefined ? undefined : lerTituloOnvif(osd.xml),
      )
    }
    const titulo = fonte === undefined ? undefined : titulos.get(fonte)
    fluxos.push({ ...fluxo, ...(titulo === undefined ? {} : { titulo }) })
  }
  return { fluxos, comSenha: usar !== undefined, recusou: false }
}
