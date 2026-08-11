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
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'

const RAIZ = dirname(dirname(fileURLToPath(import.meta.url)))

const CORES = {
  casa: '\x1b[32m',
  api: '\x1b[36m',
  web: '\x1b[35m',
  voz: '\x1b[33m',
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
const WEB_URL = `http://${WEB_LOCAL}:5173`
const PONTE_CASA = process.env['PONTE_CASA_URL'] ?? 'http://127.0.0.1:8787'
const OLLAMA_URL = process.env['OLLAMA_URL'] ?? 'http://127.0.0.1:11434'
const OLLAMA_MODELO = process.env['OLLAMA_MODELO'] ?? 'llama3.1:8b'
const VOZ = process.env['VOICE_MODELO_PUBLICO'] ?? 'pt_BR-faber-medium'
const PONTE_VOZ = process.env['PONTE_VOZ_URL'] ?? 'http://127.0.0.1:8788'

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

function log(servico, texto) {
  const cor = CORES[servico] ?? CORES.fraco
  for (const linha of texto.split('\n')) {
    if (linha.trim() !== '') {
      process.stdout.write(`${cor}[${servico}]${CORES.fim} ${linha}\n`)
    }
  }
}

function morrer(mensagem, comoResolver) {
  process.stdout.write(`\n${CORES.erro}✗ ${mensagem}${CORES.fim}\n`)
  if (comoResolver) {
    process.stdout.write(`${CORES.fraco}  ${comoResolver}${CORES.fim}\n`)
  }
  process.stdout.write('\n')
  derrubarTudo(1)
}

// --- pré-requisitos -------------------------------------------------------

/**
 * Cada checagem responde uma pergunta que, se ignorada, vira um erro obscuro
 * lá na frente. A mensagem sempre diz o comando que resolve.
 */
async function conferirPreRequisitos() {
  if (!existsSync(PYTHON)) {
    morrer(
      `Ambiente Python não encontrado em ${PYTHON}`,
      'python -m venv voice/.venv && voice/.venv/Scripts/pip install -r voice/requirements.txt',
    )
  }

  const casa = join(RAIZ, 'integrations', 'tuya', 'casa.json')
  if (!existsSync(casa)) {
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

  let modelos
  try {
    const resposta = await fetch(`${OLLAMA_URL}/api/tags`, {
      signal: AbortSignal.timeout(3000),
    })
    modelos = await resposta.json()
  } catch {
    morrer(`Ollama não responde em ${OLLAMA_URL}.`, 'ollama serve')
  }

  const nomes = (modelos?.models ?? []).map((m) => m.name)
  if (!nomes.includes(OLLAMA_MODELO)) {
    morrer(
      `Modelo "${OLLAMA_MODELO}" não está baixado. Disponíveis: ${nomes.join(', ') || 'nenhum'}`,
      `ollama pull ${OLLAMA_MODELO}`,
    )
  }

  log(
    'ok',
    `Ollama no ar com ${OLLAMA_MODELO}, voz ${VOZ} presente. ` +
      `Perfil: ${PERFIL_DE_VOZ}.`,
  )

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

// --- processos ------------------------------------------------------------

function subir(servico, comando, argumentos) {
  const filho = spawn(comando, argumentos, {
    cwd: RAIZ,
    shell: ehWindows,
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
    if (encerrando) return
    // Um serviço que cai sozinho derruba o conjunto: um agente sem cérebro ou
    // sem ouvido não é meio agente, é um agente quebrado que finge funcionar.
    morrer(
      `O serviço "${servico}" encerrou com código ${codigo}.`,
      'A saída dele está acima, com o prefixo do serviço.',
    )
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
async function soltarOllama() {
  try {
    await fetch(`${OLLAMA_URL}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: OLLAMA_MODELO, keep_alive: 0 }),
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

// --- orquestração ---------------------------------------------------------

async function principal() {
  process.stdout.write(
    `\n\x1b[1mIRON_MAN_IA\x1b[0m ${CORES.fraco}— subindo tudo${CORES.fim}\n\n`,
  )

  await conferirPreRequisitos()

  // A casa primeiro: a API lista os dispositivos no primeiro comando, e uma
  // ponte que ainda não subiu faz o agente dizer "não encontrei esse
  // dispositivo" — resposta plausível e errada, que é a pior espécie.
  log('casa', 'subindo…')
  subir('casa', PYTHON, ['-u', '-m', 'integrations.tuya.ponte'])
  await esperarResponder(`${PONTE_CASA}/saude`, 'casa', 20)
  log('ok', `Ponte da casa no ar em ${PONTE_CASA}`)

  log('api', 'subindo…')
  subir('api', 'pnpm', ['--filter', '@iron/api', 'dev'])
  await esperarResponder(`${API_URL}/saude`, 'api')
  log('ok', `API no ar em ${API_URL}`)

  log('web', 'subindo…')
  subir('web', 'pnpm', ['--filter', '@iron/web', 'dev'])
  await esperarResponder(WEB_URL, 'web')
  log('ok', `Painel no ar em ${WEB_URL}`)
  if (WEB_HOST !== WEB_LOCAL) {
    log(
      'ok',
      `Painel também na rede — abra http://<ip-desta-maquina>:5173 no celular.`,
    )
  }

  // A ponte da voz privada antes do pipeline: ele pergunta a taxa de
  // amostragem a ela para abrir a saída de áudio, e falha na largada se ela
  // não estiver de pé. Carga a frio de ~11s, por isso a espera é generosa.
  if (VOZ_PRIVADA) {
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

  // Por último: ele reporta a voz carregada para a API assim que sobe, e
  // precisa dela de pé para o painel mostrar a voz ativa em vez de "offline".
  log('voz', 'subindo…')
  subir('voz', PYTHON, ['-u', '-m', 'voice.principal'])

  process.stdout.write(
    `\n${CORES.ok}Tudo no ar.${CORES.fim} ${CORES.fraco}Diga "hey jarvis", espere o bipe e fale. Ctrl+C encerra tudo.${CORES.fim}\n\n`,
  )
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
  morrer(erro instanceof Error ? erro.message : String(erro))
})
