/**
 * O microfone do navegador — o celular virando entrada de voz do agente.
 *
 * A máquina tem o openWakeWord escutando a palavra de ativação o tempo todo; o celular
 * não. Rodar detecção de palavra de ativação dentro do navegador significaria
 * um segundo modelo, no aparelho de bateria menor, transmitindo áudio por uma
 * VPN o dia inteiro para escutar silêncio. Então aqui quem abre o microfone é
 * o dedo: aperta, fala, aperta de novo.
 *
 * O áudio sai daqui como PCM 16 bits mono 16kHz — exatamente o formato que o
 * `faster-whisper` do pipeline consome. Converter aqui, e não lá, mantém a
 * transcrição idêntica à do microfone da máquina: um caminho de áudio, um
 * formato, um modelo.
 */

/** O que o pipeline de voz consome. Não é escolha estética. */
const TAXA_ALVO = 16_000

/**
 * Quantas amostras por bloco de captura.
 *
 * 4096 a 48kHz são ~85ms, perto dos 80ms do quadro do pipeline. Menor gasta
 * mais viagens de socket sem melhorar nada — o Whisper só transcreve no fim.
 */
const BLOCO = 4096

/** O dedo esqueceu no botão. O pipeline corta nos 25s; aqui nem chega lá. */
const LIMITE_MS = 25_000

export class MicrofoneNegado extends Error {}
export class MicrofoneIndisponivel extends Error {}

export interface Captura {
  /** Encerra e libera o microfone. Idempotente. */
  parar: () => void
  /**
   * Para de mandar áudio sem fechar o microfone.
   *
   * Serve para o modo "ei zelo": enquanto o agente responde pelo alto-falante
   * do próprio aparelho, o que o microfone capta é a voz dele. Sem isto, a
   * resposta atravessa a palavra de ativação e vira a próxima pergunta.
   * Fechar e reabrir o microfone a cada resposta acenderia o indicador de
   * gravação do sistema a cada frase e pediria permissão de novo no iPhone.
   */
  silenciar: (valor: boolean) => void
}

/**
 * O navegador só entrega microfone em contexto seguro.
 *
 * `localhost` conta como seguro, então isto é `true` no PC mesmo sem HTTPS —
 * quem cai no `false` é o celular abrindo por IP na LAN. É por isso que o
 * acesso pelo telefone passa pelo Tailscale: não é capricho de segurança, é o
 * que destrava o microfone.
 */
export function microfoneDisponivel(): boolean {
  // `in` e não comparação com `undefined`: os tipos do DOM declaram
  // `mediaDevices` como sempre presente, mas o navegador **não a define** fora
  // de contexto seguro. Aqui a checagem em tempo de execução é a que vale.
  return window.isSecureContext && 'mediaDevices' in navigator
}

/**
 * Converte de qualquer taxa para 16kHz por interpolação linear.
 *
 * O `AudioContext` aceita `sampleRate` no construtor e reamostra sozinho, mas
 * nem todo navegador honra o pedido para entrada — o Safari do iPhone às
 * vezes devolve a taxa do hardware assim mesmo. Reamostrar aqui custa alguns
 * microssegundos por bloco e remove a dúvida; confiar e estar errado renderia
 * áudio três vezes mais rápido, e o Whisper transcreveria guincho.
 */
function paraDezesseisK(entrada: Float32Array, taxa: number): Float32Array {
  if (taxa === TAXA_ALVO) return entrada

  const razao = taxa / TAXA_ALVO
  const saida = new Float32Array(Math.floor(entrada.length / razao))

  for (let i = 0; i < saida.length; i += 1) {
    const posicao = i * razao
    const antes = Math.floor(posicao)
    const depois = Math.min(antes + 1, entrada.length - 1)
    const peso = posicao - antes
    saida[i] =
      (entrada[antes] ?? 0) * (1 - peso) + (entrada[depois] ?? 0) * peso
  }

  return saida
}

/** Float32 (-1..1) para PCM 16 bits, base64 — o que o contrato transporta. */
function paraBase64(amostras: Float32Array): string {
  const pcm = new Int16Array(amostras.length)
  for (let i = 0; i < amostras.length; i += 1) {
    const valor = Math.max(-1, Math.min(1, amostras[i] ?? 0))
    // Assimétrico de propósito: 32767 no positivo e 32768 no negativo é a
    // faixa real do inteiro de 16 bits. Usar 32767 nos dois lados estoura.
    pcm[i] = valor < 0 ? valor * 0x8000 : valor * 0x7fff
  }

  const bytes = new Uint8Array(pcm.buffer)
  let binario = ''
  // Em pedaços porque `String.fromCharCode(...bytes)` com um array grande
  // estoura a pilha de argumentos — 8192 é folgado em qualquer navegador.
  for (let i = 0; i < bytes.length; i += 8192) {
    binario += String.fromCharCode(...bytes.subarray(i, i + 8192))
  }
  return btoa(binario)
}

/**
 * Abre o microfone e vai entregando pedaços até alguém chamar `parar`.
 *
 * `aoPedaco` recebe base64 pronto; `aoFim` avisa que a captura acabou — por
 * ordem do usuário ou por estouro do limite de tempo.
 */
