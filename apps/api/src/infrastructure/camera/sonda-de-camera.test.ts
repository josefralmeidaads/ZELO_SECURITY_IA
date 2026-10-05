import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  caminhosDaFamilia,
  classificarErro,
  familiaDe,
  lerCabecalhoRtsp,
  lerFluxosDosCaminhos,
  lerPerfisOnvif,
  lerTituloOnvif,
  lerUriDeFluxo,
  nomearFluxos,
  sondarCamera,
} from './sonda-de-camera.js'
import type { Abertura } from './testador-de-rtsp.js'

test('o RTSP sem senha já diz quem é: o DVR Intelbras e a XM (medidos)', () => {
  const dvr = lerCabecalhoRtsp(
    'RTSP/1.0 401 Unauthorized\r\nCSeq: 1\r\nWWW-Authenticate: Digest realm="Login to 131bd7775865daf9", nonce="9f1e"\r\n\r\n',
  )
  assert.deepEqual(dvr, { status: 401, realm: 'Login to 131bd7775865daf9' })
  assert.equal(
    familiaDe({ yoosee: false, portas: new Set(), ...dvr }),
    'intelbras',
  )

  const xm = lerCabecalhoRtsp(
    'RTSP/1.0 200 OK\r\nServer: H264DVR 1.0\r\nCseq: 1\r\nPublic: OPTIONS, DESCRIBE\r\n\r\n',
  )
  assert.deepEqual(xm, { status: 200, servidor: 'H264DVR 1.0' })
  assert.equal(familiaDe({ yoosee: false, portas: new Set(), ...xm }), 'xm')
})

test('a família também sai da porta de serviço, do fabricante e do MAC', () => {
  const sem = { yoosee: false, portas: new Set<number>() }
  assert.equal(familiaDe({ ...sem, portas: new Set([37_777]) }), 'intelbras')
  assert.equal(familiaDe({ ...sem, portas: new Set([34_567]) }), 'xm')
  assert.equal(familiaDe({ ...sem, portas: new Set([8_000]) }), 'hikvision')
  // As XM se dizem "H264" no ONVIF, mesmo mandando HEVC.
  assert.equal(familiaDe({ ...sem, fabricante: 'H264' }), 'xm')
  assert.equal(familiaDe({ ...sem, yoosee: true }), 'yoosee')
  assert.equal(familiaDe(sem), 'outra')
})

test('dos perfis ONVIF, só os de vídeo — o de foto (JPEG) trava a XM', () => {
  const xml =
    '<trt:GetProfilesResponse>' +
    '<trt:Profiles fixed="true" token="000"><tt:Name>mainStream</tt:Name><tt:VideoSourceConfiguration token="V_SRC_000"><tt:Name>V</tt:Name></tt:VideoSourceConfiguration><tt:VideoEncoderConfiguration token="V0"><tt:Encoding>H264</tt:Encoding></tt:VideoEncoderConfiguration></trt:Profiles>' +
    '<trt:Profiles fixed="true" token="001"><tt:Encoding>H264</tt:Encoding><tt:Encoding>G711</tt:Encoding></trt:Profiles>' +
    '<trt:Profiles fixed="true" token="002"><tt:Encoding>JPEG</tt:Encoding></trt:Profiles>' +
    '</trt:GetProfilesResponse>'
  // A imagem de onde o perfil sai vai junto: é nela que mora o nome.
  assert.deepEqual(lerPerfisOnvif(xml), [
    { token: '000', fonte: 'V_SRC_000' },
    { token: '001' },
  ])
  assert.deepEqual(lerPerfisOnvif('<s:Fault>NotAuthorized</s:Fault>'), [])
})

test('o nome da câmera é o texto que ela escreve na imagem', () => {
  // Medido nas câmeras da casa: "Garagem", "Recanto das Flores", "Canal1".
  assert.equal(
    lerTituloOnvif(
      '<trt:GetOSDsResponse><trt:OSDs token="OSD_0"><tt:Type>Text</tt:Type><tt:TextString><tt:Type>DateAndTime</tt:Type></tt:TextString></trt:OSDs><trt:OSDs token="OSD_1"><tt:TextString><tt:Type>Plain</tt:Type><tt:PlainText> Garagem </tt:PlainText></tt:TextString></trt:OSDs></trt:GetOSDsResponse>',
    ),
    'Garagem',
  )
  assert.equal(lerTituloOnvif('<trt:GetOSDsResponse/>'), undefined)
  assert.equal(lerTituloOnvif('<tt:PlainText></tt:PlainText>'), undefined)
})

test('o canal de cada vídeo conta de 1 — a XM conta de 0, a Intelbras de 1', () => {
  assert.deepEqual(
    lerFluxosDosCaminhos([
      '/cam/realmonitor?channel=1&subtype=0',
      '/cam/realmonitor?channel=4&subtype=0',
    ]).map((fluxo) => fluxo.canal),
    [1, 4],
  )
  assert.deepEqual(
    lerFluxosDosCaminhos([
      '/user=a_password=b_channel=0_stream=0.sdp',
      '/user=a_password=b_channel=0_stream=1.sdp',
    ]),
    [
      { nome: 'principal', canal: 1 },
      { nome: 'secundário', canal: 1 },
    ],
  )
})

