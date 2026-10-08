/**
 * Sobe o agente inteiro com um comando: API, painel e pipeline de voz.
 *
 * Existe porque três terminais para ligar um assistente doméstico é fricção
 * que ninguém aceita todo dia — e porque a ordem importa: o pipeline de voz
 * reporta a voz carregada para a API assim que sobe, e se ela não estiver de
 * pé o painel mostra "pipeline offline" sem motivo aparente.
 *
 * O que este script faz que `turbo run dev` não faz:
 *
 * 1. **Checa os pré-requisitos antes de subir nada.** Falhar em dez segundos
 *    com "o modelo não foi baixado" é melhor que falhar em dois minutos com
 *    um traceback de conexão recusada.
 * 2. **Espera cada serviço ficar pronto** antes de subir o próximo.
 * 3. **Prefixa a saída** por serviço, senão três processos escrevendo no mesmo
 *    terminal viram sopa.
 * 4. **Derruba tudo junto** quando um cai ou quando você dá Ctrl+C. Processo
 *    órfão segurando a porta 3333 já custou uma sessão de depuração aqui.
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  watchFile,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

import { servirPainelCompilado } from './painel-compilado.mjs'

const RAIZ = dirname(dirname(fileURLToPath(import.meta.url)))

// --- perfil da máquina ----------------------------------------------------

/**
 * O perfil escolhido no painel (camada "máquina"), gravado pela API ao lado
 * do banco. Ver `docs/teste-performance.md`.
 *
 * **Sem arquivo, nada muda**: o Zelo sobe como sempre subiu. Com ele, cada
 * peça recebe as variáveis do perfil — o Ollama e a escuta podem nem subir, e
 * a câmera ganha teto de detecções, vídeo na CPU ou a emulação de um i3.
 *
 * O arquivo é **vigiado**: escolher outro perfil no painel reinicia a câmera,
 * a API e a voz com ele, em segundos, sem tocar no terminal.
 */
const ARQUIVO_DO_PERFIL = join(
  resolve(
    RAIZ,
    'apps',
    'api',
    dirname(process.env['BANCO_CAMINHO'] ?? './dados/iron.db'),
  ),
  'perfil-da-maquina.json',
)

/** O ambiente de antes de qualquer perfil — para desfazer o anterior. */
const AMBIENTE_DO_ARQUIVO = { ...process.env }

/** Toda variável que algum perfil mexe. Trocar de perfil volta todas antes. */
const CHAVES_DO_PERFIL = [
  'ZELO_PERFIL',
  'ZELO_CONVERSA',
  'OLLAMA_MODELO',
  'VOICE_ESCUTA',
  'VOICE_NUCLEOS',
  'STT_DEVICE',
  'CAMERA_VIDEO',
  'CAMERA_DETECCOES_TOTAIS',
  'CAMERA_YOLO_THREADS',
  'CAMERA_NUCLEOS',
  'CAMERA_SEM_PLACA',
  'CAMERA_RASTREADOR',
  'CAMERA_RECONHECIMENTO',
]

function lerPerfil() {
  if (!existsSync(ARQUIVO_DO_PERFIL)) return null
  try {
    const perfil = JSON.parse(readFileSync(ARQUIVO_DO_PERFIL, 'utf8'))
    return typeof perfil?.perfil === 'string' ? perfil : null
  } catch {
    // Arquivo quebrado vale como "ninguém escolheu" — a API lê igual.
    return null
  }
}

/** As variáveis que o perfil define. `{}` = como sempre foi. */
function ambienteDoPerfil(perfil) {
  if (perfil === null) return {}
  const ambiente = {
    ZELO_PERFIL: perfil.perfil,
    ZELO_CONVERSA: perfil.componentes.conversa ? 'ligada' : 'desligada',
    VOICE_ESCUTA: perfil.componentes.escuta ? 'ligada' : 'desligada',
    CAMERA_VIDEO: perfil.video ?? 'auto',
  }
  // O `ultra` é o de hoje: o modelo continua sendo o do `.env`.
  if (perfil.perfil === 'alto' && perfil.modeloDeConversa) {
    ambiente.OLLAMA_MODELO = perfil.modeloDeConversa
  }
  if (perfil.ondeOuve === 'cpu' || perfil.semPlaca) ambiente.STT_DEVICE = 'cpu'
  if (perfil.deteccoesTotais) {
    ambiente.CAMERA_DETECCOES_TOTAIS = String(perfil.deteccoesTotais)
  }
  if (perfil.threadsDoYolo) {
    ambiente.CAMERA_YOLO_THREADS = String(perfil.threadsDoYolo)
  }
  if (perfil.nucleosEmulados) {
    ambiente.CAMERA_NUCLEOS = String(perfil.nucleosEmulados)
    ambiente.VOICE_NUCLEOS = String(perfil.nucleosEmulados)
  }
  if (perfil.semPlaca) ambiente.CAMERA_SEM_PLACA = '1'
  if (perfil.rastreador) {
    ambiente.CAMERA_RASTREADOR = `${perfil.rastreador}.yaml`
  }
  // O `essencial`: a ponte nem carrega rosto, roupa e placa, e a API não
  // pergunta "você conhece?". Ausente nos perfis gravados antes dele: ligado.
  if (perfil.componentes.reconhecimento === false) {
    ambiente.CAMERA_RECONHECIMENTO = 'desligado'
  }
  return ambiente
}

/** Desfaz o perfil anterior e aplica o novo em `process.env`, que os filhos herdam. */
function aplicarPerfil(perfil) {
  for (const chave of CHAVES_DO_PERFIL) {
    if (AMBIENTE_DO_ARQUIVO[chave] === undefined) delete process.env[chave]
    else process.env[chave] = AMBIENTE_DO_ARQUIVO[chave]
  }
  Object.assign(process.env, ambienteDoPerfil(perfil))
}

