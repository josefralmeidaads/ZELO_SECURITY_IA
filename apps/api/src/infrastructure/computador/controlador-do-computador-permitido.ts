import { spawn } from 'node:child_process'

import {
  DesligarNaoPermitido,
  ProgramaEsperandoSalvar,
  ProgramaNaoAbriu,
  type ControladorDoComputador,
} from '../../domain/ports/controlador-do-computador.js'
import {
  aplicativo,
  type Aplicativo,
} from '../../domain/value-objects/aplicativo.js'

/**
 * Abre programas desta máquina, e só os que a configuração autorizou.
 *
 * D20, restrição 1: "nada fora da lista roda: nem com o nome certo, nem com o
 * LLM insistindo, nem com o usuário mandando." A garantia aqui é estrutural, e
 * não uma checagem que alguém possa esquecer de fazer: este adapter **não tem**
 * um caminho que receba texto e execute. `abrir` só aceita um `Aplicativo`, e a
 * única fonte de `Aplicativo` é a lista que ele mesmo carregou.
 */
export class ControladorDoComputadorPermitido implements ControladorDoComputador {
  readonly #executaveis = new Map<string, string>()
  readonly #aplicativos: Aplicativo[] = []

  readonly #podeDesligar: boolean

  constructor(declaracao: string, podeDesligar = false) {
    this.#podeDesligar = podeDesligar

    for (const [nomes, executavel] of interpretar(declaracao)) {
      // O primeiro nome é o que o agente fala; os outros são apelidos, para o
      // reconhecimento de fala ter mais de uma forma de acertar. Todos apontam
      // para o mesmo executável.
      const falado = nomes[0]
      if (falado === undefined) continue

      for (const apelido of nomes) {
        // `nome` é sempre como o agente **fala**; `chave` é como ele
        // **reconhece**. Um apelido é a mesma coisa dita de outro jeito, então
        // ele carrega o nome principal e casa pela própria grafia — o
        // resolvedor acha por "notepad" e responde "Abrindo bloco de notas".
        const app = aplicativo(falado, apelido)
        this.#aplicativos.push(app)
        this.#executaveis.set(app.chave, executavel)
      }
    }
  }

  get podeDesligar(): boolean {
    return this.#podeDesligar
  }

  permitidos(): readonly Aplicativo[] {
    return this.#aplicativos
  }