export async function capturar({
  aoPedaco,
  aoFim,
  aoNivel,
}: {
  aoPedaco: (pcm: string) => void
  aoFim: () => void
  aoNivel?: (valor: number) => void
}): Promise<Captura> {
  if (!microfoneDisponivel()) {
    throw new MicrofoneIndisponivel(
      'O navegador só libera o microfone em HTTPS. Abra o painel pelo ' +
        'endereço do Tailscale.',
    )
  }

  /*
   * O contexto nasce ANTES de pedir o microfone, e não depois.
   *
   * O Safari do iPhone só deixa criar `AudioContext` dentro do gesto do
   * usuário, e o `await` do `getUserMedia` encerra esse gesto. Criado depois,
   * ele nasce suspenso e `onaudioprocess` nunca dispara: o botão acende, o
   * microfone liga, e não chega uma amostra sequer.
   *
   * `sampleRate` no construtor é pedido, não garantia — daí o `catch` e o
   * reamostrador em `paraDezesseisK`.
   */
  let contexto: AudioContext
  try {
    contexto = new AudioContext({ sampleRate: TAXA_ALVO })
  } catch {
    contexto = new AudioContext()
  }

  let fluxo: MediaStream
  try {
    fluxo = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        // O agente responde pelo alto-falante da máquina, mas o celular pode
        // estar do lado dela. Sem cancelamento de eco, a resposta dele volta
        // pelo microfone do telefone e vira a próxima pergunta.
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
  } catch (erro) {
    // `NotAllowedError` é o usuário recusando; qualquer outra coisa é aparelho
    // ocupado ou inexistente. A diferença importa: uma se resolve na barra de
    // endereço, a outra não.
    void contexto.close()
    if (erro instanceof DOMException && erro.name === 'NotAllowedError') {
      throw new MicrofoneNegado(
        'Permissão de microfone negada. Libere no cadeado da barra de ' +
          'endereço e tente de novo.',
      )
    }
    throw new MicrofoneIndisponivel('Não consegui abrir o microfone.')
  }

  // Suspenso é o estado inicial em quase todo navegador móvel.
  await contexto.resume()

  const origem = contexto.createMediaStreamSource(fluxo)

  const modulo = URL.createObjectURL(
    new Blob([FONTE_DO_COLETOR], { type: 'text/javascript' }),
  )
  try {
    await contexto.audioWorklet.addModule(modulo)
  } finally {
    // O navegador já leu o módulo; segurar a URL só vazaria memória.
    URL.revokeObjectURL(modulo)
  }

  const coletor = new AudioWorkletNode(contexto, 'coletor-de-voz', {
    numberOfInputs: 1,
    // Zero saídas: o nó não produz som, e um worklet de captura ligado ao
    // alto-falante seria microfonia. Diferente do `ScriptProcessorNode`, o
    // worklet é agendado por estar conectado à origem — não precisa alcançar
    // o `destination`.
    numberOfOutputs: 0,
    processorOptions: { bloco: BLOCO },
  })

  let parado = false
  let mudo = false

  function parar(): void {
    if (parado) return
    parado = true

    coletor.port.onmessage = null
    coletor.disconnect()
    origem.disconnect()
    // Sem isto o indicador de gravação do sistema fica aceso depois de o
    // usuário soltar o botão — e um microfone que parece ligado é pior que
    // um que não funciona.
    for (const trilha of fluxo.getTracks()) trilha.stop()
    void contexto.close()

    clearTimeout(desarmar)
    aoFim()
  }

  const desarmar = setTimeout(parar, LIMITE_MS)

  coletor.port.onmessage = (mensagem: MessageEvent<Float32Array>) => {
    if (parado || mudo) return

    const amostras = paraDezesseisK(mensagem.data, contexto.sampleRate)
    aoPedaco(paraBase64(amostras))

    if (aoNivel !== undefined) {
      let soma = 0
      for (const amostra of amostras) soma += amostra * amostra
      // Mesma escala do nível que vem do pipeline: o Core reage à voz do
      // celular como reage à do microfone da máquina.
      aoNivel(Math.min(1, Math.sqrt(soma / amostras.length) * 8))
    }
  }

  origem.connect(coletor)

  return {
    parar,
    silenciar: (valor) => {
      mudo = valor
      // Zera o indicador ao silenciar: um anel parado num valor antigo diria
      // que o microfone está captando aquilo agora.
      if (valor && aoNivel !== undefined) aoNivel(0)
    },
  }
}

/**
 * O coletor, que roda na thread de áudio.
 *
 * Fonte em texto, e não arquivo próprio, porque `addModule` só aceita URL e o
 * Vite não serve um `.js` solto do `src` — o blob evita ter que tratar este
 * pedaço como asset público, com caminho diferente em desenvolvimento e em
 * build.
 *
 * Ele não converte nem comprime nada: acumula 128 quadros de cada vez até
 * fechar um bloco e manda para a thread principal. Trabalho pesado aqui
 * atrasaria o relógio de áudio e produziria estalo na captura.
 */
const FONTE_DO_COLETOR = `
class ColetorDeVoz extends AudioWorkletProcessor {
  constructor(opcoes) {
    super()
    this.tamanho = opcoes.processorOptions.bloco
    this.buffer = new Float32Array(this.tamanho)
    this.escrito = 0
  }

  process(entradas) {
    const canal = entradas[0] && entradas[0][0]
    // Sem canal significa que a trilha acabou — devolver false aqui encerraria
    // o processador antes de o \`parar\` limpar o resto.
    if (!canal) return true

    for (let i = 0; i < canal.length; i += 1) {
      this.buffer[this.escrito] = canal[i]
      this.escrito += 1
      if (this.escrito === this.tamanho) {
        // Cópia, e não o buffer: transferir deixaria este processador sem onde
        // escrever o próximo quadro.
        this.port.postMessage(this.buffer.slice(0))
        this.escrito = 0
      }
    }
    return true
  }
}

registerProcessor('coletor-de-voz', ColetorDeVoz)
`