function descreverPerfil(perfil) {
  if (perfil === null) return 'sem perfil escolhido (como sempre)'
  const pecas = [
    perfil.componentes.reconhecimento === false
      ? 'YOLO sem reconhecimento'
      : 'YOLO',
    ...(perfil.componentes.escuta ? ['escuta'] : []),
    ...(perfil.componentes.conversa
      ? [process.env['OLLAMA_MODELO'] ?? 'llama3.1:8b']
      : []),
  ]
  return (
    `perfil ${perfil.perfil}` +
    (perfil.emulada ? ` emulando ${perfil.emulada}` : '') +
    ` — ${pecas.join(' + ')} · vídeo ${perfil.video ?? 'auto'}` +
    (perfil.deteccoesTotais
      ? ` · até ${perfil.deteccoesTotais} detecções/s`
      : '')
  )
}

let perfilAtual = lerPerfil()
aplicarPerfil(perfilAtual)

/**
 * **A verificação da máquina vem primeiro** — no `pnpm dev` e no atalho
 * (`Zelo.bat`). Só a casa, a API e o painel sobem; o navegador abre na
 * verificação, e o resto — câmera, wake word, Whisper, Ollama — espera o
 * perfil ser confirmado ali. Pedido do Jose em 2026-10-05: num computador que
 * não aguenta tudo, nada pesado pode começar antes de se saber o que ele
 * aguenta. A tela confirma sozinha, com contagem, se ninguém escolher.
 *
 * `ZELO_INICIO=direto` sobe tudo com o perfil gravado, como antes — é o que
 * o "reiniciar o Zelo" do painel usa (`infra/reiniciar.mjs`).
 */
const ESCOLHER_NO_INICIO = process.env['ZELO_INICIO'] !== 'direto'
/** Verdade entre o painel abrir e o dono escolher o perfil. */
let aguardandoEscolha = false
// A API sabe por aqui que este `pnpm dev` troca o perfil sozinho. Sem a marca
// (um `pnpm dev` de antes disto), ela reinicia tudo pelo `infra/reiniciar.mjs`.
process.env['ZELO_DEV_VIGIA'] = '1'

const CORES = {
  casa: '\x1b[32m',
  api: '\x1b[36m',
  web: '\x1b[35m',
  voz: '\x1b[33m',
  camera: '\x1b[96m',
  celular: '\x1b[95m',
  vozp: '\x1b[34m',
  erro: '\x1b[31m',
  ok: '\x1b[32m',
  fraco: '\x1b[90m',
  fim: '\x1b[0m',
}

const API_HOST = process.env['API_HOST'] ?? '127.0.0.1'
const API_PORT = Number(process.env['API_PORT'] ?? 3333)

// `0.0.0.0` é endereço de escuta, não de destino: dá para servir nele, mas
// conectar nele é comportamento indefinido — no Windows funciona por acaso, e
// falhar aqui pararia o boot inteiro esperando uma saúde que nunca responde.
// Para falar com a própria API, sempre loopback.
const API_LOCAL = ['0.0.0.0', '::'].includes(API_HOST) ? '127.0.0.1' : API_HOST
const API_URL = `http://${API_LOCAL}:${API_PORT}`

const WEB_HOST = process.env['VITE_HOST'] ?? '127.0.0.1'
const WEB_LOCAL = ['0.0.0.0', '::'].includes(WEB_HOST) ? '127.0.0.1' : WEB_HOST
/**
 * **O Zelo leve** (`ZELO_LEVE=1`, o `Zelo.bat leve` e o atalho "Zelo (leve)"):
 * o de quem usa, não o de quem programa. Pedido do Jose em 2026-10-07, para o
 * notebook de 8 GB do cliente — medido ali, as ferramentas de desenvolvimento
 * custavam ~0,6 GB de memória alocada que ninguém usava:
 *
 * - **o painel é o compilado**, servido por este mesmo processo em `:4173` —
 *   sem o Vite de desenvolvimento (`:5173`, React em modo dev e recarga a
 *   quente), sem o `vite preview` e sem os `pnpm` que os seguravam;
 * - **a API roda o mesmo `src/main.ts`** direto no Node, sem o `tsx watch`
 *   (que reiniciava a cada arquivo salvo) nem o `pnpm` por cima.
 *
 * O resto — casa, câmera, voz, perfil vigiado — é igual. O PC e o celular
 * veem o mesmo painel; o `tailscale serve` já aponta para o `:4173`.
 */
const LEVE = process.env['ZELO_LEVE'] === '1'
const PORTA_DO_COMPILADO = 4173
const WEB_URL = `http://${WEB_LOCAL}:${LEVE ? PORTA_DO_COMPILADO : 5173}`
const PONTE_CASA = process.env['PONTE_CASA_URL'] ?? 'http://127.0.0.1:8787'
const CASA_JSON = join(RAIZ, 'integrations', 'tuya', 'casa.json')

/**
 * A casa (Tuya) sobe com este perfil? No `essencial`, não (spec E2,
 * 2026-10-08): o cliente não tem luzes Tuya, e a ponte é um Python a mais no
 * notebook de 8 GB. Nos outros perfis — e sem perfil gravado —, como sempre.
 */
function casaLigada(perfil = perfilAtual) {
  return perfil?.perfil !== 'essencial'
}
const OLLAMA_URL = process.env['OLLAMA_URL'] ?? 'http://127.0.0.1:11434'
// Funções e não constantes: trocar o perfil no painel troca o modelo, a
// conversa e a escuta com o `pnpm dev` no ar.
const ollamaModelo = () => process.env['OLLAMA_MODELO'] ?? 'llama3.1:8b'
const conversaLigada = () => process.env['ZELO_CONVERSA'] !== 'desligada'
const escutaLigada = () => process.env['VOICE_ESCUTA'] !== 'desligada'
const VOZ = process.env['VOICE_MODELO_PUBLICO'] ?? 'pt_BR-faber-medium'
const PONTE_VOZ = process.env['PONTE_VOZ_URL'] ?? 'http://127.0.0.1:8788'
const PONTE_CAMERA = `http://127.0.0.1:${process.env['CAMERA_PORTA'] ?? '8790'}`

// A ponte da câmera roda no Python do sistema, que tem o torch cu128 que a
// RTX 5070 exige — levar torch para o voice/.venv repetiria o erro que D23
// evitou com o XTTS. `-V:3.12` pede ao lançador a instalação registrada, e não
// o venv que estiver ativo no terminal.
// O que dizer para ativar, pelo modelo carregado: `hey_jarvis` → "hey jarvis",
// `.../ei_zelo.onnx` → "ei zelo". O aviso mostra a palavra que funciona.
const FRASE_DE_ATIVACAO =
  (process.env['WAKE_MODELO'] ?? 'hey_jarvis')
    .split(/[\\/]/)
    .at(-1)
    .replace(/\.(onnx|tflite)$/, '')
    .replaceAll('_', ' ')
    .trim() || 'ei zelo'