  aprender(nome: string, executavel: string): Aplicativo {
    // As mesmas recusas do construtor, e não uma versão relaxada: entrada
    // aprendida por voz merece mais desconfiança que entrada escrita à mão,
    // não menos.
    if (/[&|;<>`$\n\r]/.test(executavel)) {
      throw new ProgramaNaoAbriu(nome)
    }

    const app = aplicativo(nome)
    // Sobrescreve pelo caminho novo quando o nome repete: aprender de novo é
    // como o usuário corrige um executável errado, e recusar o obrigaria a
    // mexer no banco à mão.
    if (!this.#aplicativos.some((existente) => existente.chave === app.chave)) {
      this.#aplicativos.push(app)
    }
    this.#executaveis.set(app.chave, executavel)
    return app
  }

  async desligar(segundos: number): Promise<void> {
    // A checagem vive aqui além do domínio de propósito: é a última porta
    // antes do comando, e uma barreira que só existe num lugar é uma barreira
    // que alguém remove sem perceber ao refatorar o outro.
    if (!this.#podeDesligar) throw new DesligarNaoPermitido()

    // `/t` dá a janela de cancelamento; `/c` põe o motivo no aviso do Windows,
    // para quem estiver na frente da tela saber de onde aquilo veio.
    await executar(
      'shutdown',
      [
        '/s',
        '/t',
        String(Math.max(0, Math.floor(segundos))),
        '/c',
        'Desligamento pedido ao JARVIS',
      ],
      'o computador',
    )
  }

  async cancelarDesligamento(): Promise<void> {
    // `/a` sai com erro quando não há contagem para abortar — e isso não é
    // falha: quem pediu para cancelar quer o mesmo estado final nos dois casos.
    try {
      await executar('shutdown', ['/a'], 'o computador')
    } catch {
      // Nada em contagem. O desfecho é o desejado.
    }
  }

  async abrir(app: Aplicativo): Promise<void> {
    const executavel = this.#executaveis.get(app.chave)
    if (executavel === undefined) {
      // Só acontece se alguém construir um `Aplicativo` à mão e passar aqui.
      // Recusar mesmo assim é o que torna a lista uma barreira e não um filtro
      // de conveniência.
      throw new ProgramaNaoAbriu(app.nome)
    }

    await new Promise<void>((resolver, rejeitar) => {
      const processo = spawn(executavel, [], {
        // **Sem shell.** Com `shell: true`, um executável configurado como
        // `notepad & algo` viraria dois comandos. O `.env` já é confiável — ele
        // guarda o `API_TOKEN` — mas confiável não é o mesmo que sem armadilha,
        // e desligar o shell remove a categoria inteira.
        shell: false,
        // O programa sobrevive à API: fechar o orquestrador não deve fechar o
        // bloco de notas que o usuário está usando.
        detached: true,
        stdio: 'ignore',
      })

      processo.on('error', (erro) => {
        rejeitar(new ProgramaNaoAbriu(app.nome, erro))
      })
      processo.on('spawn', () => {
        processo.unref()
        resolver()
      })
    })
  }

  async fechar(app: Aplicativo): Promise<void> {
    const executavel = this.#executaveis.get(app.chave)
    if (executavel === undefined) throw new ProgramaNaoAbriu(app.nome)

    // Pelo nome da imagem, e não pelo pid: o usuário pode ter aberto três
    // blocos de notas, e fechar um só deixaria a tela igual e a frase mentindo.
    //
    // Sem `/F`: `taskkill` educado deixa o programa perguntar sobre o que não
    // foi salvo. Forçar apagaria o que o usuário acabou de ditar.
    const nomeDaImagem = executavel.split(/[\\/]/).pop() ?? executavel
    await executar('taskkill', ['/IM', nomeDaImagem], app.nome)

    /*
     * **Confere se fechou mesmo.**
     *
     * O `taskkill` educado devolve sucesso ao *pedir* — e o bloco de notas com
     * texto não salvo responde abrindo uma caixa de diálogo e ficando na tela.
     * Sem esta checagem, o agente dizia "fechando, senhor" com a janela
     * intacta na frente do usuário: a mentira que D20 existe para impedir.
     */
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      await new Promise((resolver) => setTimeout(resolver, 250))
      if (!(await estaRodando(nomeDaImagem))) return
    }
    throw new ProgramaEsperandoSalvar(app.nome)
  }

  async fecharDescartando(app: Aplicativo): Promise<void> {
    const executavel = this.#executaveis.get(app.chave)
    if (executavel === undefined) throw new ProgramaNaoAbriu(app.nome)

    const nomeDaImagem = executavel.split(/[\\/]/).pop() ?? executavel

    // Com `/F`: aqui o descarte **é** o pedido. A caixa de diálogo morre junto
    // com o processo, e o que não foi salvo se perde — que é exatamente o que o
    // usuário disse para fazer, depois de o agente ter perguntado.
    await executar('taskkill', ['/F', '/IM', nomeDaImagem], app.nome)

    // Confere assim mesmo. `/F` quase sempre resolve, mas "quase sempre" foi o
    // que fez o agente mentir da primeira vez — e um processo protegido, ou
    // outro dono, ainda devolve sucesso no pedido e continua na tela.
    for (let tentativa = 0; tentativa < 6; tentativa++) {
      await new Promise((resolver) => setTimeout(resolver, 250))
      if (!(await estaRodando(nomeDaImagem))) return
    }
    throw new ProgramaEsperandoSalvar(app.nome)
  }

  async digitar(app: Aplicativo, texto: string): Promise<void> {
    const executavel = this.#executaveis.get(app.chave)
    if (executavel === undefined) throw new ProgramaNaoAbriu(app.nome)
    if (texto.trim() === '') return

    const processo =
      executavel
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.exe$/i, '') ?? ''

    /*
     * O texto viaja por **variável de ambiente**, nunca dentro do script.
     *
     * Concatenar a fala do usuário num comando é injeção esperando acontecer:
     * uma aspa dita em voz alta fecharia a string e o resto viraria
     * PowerShell. Variável de ambiente é dado do começo ao fim — o
     * interpretador nunca a lê como código.
     *
     * E não como argumento posicional, que foi a primeira tentativa e não
     * funcionou: `$args` só é preenchido com `-File`. Com `-Command`, o que
     * vem depois do script é **anexado ao próprio comando**, então os valores
     * nunca chegavam e a ativação falhava sempre.
     */
    const script = [
      '$ErrorActionPreference = "Stop"',
      'Add-Type -AssemblyName Microsoft.VisualBasic',
      'Add-Type -AssemblyName System.Windows.Forms',
      // Pelo **pid**, e não pelo nome.
      //
      // `AppActivate` com string casa o título da janela, não o processo — e o
      // título do bloco de notas é "Sem título - Bloco de Notas", que não se
      // parece com "notepad".
      //
      // `MainWindowHandle -ne 0` descarta instâncias sem janela; digitar numa
      // dessas seria mandar texto para lugar nenhum.
      '$alvo = Get-Process -Name $env:IRON_ALVO -ErrorAction Stop |',
      '  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1',
      'if (-not $alvo) { throw "sem janela" }',
      // Traz para a frente antes de digitar. Se não der, lança — e é isso que
      // impede o texto de cair na janela errada, o risco inteiro desta função.
      '[Microsoft.VisualBasic.Interaction]::AppActivate($alvo.Id)',
      'Start-Sleep -Milliseconds 200',
      '[System.Windows.Forms.SendKeys]::SendWait($env:IRON_TEXTO)',
      // Nova linha e não `; ` para juntar: o `;` depois de um `|` fecha o pipe
      // no meio, e o PowerShell recusa com "elemento pipe vazio". Custou uma
      // ida e volta descobrir, porque a saída de erro estava sendo descartada.
    ].join('\n')

    await executar(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      app.nome,
      { IRON_ALVO: processo, IRON_TEXTO: escaparParaTeclado(texto) },
    )
  }
}

/**
 * Roda e espera terminar. Saída diferente de zero é falha, e falha é dita.
 *
 * A saída de erro é lida e vai junto na causa. Sem isso, "não consegui" era
 * tudo o que se sabia — e a diferença entre "a janela não existe" e "o script
 * está errado" custou uma hora de tentativa e erro.
 */
function executar(
  comando: string,
  argumentos: readonly string[],
  nome: string,
  ambiente: Record<string, string> = {},
): Promise<void> {
  return new Promise<void>((resolver, rejeitar) => {
    const processo = spawn(comando, [...argumentos], {
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      env: { ...process.env, ...ambiente },
    })

    let erroDoProcesso = ''
    processo.stderr.on('data', (parte: Buffer) => {
      // Um teto: PowerShell despeja rastro de pilha, e guardar tudo só para
      // registrar a causa seria memória gasta com texto que ninguém lê.
      if (erroDoProcesso.length < 2_000) erroDoProcesso += parte.toString()
    })

    processo.on('error', (erro) => {
      rejeitar(new ProgramaNaoAbriu(nome, erro))
    })
    processo.on('close', (codigo) => {
      if (codigo === 0) resolver()
      else rejeitar(new ProgramaNaoAbriu(nome, erroDoProcesso.trim() || codigo))
    })
  })
}

/**
 * Ainda existe processo com este nome de imagem?
 *
 * Pela saída e não pelo código de saída: `tasklist` sai com zero mesmo sem
 * achar nada, e confiar no código diria que tudo sempre fechou.
 */
function estaRodando(nomeDaImagem: string): Promise<boolean> {
  return new Promise<boolean>((resolver) => {
    const processo = spawn(
      'tasklist',
      ['/FI', `IMAGENAME eq ${nomeDaImagem}`, '/NH'],
      { shell: false, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    )
    let saida = ''
    processo.stdout.on('data', (parte: Buffer) => {
      saida += parte.toString()
    })
    processo.on('error', () => {
      resolver(false)
    })
    processo.on('close', () => {
      resolver(saida.toLowerCase().includes(nomeDaImagem.toLowerCase()))
    })
  })
}

/**
 * `bloco de notas|bloco=notepad.exe, calculadora=calc.exe` → pares.
 *
 * Entrada malformada é **ignorada em silêncio**, e isso é deliberado: uma
 * linha torta na configuração não pode derrubar o boot do agente inteiro, e
 * também não pode virar um aplicativo permitido por acidente. Some, e o
 * usuário descobre porque o agente diz que não tem permissão.
 */
function interpretar(declaracao: string): [string[], string][] {
  const pares: [string[], string][] = []

  for (const item of declaracao.split(',')) {
    const [nome, executavel] = item.split('=').map((parte) => parte.trim())
    if (nome === undefined || executavel === undefined) continue
    if (nome === '' || executavel === '') continue
    // Metacaracteres de shell não têm o que fazer num caminho de executável, e
    // recusá-los aqui fecha a porta mesmo que alguém religue o shell adiante.
    if (/[&|;<>`$\n\r]/.test(executavel)) continue
    // `bloco de notas|bloco|notepad=notepad.exe` — o primeiro é o nome
    // falado, o resto são apelidos. Existe porque o STT erra de formas que a
    // tolerância a uma letra não alcança: "notepad" não se parece com "bloco
    // de notas" por distância nenhuma, e mesmo assim é a mesma coisa.
    const nomes = nome
      .split('|')
      .map((parte) => parte.trim())
      .filter(Boolean)
    if (nomes.length === 0) continue
    pares.push([nomes, executavel])
  }

  return pares
}

/**
 * Escapa o que o `SendKeys` do Windows trata como comando.
 *
 * `+^%~(){}[]` são modificadores e agrupadores: um `%` cru vira Alt, e um `~`
 * cru vira Enter. Sem escapar, ditar "50% de desconto" apertaria Alt no meio
 * do texto — e Alt seguido de letra abre menu. É a diferença entre escrever e
 * acionar.
 */
export function escaparParaTeclado(texto: string): string {
  return texto.replace(/[+^%~(){}[\]]/g, (caractere) => `{${caractere}}`)
}