test('desmonta o endereço do ONVIF: a XM leva a credencial no caminho', () => {
  assert.deepEqual(
    lerUriDeFluxo(
      '<tt:Uri>rtsp://192.168.1.104:554/user=abcd_password=abc_channel=0_stream=0&amp;onvif=0.sdp?real_stream</tt:Uri>',
    ),
    {
      ip: '192.168.1.104',
      porta: 554,
      caminho:
        '/user=abcd_password=abc_channel=0_stream=0&onvif=0.sdp?real_stream',
      usuario: '',
      senha: '',
    },
  )
  assert.deepEqual(
    lerUriDeFluxo('<Uri>rtsp://admin:a%40b@10.0.0.30/live</Uri>'),
    {
      ip: '10.0.0.30',
      porta: 554,
      caminho: '/live',
      usuario: 'admin',
      senha: 'a@b',
    },
  )
  assert.equal(lerUriDeFluxo('<Fault/>'), undefined)
})

test('nomeia os vídeos: o canal só aparece quando há mais de um', () => {
  assert.deepEqual(
    nomearFluxos([
      '/user=a_password=b_channel=0_stream=0&onvif=0.sdp?real_stream',
      '/user=a_password=b_channel=0_stream=1&onvif=0.sdp?real_stream',
    ]),
    ['principal', 'secundário'],
  )
  assert.deepEqual(
    nomearFluxos([
      '/cam/realmonitor?channel=1&subtype=0',
      '/cam/realmonitor?channel=1&subtype=1',
      '/cam/realmonitor?channel=2&subtype=0',
    ]),
    ['canal 1 · principal', 'canal 1 · secundário', 'canal 2 · principal'],
  )
  assert.deepEqual(nomearFluxos(['/onvif1']), ['principal'])
})

test('o erro do ffprobe decide se a sonda insiste', () => {
  assert.equal(
    classificarErro('method DESCRIBE failed: 401 Unauthorized'),
    'senha',
  )
  assert.equal(classificarErro('Server returned 404 Not Found'), 'caminho')
  assert.equal(
    classificarErro('Nonmatching transport in server reply'),
    'transporte',
  )
  assert.equal(classificarErro('Connection timed out'), 'mudo')
  assert.equal(classificarErro('Invalid data found'), 'outro')
})

test('os endereços de fábrica: Intelbras por canal, XM com a senha no caminho', () => {
  const credencial = { usuario: 'admin', senha: 'a&b' }
  const intelbras = caminhosDaFamilia('intelbras', credencial)
  assert.equal(intelbras[0]?.caminho, '/cam/realmonitor?channel=1&subtype=0')
  assert.equal(intelbras[3]?.caminho, '/cam/realmonitor?channel=4&subtype=0')
  assert.deepEqual(caminhosDaFamilia('xm', credencial), [
    {
      caminho: '/user=admin&password=a%26b&channel=1&stream=0.sdp?real_stream',
      naCredencial: false,
    },
  ])
})

// As sondas abaixo batem em 127.0.0.1:554, que está fechada: sem ONVIF e com
// o `abrir` falso, nada sai da máquina.
const alvo = { ip: '127.0.0.1', rtsp: true, yoosee: false } as const

test('senha recusada: uma tentativa só — o DVR bloqueia a conta', async () => {
  const pedidos: string[] = []
  const sondagem = await sondarCamera(
    { ...alvo, fabricante: 'Intelbras' },
    { usuario: 'admin', senha: 'errada' },
    (url): Promise<Abertura> => {
      pedidos.push(url)
      return Promise.resolve({ erro: 'Server returned 401 Unauthorized' })
    },
  )
  assert.equal(pedidos.length, 1)
  assert.deepEqual(sondagem.fluxos, [])
  assert.match(sondagem.motivo ?? '', /Recusou o usuário admin/)
})

test('o DVR sem ONVIF: abre canal por canal e para no que não existe', async () => {
  const pedidos: string[] = []
  const sondagem = await sondarCamera(
    { ...alvo, fabricante: 'Intelbras' },
    { usuario: 'admin', senha: 'a@b' },
    (url): Promise<Abertura> => {
      pedidos.push(url)
      return Promise.resolve(
        /channel=[12]&/.test(url)
          ? { codec: 'hevc', largura: 1280, altura: 720 }
          : { erro: 'Server returned 404 Not Found' },
      )
    },
  )
  assert.equal(sondagem.familia, 'intelbras')
  assert.equal(pedidos.length, 3)
  assert.equal(
    pedidos[0],
    'rtsp://admin:a%40b@127.0.0.1:554/cam/realmonitor?channel=1&subtype=0',
  )
  assert.deepEqual(
    sondagem.fluxos.map((fluxo) => [fluxo.nome, fluxo.serve, fluxo.comSenha]),
    [
      ['canal 1 · principal', true, true],
      ['canal 2 · principal', true, true],
    ],
  )
  assert.equal(sondagem.motivo, undefined)
})

test('a Yoosee fica fora da sonda: a senha da busca não é dela', async () => {
  let pedidos = 0
  const sondagem = await sondarCamera(
    { ...alvo, yoosee: true },
    { usuario: 'admin', senha: 'x' },
    (): Promise<Abertura> => {
      pedidos += 1
      return Promise.resolve({ codec: 'hevc' })
    },
  )
  assert.equal(pedidos, 0)
  assert.equal(sondagem.familia, 'yoosee')
  assert.match(sondagem.motivo ?? '', /pelo ID/)
})

test('H264 abre, mas não serve: a ponte só decodifica HEVC', async () => {
  const sondagem = await sondarCamera(
    { ...alvo, fabricante: 'Hikvision' },
    { usuario: 'admin', senha: 'x' },
    (): Promise<Abertura> => Promise.resolve({ codec: 'h264' }),
  )
  assert.deepEqual(
    sondagem.fluxos.map((fluxo) => [fluxo.codec, fluxo.serve]),
    [['h264', false]],
  )
})