const PYTHON_CAMERA = process.env['CAMERA_PYTHON'] ?? 'py'
const ARGS_PYTHON_CAMERA = process.env['CAMERA_PYTHON'] ? [] : ['-V:3.12']
const DLL_DO_YOOSEE = join(
  process.env['YOOSEE_PASTA'] ?? 'C:\\Program Files (x86)\\Yoosee',
  'IOT_LIB.dll',
)

// voice/CLAUDE.md, inegociável 2: sem VOICE_PROFILE, a voz é a pública.
const PERFIL_DE_VOZ = (process.env['VOICE_PROFILE'] ?? 'publica').toLowerCase()
const VOZ_PRIVADA = PERFIL_DE_VOZ === 'privada'
const REFERENCIA_PRIVADA = process.env['VOICE_REFERENCIA'] ?? ''

const ehWindows = process.platform === 'win32'

function pythonDe(venv) {
  return join(
    RAIZ,
    'voice',
    venv,
    ehWindows ? 'Scripts' : 'bin',
    ehWindows ? 'python.exe' : 'python',
  )
}

const PYTHON = pythonDe('.venv')
// A voz privada vive noutro ambiente (D23): o coqui-tts arrasta torch e
// rebaixa o numpy, e a voz pública não pode quebrar por causa dela.
const PYTHON_XTTS = pythonDe('.venv-xtts')

const filhos = []
let encerrando = false

/**
 * A saída deste `pnpm dev` também em arquivo, com a hora de cada linha —
 * reescrito a cada subida, para não crescer sem fim.
 *
 * Existe para o relato "detectou e não falou" (2026-10-06): a janela do
 * atalho não guarda nada, e a ordem detecção → foto → fala só se lê com o
 * relógio ao lado. Fica ao lado do banco, fora do Git.
 */
const ARQUIVO_DO_REGISTRO = join(
  dirname(ARQUIVO_DO_PERFIL),
  'ultimo-pnpm-dev.log',
)
let registro
try {
  mkdirSync(dirname(ARQUIVO_DO_REGISTRO), { recursive: true })
  registro = createWriteStream(ARQUIVO_DO_REGISTRO, { flags: 'w' })
  registro.on('error', () => {
    registro = undefined
  })
} catch {
  registro = undefined
}

