/**
 * A voz do agente saindo no navegador.
 *
 * Quando a pergunta veio daqui, a resposta sai daqui. O pipeline manda a fala
 * já sintetizada em PCM 16 bits mono — pelo mesmo socket, no mesmo formato da
 * ida — e este módulo enfileira os pedaços de volta no relógio de áudio.
 *
 * **Agendado, e não tocado um de cada vez.** Cada pedaço é marcado para
 * começar exatamente onde o anterior termina. Tocar por evento — esperar
 * acabar para começar o próximo — deixaria um silêncio do tamanho da viagem de
 * rede entre cada frase, e o Piper entrega frase a frase.
 */

/**
 * Folga antes da primeira amostra.
 *
 * O relógio de áudio não espera: um pedaço agendado para "agora" chega tarde e
 * é descartado, o que aparece como um estalo. 120ms é curto o bastante para
 * ninguém perceber e longo o bastante para absorver a variação do túnel.
 */
const FOLGA_S = 0.12

export class AltoFalante {
  #contexto: AudioContext | undefined
  #taxa = 22_050
  #proximo = 0
  #tocando = 0

  /**
   * Prepara o áudio **dentro do gesto do usuário**.
   *
   * O iPhone só deixa criar e retomar um `AudioContext` durante um toque. Se
   * o contexto nascesse quando a primeira resposta chegasse, ele nasceria
   * suspenso e nada tocaria — sem erro nenhum, o que é o pior jeito de
   * falhar. Por isso quem chama isto é o botão, não o evento.
   */
  preparar(): void {
    this.#contexto ??= new AudioContext()
    // "interrupted" é o estado do Safari depois de uma ligação ou do app ir
    // para segundo plano; o `resume` dentro de um toque o traz de volta.
    if (this.#contexto.state !== 'running') void this.#contexto.resume()
  }

  /**
   * Som liberado neste aparelho? No iPhone, só depois do primeiro toque na
   * tela — o painel mostra um aviso até lá.
   */
  get liberado(): boolean {
    return this.#contexto?.state === 'running'
  }

  /** O pipeline vai começar a falar, nesta taxa. */
  abrir(taxa: number): void {
    this.#taxa = taxa
    this.#proximo = 0
    this.preparar()
  }

  /** Um pedaço de PCM 16 bits mono, base64. */
  tocar(pcm: string): void {
    const contexto = this.#contexto
    if (contexto === undefined || contexto.state === 'closed') return

    const binario = atob(pcm)
    const bytes = new Uint8Array(binario.length)
    for (let i = 0; i < binario.length; i += 1) bytes[i] = binario.charCodeAt(i)

    const amostras = new Int16Array(bytes.buffer)
    if (amostras.length === 0) return

    const buffer = contexto.createBuffer(1, amostras.length, this.#taxa)
    const canal = buffer.getChannelData(0)
    for (let i = 0; i < amostras.length; i += 1) {
      // 32768 na divisão, e não 32767: é o valor do fundo de escala negativo,
      // e usá-lo nos dois lados mantém o zero no zero.
      canal[i] = (amostras[i] ?? 0) / 32_768
    }

    const fonte = contexto.createBufferSource()
    fonte.buffer = buffer
    fonte.connect(contexto.destination)

    const agora = contexto.currentTime
    // O `max` é o que conserta uma fila que atrasou: se a rede engasgou e o
    // cursor ficou para trás do relógio, os pedaços seguintes seriam agendados
    // no passado e sumiriam. Aqui ele reencosta no presente.
    const inicio = Math.max(agora + FOLGA_S, this.#proximo)
    fonte.start(inicio)
    this.#proximo = inicio + buffer.duration

    this.#tocando += 1
    fonte.onended = () => {
      this.#tocando = Math.max(0, this.#tocando - 1)
    }
  }

  /**
   * Quanto tempo ainda falta para o que já está agendado terminar.
   *
   * É o que o painel usa para não reabrir o microfone antes de a resposta
   * acabar — sem isso o celular escuta a si mesmo e a própria fala do agente
   * vira a próxima pergunta.
   */
  restanteS(): number {
    const contexto = this.#contexto
    if (contexto === undefined) return 0
    return Math.max(0, this.#proximo - contexto.currentTime)
  }

  get tocando(): boolean {
    return this.#tocando > 0
  }

  /** O botão vermelho: descarta o que ainda não saiu. */
  calar(): void {
    const contexto = this.#contexto
    if (contexto === undefined) return

    // Fechar e reabrir, em vez de guardar cada `BufferSource` para parar uma a
    // uma: é uma linha em vez de um registro, e o contexto seguinte nasce
    // dentro do mesmo gesto que pediu silêncio — o iPhone aceita.
    void contexto.close()
    this.#contexto = undefined
    this.#proximo = 0
    this.#tocando = 0
    this.preparar()
  }
}