function registrar(texto) {
  if (registro === undefined) return
  const hora = new Date().toLocaleTimeString('pt-BR', { hour12: false })
  for (const linha of texto.replace(/\x1b\[[0-9;]*m/g, '').split('\n')) {
    if (linha.trim() !== '') registro.write(`${hora} ${linha}\n`)
  }
}

function log(servico, texto) {
  const cor = CORES[servico] ?? CORES.fraco
  for (const linha of texto.split('\n')) {
    if (linha.trim() !== '') {
      process.stdout.write(`${cor}[${servico}]${CORES.fim} ${linha}\n`)
      registrar(`[${servico}] ${linha}`)
    }
  }
}

/**
 * Sinaliza que `morrer` já avisou e já mandou derrubar tudo.
 *
 * `derrubarTudo` só sai do processo 1,6s depois. Sem interromper o fluxo aqui,
 * a subida seguia nesse intervalo: imprimia "[ok]" logo abaixo do "✗", subia a
 * ponte e a API, e a saída as matava no meio — `ELIFECYCLE` na API e pontes
 * órfãs segurando as portas para o próximo `pnpm dev`.
 */
class Encerrado extends Error {}

function morrer(mensagem, comoResolver) {
  if (!encerrando) {
    registrar(`✗ ${mensagem}${comoResolver ? ` — ${comoResolver}` : ''}`)
    process.stdout.write(`\n${CORES.erro}✗ ${mensagem}${CORES.fim}\n`)
    if (comoResolver) {
      process.stdout.write(`${CORES.fraco}  ${comoResolver}${CORES.fim}\n`)
    }
    process.stdout.write('\n')
    derrubarTudo(1)
  }
  throw new Encerrado()
}

// --- pré-requisitos -------------------------------------------------------

/**
 * Cada checagem responde uma pergunta que, se ignorada, vira um erro obscuro
 * lá na frente. A mensagem sempre diz o comando que resolve.
 */
async function conferirPreRequisitos({
  comOllama = true,
  comCasa = casaLigada(),
} = {}) {
  if (!existsSync(PYTHON)) {
    morrer(
      `Ambiente Python não encontrado em ${PYTHON}`,
      'python -m venv voice/.venv && voice/.venv/Scripts/pip install -r voice/requirements.txt',
    )
  }

  // No `essencial` a casa não sobe, e o `casa.json` não é cobrado (E2).
  if (comCasa && !existsSync(CASA_JSON)) {
    morrer(
      'A casa não está configurada (integrations/tuya/casa.json).',
      'Copie integrations/tuya/casa.exemplo.json para casa.json e preencha. Ele fica fora do Git: local_key é credencial.',
    )
  }

  // Cobrada mesmo com a voz privada ativa: ela é o caminho de volta quando a
  // ponte não sobe, e descobrir que ela some do disco no meio de um problema
  // é a pior hora possível.
  const modeloDeVoz = join(RAIZ, 'voice', 'tts', 'voices', `${VOZ}.onnx`)
  if (!existsSync(modeloDeVoz)) {
    morrer(
      `Voz "${VOZ}" não baixada.`,
      `python -m piper.download_voices ${VOZ} --download-dir voice/tts/voices`,
    )
  }

  if (VOZ_PRIVADA) {
    if (!existsSync(PYTHON_XTTS)) {
      morrer(
        `VOICE_PROFILE=privada, mas o ambiente do XTTS não existe em ${PYTHON_XTTS}`,
        'python -m venv voice/.venv-xtts && voice/.venv-xtts/Scripts/pip install -r voice/requirements-xtts.txt',
      )
    }
    // O caminho não tem padrão em código de propósito (voice/CLAUDE.md,
    // inegociável 3): nenhuma referência à voz privada fora de tts/engines/.
    // Quem sabe onde ela está é o seu .env.
    if (!REFERENCIA_PRIVADA) {
      morrer(
        'VOICE_PROFILE=privada, mas VOICE_REFERENCIA não aponta para nenhum áudio.',
        'Defina VOICE_REFERENCIA no .env com o WAV de referência (3 a 10 min de fala limpa). Ou volte para VOICE_PROFILE=publica.',
      )
    }
    if (!existsSync(REFERENCIA_PRIVADA)) {
      morrer(
        `VOICE_REFERENCIA aponta para um arquivo que não existe: ${REFERENCIA_PRIVADA}`,
      )
    }
  }

  if (!comOllama) {
    // Pelo atalho: o Ollama só é cobrado depois, e só se o perfil escolhido
    // na primeira tela tiver conversa.
    log('ok', `Voz ${VOZ} presente. O Ollama será conferido após a escolha.`)
  } else if (conversaLigada()) {
    await conferirOllama()
  } else {
    // Perfil sem conversa (`baixo` e `medio`): o Ollama nem precisa existir.
    log(
      'ok',
      `Voz ${VOZ} presente. Ollama dispensado: ${descreverPerfil(perfilAtual)}.`,
    )
  }

  // A API exposta cobra token de tudo que vem de fora. Sem `VITE_API_TOKEN`, o
  // painel abre no celular e leva 401 em toda chamada — um sintoma que parece
  // rede quebrada e é configuração pela metade.
  if (API_HOST !== API_LOCAL && (process.env['VITE_API_TOKEN'] ?? '') === '') {
    morrer(
      'API_HOST expõe a API na rede, mas VITE_API_TOKEN não foi definido.',
      'O painel levaria 401 em toda chamada. Defina VITE_API_TOKEN com o mesmo valor de API_TOKEN no .env.',
    )
  }
}

async function conferirOllama() {
  // Com tolerância: o Ollama sobe junto com o Windows, e um `pnpm dev` logo
  // depois do login pega ele ainda abrindo.
  let modelos
  for (
    let tentativa = 0;
    modelos === undefined && tentativa < 15;
    tentativa++
  ) {
    try {
      const resposta = await fetch(`${OLLAMA_URL}/api/tags`, {
        signal: AbortSignal.timeout(3000),
      })
      modelos = await resposta.json()
    } catch {
      await new Promise((pronto) => setTimeout(pronto, 1000))
    }
  }
  if (modelos === undefined) {
    morrer(`Ollama não responde em ${OLLAMA_URL}.`, 'ollama serve')
  }

  const nomes = (modelos?.models ?? []).map((m) => m.name)
  if (!nomes.includes(ollamaModelo())) {
    morrer(
      `Modelo "${ollamaModelo()}" não está baixado. Disponíveis: ${nomes.join(', ') || 'nenhum'}`,
      `ollama pull ${ollamaModelo()}`,
    )
  }

  log(
    'ok',
    `Ollama no ar com ${ollamaModelo()}, voz ${VOZ} presente. ` +
      `Voz: ${PERFIL_DE_VOZ}. ${descreverPerfil(perfilAtual)}.`,
  )
}

/**
 * O que falta para subir com conversa — ou `null`, se o Ollama está no ar com
 * o modelo do perfil. Não derruba nada: quem chama decide o que fazer.
 */
async function faltaParaConversar() {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      const resposta = await fetch(`${OLLAMA_URL}/api/tags`, {
        signal: AbortSignal.timeout(3000),
      })
      const nomes = ((await resposta.json())?.models ?? []).map((m) => m.name)
      return nomes.includes(ollamaModelo())
        ? null
        : `o modelo "${ollamaModelo()}" não está baixado (ollama pull ${ollamaModelo()})`
    } catch {
      await new Promise((pronto) => setTimeout(pronto, 1000))
    }
  }
  return `o Ollama não responde em ${OLLAMA_URL}`
}

/** Abre o painel no navegador padrão — o que o atalho promete. */
function abrirNavegador(url) {
  const [comando, argumentos] = ehWindows
    ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin'
      ? ['open', [url]]
      : ['xdg-open', [url]]
  try {
    spawn(comando, argumentos, {
      stdio: 'ignore',
      detached: true,
      shell: false,
      windowsVerbatimArguments: true,
    }).unref()
  } catch {
    log('ok', `Abra o painel em ${url}`)
  }
}

/** A API já responde: outro Zelo está no ar nesta máquina. */
async function jaNoAr() {
  try {
    const resposta = await fetch(`${API_URL}/saude`, {
      signal: AbortSignal.timeout(1500),
    })
    return resposta.ok
  } catch {
    return false
  }
}

// --- processos ------------------------------------------------------------

/**
 * Quedas por serviço que se ressobe sozinho, para não virar laço: mais de
 * `MAXIMO_DE_QUEDAS` em `JANELA_DE_QUEDAS_MS` e ele fica no chão, com aviso.
 */
const quedas = new Map()
/** Filhos derrubados de propósito (troca de perfil): não ressobem sozinhos. */
const parados = new Set()
const MAXIMO_DE_QUEDAS = 5
const JANELA_DE_QUEDAS_MS = 2 * 60_000

function subir(
  servico,
  comando,
  argumentos,
  { opcional = false, ressubir = false, cwd = RAIZ, shell = ehWindows } = {},
) {
  const filho = spawn(comando, argumentos, {
    cwd,
    shell,
    // Sem FORCE_COLOR: o Node avisa que ele anula NO_COLOR, e o aviso aparece
    // duas vezes por processo filho. Cor de sobra já vem do prefixo daqui.
    //
    // PYTHONUTF8: com a saída redirecionada para cá, o Python usa a codepage
    // do sistema (cp1252 no Windows pt-BR) em vez de UTF-8, e morre no
    // primeiro acento ou símbolo. `voice/principal.py` já se protege sozinho;
    // isto cobre o que for impresso antes de ele carregar.
    env: { ...process.env, PYTHONUTF8: '1' },
  })

  filho.stdout.on('data', (dados) => {
    log(servico, dados.toString())
  })
  filho.stderr.on('data', (dados) => {
    log(servico, dados.toString())
  })
  filho.on('exit', (codigo) => {
    if (encerrando || parados.has(filho)) return
    // Serviço opcional que cai sozinho não leva o resto: a câmera é
    // conveniência, e o agente sem ela continua sendo o agente inteiro.
    // A ponte da câmera volta sozinha: a DLL da Yoosee às vezes derruba o
    // processo por dentro, e uma câmera morta até alguém reiniciar tudo foi o
    // "não abriu" de 2026-10-01. Com limite, para não virar laço.
    if (ressubir) {
      const agora = Date.now()
      const recentes = (quedas.get(servico) ?? []).filter(
        (quando) => agora - quando < JANELA_DE_QUEDAS_MS,
      )
      recentes.push(agora)
      quedas.set(servico, recentes)
      if (recentes.length <= MAXIMO_DE_QUEDAS) {
        log(servico, `caiu (código ${codigo}) — subindo de novo em 3s.`)
        setTimeout(() => {
          if (!encerrando) {
            subir(servico, comando, argumentos, {
              opcional,
              ressubir,
              cwd,
              shell,
            })
          }
        }, 3_000)
        return
      }
      log(
        servico,
        `caiu ${String(recentes.length)} vezes em 2 minutos — fica parado. A saída acima diz o motivo.`,
      )
      return
    }
    if (opcional) {
      log(servico, `encerrou com código ${codigo} — o agente segue sem ele.`)
      return
    }
    // Um serviço que cai sozinho derruba o conjunto: um agente sem cérebro ou
    // sem ouvido não é meio agente, é um agente quebrado que finge funcionar.
    try {
      morrer(
        `O serviço "${servico}" encerrou com código ${codigo}.`,
        'A saída dele está acima, com o prefixo do serviço.',
      )
    } catch {
      // `Encerrado`: aqui não há fluxo a interromper, só o encerramento.
    }
  })

  filhos.push({ servico, filho })
  return filho
}

async function esperarResponder(url, servico, tentativas = 90) {
  for (let i = 0; i < tentativas; i++) {
    try {
      const resposta = await fetch(url, { signal: AbortSignal.timeout(1500) })
      if (resposta.ok) return true
    } catch {
      // ainda subindo
    }
    await new Promise((pronto) => setTimeout(pronto, 1000))
  }
  morrer(
    `"${servico}" não respondeu em ${url} depois de ${tentativas}s.`,
    'A saída dele está acima, com o prefixo do serviço.',
  )
  return false
}

/**
 * Manda o Ollama soltar o modelo da VRAM.
 *
 * Ele mantém o modelo carregado por cinco minutos depois da última pergunta, e
 * um modelo de 8B são cinco gigabytes — mais da metade de uma 5070. Encerrar o
 * agente e a placa continuar ocupada por cinco minutos é o tipo de coisa que
 * só se nota quando a próxima coisa não cabe.
 *
 * `keep_alive: 0` é o jeito documentado de descarregar. Melhor esforço com
 * prazo curto: se o Ollama não estiver no ar, não há o que soltar, e ninguém
 * deve esperar por um encerramento.
 */
async function soltarOllama(modelo = ollamaModelo()) {
  try {
    await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: modelo, keep_alive: 0 }),
      signal: AbortSignal.timeout(1500),
    })
  } catch {
    // Ollama fora do ar, ou demorou. Nos dois casos não há o que fazer.
  }
}

function derrubarTudo(codigo = 0) {
  if (encerrando) return
  encerrando = true

  // Antes de matar os filhos, e daqui direto: depender de um processo que está
  // morrendo para liberar memória é depender do que menos se pode garantir.
  void soltarOllama()

  for (const { filho } of filhos) {
    try {
      if (ehWindows) {
        // `taskkill /T` mata a árvore: `pnpm` gera netos, e matar só o pai
        // deixa a porta ocupada.
        spawn('taskkill', ['/pid', String(filho.pid), '/T', '/F'], {
          stdio: 'ignore',
        })
      } else {
        process.kill(-filho.pid, 'SIGTERM')
      }
    } catch {
      // já morreu
    }
  }

  // 1,6s e não 0,5s: o `taskkill /T` precisa percorrer a árvore, e o pedido ao
  // Ollama tem 1,5s de prazo. Sair antes deixaria os dois pela metade —
  // processos órfãos e o modelo ainda na VRAM.
  setTimeout(() => {
    process.exit(codigo)
  }, 1_600)
}

/**
 * A API. No Zelo leve, o Node direto no `src/main.ts`: um processo no lugar
 * de três (`pnpm` → `tsx watch` → `node`), e nenhum reinício por arquivo
 * salvo. Sem `shell`: o caminho do Node pode ter espaço ("Program Files").
 */
function subirApi() {
  if (!LEVE) return subir('api', 'pnpm', ['--filter', '@zelo/api', 'dev'])
  return subir(
    'api',
    process.execPath,
    ['--import', 'tsx', '--env-file-if-exists=../../.env', 'src/main.ts'],
    { cwd: join(RAIZ, 'apps', 'api'), shell: false },
  )
}

const PAINEL_COMPILADO = join(RAIZ, 'apps', 'web', 'dist')
/** De onde o painel compilado sai: mudou algo aqui, o compilado está velho. */
const FONTES_DO_PAINEL = [
  join(RAIZ, '.env'),
  join(RAIZ, 'apps', 'web', 'index.html'),
  join(RAIZ, 'apps', 'web', 'vite.config.ts'),
  join(RAIZ, 'apps', 'web', 'package.json'),
  join(RAIZ, 'apps', 'web', 'public'),
  join(RAIZ, 'apps', 'web', 'src'),
  join(RAIZ, 'packages', 'ui', 'src'),
  join(RAIZ, 'packages', 'contracts', 'src'),
  join(RAIZ, 'packages', 'domain-core', 'src'),
  join(RAIZ, 'packages', 'config'),
]

/** A alteração mais nova de um arquivo ou de uma pasta inteira. 0 = não há. */
function alteradoEm(caminho) {
  let quando = 0
  try {
    const dado = statSync(caminho)
    if (!dado.isDirectory()) return dado.mtimeMs
    for (const item of readdirSync(caminho, { withFileTypes: true })) {
      if (item.name === 'node_modules' || item.name === 'dist') continue
      quando = Math.max(quando, alteradoEm(join(caminho, item.name)))
    }
  } catch {
    // Sumiu no meio da leitura, ou nunca existiu: não conta.
  }
  return quando
}

/**
 * Compila o painel se preciso. No Zelo leve, só quando o código (ou o `.env`,
 * que entra no compilado) mudou desde o último: o `vite build` leva meio
 * minuto e ~0,5 GB num notebook que já pagina — não é coisa de todo boot.
 */
function compilarPainel({ soSeMudou = false } = {}) {
  const pronto = alteradoEm(join(PAINEL_COMPILADO, 'index.html'))
  if (soSeMudou && pronto > 0) {
    const fontes = Math.max(...FONTES_DO_PAINEL.map(alteradoEm))
    if (fontes <= pronto) return true
  }
  log('celular', 'compilando o painel…')
  const build = spawnSync(
    'pnpm',
    ['--filter', '@zelo/web', 'exec', 'vite', 'build', '--logLevel', 'warn'],
    { cwd: RAIZ, shell: ehWindows, encoding: 'utf8', env: process.env },
  )
  if (build.status !== 0) {
    log('celular', `${build.stdout ?? ''}${build.stderr ?? ''}`)
    return false
  }
  return true
}

/**
 * O painel do PC. No Zelo leve, o compilado — o mesmo do celular; fora dele,
 * o Vite de desenvolvimento.
 */
async function subirPainel() {
  if (!LEVE) {
    log('web', 'subindo…')
    subir('web', 'pnpm', ['--filter', '@zelo/web', 'dev'])
    await esperarResponder(WEB_URL, 'web')
    log('ok', `Painel no ar em ${WEB_URL}`)
    return
  }
  const compilou = compilarPainel({ soSeMudou: true })
  if (!existsSync(join(PAINEL_COMPILADO, 'index.html'))) {
    morrer(
      'O painel não compilou, e não há um compilado de antes para servir.',
      'O motivo está acima. Para ver no detalhe: pnpm --filter @zelo/web build',
    )
  }
  if (!compilou) {
    log('erro', 'o painel não compilou — servindo o compilado de antes.')
  }
  try {
    const servidor = await servirPainelCompilado(
      PAINEL_COMPILADO,
      PORTA_DO_COMPILADO,
    )
    // Não segura o processo vivo: quem segura são os filhos.
    servidor.unref()
  } catch (erro) {
    morrer(
      `A porta ${String(PORTA_DO_COMPILADO)} do painel está ocupada (${erro instanceof Error ? erro.message : String(erro)}).`,
      'Outro Zelo está aberto? Feche a janela dele e abra de novo.',
    )
  }
  log('ok', `Painel (compilado) no ar em ${WEB_URL}`)
}

/**
 * O painel do celular: compilado, em `:4173`, sem o HMR do Vite.
 *
 * O HMR recarrega a página toda vez que o socket dele cai — e o iOS derruba
 * os sockets do app instalado a cada ida para segundo plano. Tocar num push
 * virava recarga, modal perdido e microfone pedido de novo (2026-09-30). O
 * `tailscale serve` da porta 443 aponta para cá; o PC segue no `:5173`.
 *
 * Opcional como a câmera: se o build falhar, o PC continua com o painel.
 * Compilado a cada `pnpm dev` — o celular vê o código de quando subiu.
 */
async function subirPainelDoCelular() {
  // No Zelo leve, o celular e o PC já dividem o compilado (`subirPainel`).
  if (LEVE) return
  if (!compilarPainel()) {
    log(
      'celular',
      'o build falhou — o celular fica sem painel até o próximo pnpm dev.',
    )
    return
  }
  subir(
    'celular',
    'pnpm',
    ['--filter', '@zelo/web', 'exec', 'vite', 'preview'],
    { opcional: true },
  )
  log('ok', 'Painel do celular (compilado) em http://127.0.0.1:4173')
}

/**
 * A ponte da câmera da Entrada (`integrations/camera`), se der.
 *
 * Nunca impede o resto de subir: falta de DLL do Yoosee ou de pacote Python
 * vira aviso com o que resolve. E fica parada até alguém abrir a câmera — a
 * sessão, o NVDEC, o NVENC e o YOLO só existem enquanto alguém assiste.
 */
async function subirCamera() {
  // Sem a DLL a ponte sobe do mesmo jeito: a câmera RTSP (Intelbras, XM,
  // Hikvision) não passa por ela. Desligar tudo aqui deixava sem vídeo o
  // cliente que não tem nenhuma Yoosee (2026-10-06). Só a Yoosee pelo id
  // fica de fora, e a ponte diz isso quando alguém tenta abri-la.
  if (!existsSync(DLL_DO_YOOSEE)) {
    log(
      'camera',
      `sem ${DLL_DO_YOOSEE} — só as câmeras RTSP abrem; a Yoosee pelo id, não.`,
    )
  }
  const conferencia = spawnSync(
    PYTHON_CAMERA,
    [
      ...ARGS_PYTHON_CAMERA,
      '-c',
      `"import importlib.util as u; print(','.join(m for m in ('av','websockets','ultralytics','torch') if u.find_spec(m) is None))"`,
    ],
    { encoding: 'utf8', shell: ehWindows },
  )
  const faltam = (conferencia.stdout ?? '').trim()
  if (conferencia.status !== 0 || faltam !== '') {
    log(
      'camera',
      `Python da câmera sem ${faltam || 'interpretador'} — câmera desligada. ` +
        'Defina CAMERA_PYTHON com um Python que tenha av, websockets, ultralytics e torch cu128.',
    )
    return
  }

  log('camera', 'subindo…')
  subir(
    'camera',
    PYTHON_CAMERA,
    [...ARGS_PYTHON_CAMERA, '-u', '-m', 'integrations.camera.ponte'],
    { opcional: true, ressubir: true },
  )
  for (let i = 0; i < 20; i++) {
    try {
      const resposta = await fetch(`${PONTE_CAMERA}/saude`, {
        signal: AbortSignal.timeout(1000),
      })
      if (resposta.ok) {
        log('ok', `Ponte da câmera no ar em ${PONTE_CAMERA}`)
        return
      }
    } catch {
      // ainda subindo
    }
    await new Promise((pronto) => setTimeout(pronto, 500))
  }
  log('camera', 'não respondeu a tempo — o agente segue sem câmera.')
}

/**
 * A ponte da voz privada, antes do pipeline: ele pergunta a taxa de
 * amostragem a ela para abrir a saída de áudio, e falha na largada se ela não
 * estiver de pé. Carga a frio de ~11s, por isso a espera é generosa.
 */
async function subirVozPrivada() {
  if (!VOZ_PRIVADA) return
  log('vozp', 'subindo a voz privada…')
  subir('vozp', PYTHON_XTTS, [
    '-u',
    join('voice', 'ponte_xtts.py'),
    '--referencia',
    REFERENCIA_PRIVADA,
  ])
  await esperarResponder(`${PONTE_VOZ}/saude`, 'vozp', 120)
  log('ok', `Voz privada no ar em ${PONTE_VOZ}`)
}

// --- orquestração ---------------------------------------------------------

/**
 * Pelo atalho: a casa, a API e o painel — e mais nada, até o dono escolher o
 * perfil na primeira tela. A escolha grava o arquivo do perfil, o vigia vê, e
 * `trocarPerfil` sobe o resto com ele.
 */
async function principalEsperandoEscolha() {
  // Sem perfil gravado ainda (a primeira vez), o `casa.json` não é cobrado
  // aqui: quem escolher o `essencial` não precisa dele. A troca de perfil
  // (`acertarCasa`) sobe a casa depois, se o perfil escolhido usar.
  await conferirPreRequisitos({
    comOllama: false,
    comCasa: perfilAtual !== null && casaLigada(),
  })

  if (casaLigada() && existsSync(CASA_JSON)) {
    await subirCasa()
  } else if (!casaLigada()) {
    log('ok', 'Perfil essencial: a casa (Tuya) não sobe.')
  }

  // A API desta espera não conversa (o Ollama pode nem existir) e diz ao
  // painel que está esperando: é o que faz a primeira tela aparecer.
  aguardandoEscolha = true
  process.env['ZELO_AGUARDANDO_PERFIL'] = '1'
  process.env['ZELO_CONVERSA'] = 'desligada'
  log('api', 'subindo…')
  subirApi()
  await esperarResponder(`${API_URL}/saude`, 'api')
  log('ok', `API no ar em ${API_URL}`)

  await subirPainel()

  vigiarPerfil()
  abrirNavegador(WEB_URL)
  process.stdout.write(
    `\n${CORES.ok}Painel aberto na verificação da máquina.${CORES.fim} ${CORES.fraco}Escolha o perfil na tela — a câmera, a voz e o resto sobem com ele. Esta janela é o Zelo: fechá-la encerra tudo.${CORES.fim}\n\n`,
  )
}

async function principal() {
  if (ESCOLHER_NO_INICIO && (await jaNoAr())) {
    // Dois cliques no atalho: o segundo só leva ao painel que já existe.
    log('ok', `O Zelo já está no ar — abrindo o painel em ${WEB_URL}.`)
    abrirNavegador(WEB_URL)
    setTimeout(() => process.exit(0), 1_500)
    return
  }
  process.stdout.write(
    `\n\x1b[1mZELO_SECURITY_IA\x1b[0m ${CORES.fraco}— ${
      ESCOLHER_NO_INICIO ? 'abrindo a verificação da máquina' : 'subindo tudo'
    }${CORES.fim}\n\n`,
  )
  if (ESCOLHER_NO_INICIO) {
    await principalEsperandoEscolha()
    return
  }

  await conferirPreRequisitos()

  // A casa primeiro: a API lista os dispositivos no primeiro comando, e uma
  // ponte que ainda não subiu faz o agente dizer "não encontrei esse
  // dispositivo" — resposta plausível e errada, que é a pior espécie.
  // No `essencial` não há comando de voz nem casa (E2).
  if (casaLigada()) {
    await subirCasa()
  } else {
    log('ok', 'Perfil essencial: a casa (Tuya) não sobe.')
  }

  await subirCamera()

  log('api', 'subindo…')
  subirApi()
  await esperarResponder(`${API_URL}/saude`, 'api')
  log('ok', `API no ar em ${API_URL}`)

  await subirPainel()

  await subirPainelDoCelular()
  if (WEB_HOST !== WEB_LOCAL && !LEVE) {
    log(
      'ok',
      `Painel também na rede — abra http://<ip-desta-maquina>:5173 no celular.`,
    )
  }

  await subirVozPrivada()

  // Por último: ele reporta a voz carregada para a API assim que sobe, e
  // precisa dela de pé para o painel mostrar a voz ativa em vez de "offline".
  log('voz', 'subindo…')
  // Volta sozinha se cair, como a câmera: assim uma correção na voz entra
  // derrubando só ela, sem parar o resto (2026-10-02). Caindo em laço, para
  // — e aí o agente fica sem voz, mas com o motivo na saída acima.
  subir('voz', PYTHON, ['-u', '-m', 'voice.principal'], { ressubir: true })

  process.stdout.write(
    `\n${CORES.ok}Tudo no ar.${CORES.fim} ${CORES.fraco}${
      escutaLigada()
        ? `Diga "${FRASE_DE_ATIVACAO}", espere o bipe e fale.`
        : 'Perfil sem escuta: o Zelo só fala os avisos.'
    } Ctrl+C encerra tudo.${CORES.fim}\n\n`,
  )

  vigiarPerfil()
}

/** Sobe a ponte da casa (Tuya) e espera ela responder. */
async function subirCasa() {
  log('casa', 'subindo…')
  subir('casa', PYTHON, ['-u', '-m', 'integrations.tuya.ponte'])
  await esperarResponder(`${PONTE_CASA}/saude`, 'casa', 20)
  log('ok', `Ponte da casa no ar em ${PONTE_CASA}`)
}

/**
 * A casa de acordo com o perfil novo: sai ao entrar no `essencial`, sobe ao
 * sair dele (ou na primeira escolha, se o perfil usar). Sem `casa.json`, o
 * Zelo segue sem ela e diz por quê — no meio de uma troca não se derruba tudo.
 */
async function acertarCasa(perfil) {
  const viva = filhos.find((item) => item.servico === 'casa')
  if (!casaLigada(perfil)) {
    if (viva !== undefined) {
      await parar(viva)
      log('ok', 'Perfil essencial: a casa (Tuya) saiu.')
    }
    return
  }
  if (viva !== undefined) return
  if (!existsSync(CASA_JSON)) {
    log(
      'erro',
      'A casa não está configurada (integrations/tuya/casa.json): o Zelo segue sem ela. ' +
        'Copie integrations/tuya/casa.exemplo.json para casa.json e preencha.',
    )
    return
  }
  await subirCasa()
}

// --- troca de perfil com o agente no ar -----------------------------------

/** Mata a árvore de um filho e espera ele sair — sem ele ressubir sozinho. */
function parar({ servico, filho }) {
  parados.add(filho)
  const indice = filhos.findIndex((item) => item.filho === filho)
  if (indice >= 0) filhos.splice(indice, 1)
  if (filho.exitCode !== null) return Promise.resolve()
  log(servico, 'parando para trocar de perfil…')
  return new Promise((pronto) => {
    filho.once('exit', () => {
      pronto()
    })
    try {
      if (ehWindows) {
        spawn('taskkill', ['/pid', String(filho.pid), '/T', '/F'], {
          stdio: 'ignore',
        })
      } else {
        process.kill(-filho.pid, 'SIGTERM')
      }
    } catch {
      pronto()
    }
  })
}

let trocando = false

/**
 * O painel gravou outro perfil: câmera, API e voz descem e sobem de novo com
 * ele, na ordem do boot. A casa, o painel e o celular ficam como estão.
 */
async function trocarPerfil() {
  const novo = lerPerfil()
  // Esperando a escolha, o mesmo perfil de antes também vale: "entrar como da
  // última vez" regrava o arquivo, e é isso que solta o resto.
  if (
    trocando ||
    (!aguardandoEscolha && JSON.stringify(novo) === JSON.stringify(perfilAtual))
  ) {
    return
  }
  trocando = true
  const primeiraSubida = aguardandoEscolha
  try {
    const modeloAnterior = ollamaModelo()
    const conversaAntes = conversaLigada()
    perfilAtual = novo
    aplicarPerfil(novo)
    if (primeiraSubida) {
      aguardandoEscolha = false
      delete process.env['ZELO_AGUARDANDO_PERFIL']
      log('ok', `Perfil escolhido: ${descreverPerfil(novo)}. Subindo o resto.`)
      // Escolheu um perfil com conversa e o Ollama não está pronto: sobe sem
      // ela, dizendo o motivo, em vez de não subir nada. O painel já tinha
      // avisado na tela de escolha.
      const falta = conversaLigada() ? await faltaParaConversar() : null
      if (falta !== null) {
        process.env['ZELO_CONVERSA'] = 'desligada'
        log(
          'erro',
          `Conversa desligada nesta subida: ${falta}. O resto do Zelo sobe normalmente.`,
        )
      }
    } else {
      log('ok', `Trocando para ${descreverPerfil(novo)}.`)
    }

    // O modelo que saiu solta a placa — faz parte do que se quer ver.
    if (
      conversaAntes &&
      (!conversaLigada() || ollamaModelo() !== modeloAnterior)
    ) {
      await soltarOllama(modeloAnterior)
    }
    if (conversaLigada() && ollamaModelo() !== modeloAnterior) {
      log(
        'api',
        `conversa com ${ollamaModelo()} — se não estiver baixado: ollama pull ${ollamaModelo()}`,
      )
    }

    // A casa antes da API, como no boot (E2: o `essencial` não tem casa).
    await acertarCasa(novo)

    for (const servico of ['voz', 'api', 'camera']) {
      const vivo = filhos.find((item) => item.servico === servico)
      if (vivo !== undefined) await parar(vivo)
    }
    quedas.clear()
    // O `taskkill` devolve antes de o Windows soltar as portas.
    await new Promise((pronto) => setTimeout(pronto, 1_500))

    await subirCamera()
    log('api', 'subindo…')
    subirApi()
    await esperarResponder(`${API_URL}/saude`, 'api')
    log('ok', `API no ar em ${API_URL}`)
    if (primeiraSubida) {
      // O que o boot comum faz depois do painel, e a espera tinha adiado.
      await subirPainelDoCelular()
      await subirVozPrivada()
    }
    log('voz', 'subindo…')
    subir('voz', PYTHON, ['-u', '-m', 'voice.principal'], { ressubir: true })
    log('ok', `Perfil aplicado: ${descreverPerfil(novo)}.`)
    if (primeiraSubida) {
      process.stdout.write(
        `\n${CORES.ok}Tudo no ar.${CORES.fim} ${CORES.fraco}${
          escutaLigada()
            ? `Diga "${FRASE_DE_ATIVACAO}", espere o bipe e fale.`
            : 'Perfil sem escuta: o Zelo só fala os avisos.'
        } Fechar esta janela encerra tudo.${CORES.fim}\n\n`,
      )
    }
  } catch (erro) {
    if (erro instanceof Encerrado) return
    log(
      'erro',
      `a troca de perfil falhou: ${erro instanceof Error ? erro.message : String(erro)}`,
    )
  } finally {
    trocando = false
  }
}

function vigiarPerfil() {
  watchFile(ARQUIVO_DO_PERFIL, { interval: 1_000 }, (atual, anterior) => {
    if (atual.mtimeMs !== anterior.mtimeMs && !encerrando) void trocarPerfil()
  })
}

// Ctrl+C, `taskkill` sem `/F`, e o fechar da janela do terminal. Os três
// chegam por sinais diferentes no Windows, e tratar só o primeiro deixava
// processos vivos e a VRAM ocupada nos outros dois.
for (const sinal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(sinal, () => {
    process.stdout.write(
      `\n${CORES.fraco}encerrando tudo e soltando a GPU…${CORES.fim}\n`,
    )
    derrubarTudo(0)
  })
}

principal().catch((erro) => {
  if (erro instanceof Encerrado) return
  try {
    morrer(erro instanceof Error ? erro.message : String(erro))
  } catch {
    // `Encerrado` — o encerramento já está agendado.
  }
})
