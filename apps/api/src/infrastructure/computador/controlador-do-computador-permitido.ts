import { spawn } from 'node:child_process'
import { win32 as caminho } from 'node:path'

import {
  DesligarNaoPermitido,
  ProgramaDoSistema,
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
/**
 * Quanto se espera um programa fechar antes de dizer que ele não fechou.
 *
 * Cinco segundos. Um e meio era o valor anterior e mentia: o Docker Desktop
 * leva mais que isso para sair, e o agente anunciava caixa de diálogo para um
 * programa que estava só terminando de fechar.
 *
 * O teto existe porque a frase vem depois: passar de cinco segundos calado é
 * pior que uma resposta honesta de "continua aberto".
 */
const ESPERAS_PARA_FECHAR = 20
const INTERVALO_MS = 250

/**
 * Processos que o agente **nunca** encerra, mesmo mandado.
 *
 * Não são programas do usuário: são peças do Windows. Matar o `explorer.exe`
 * derruba a barra de tarefas e a área de trabalho; `csrss` e `lsass` derrubam
 * a sessão inteira. Nenhum deles tem "fechar" como operação sensata.
 *
 * A lista é a última barreira, e vale mesmo que o executável tenha entrado na
 * lista de permissão — por configuração ou por voz. É o mesmo raciocínio de
 * `podeDesligar` ser checado aqui além do domínio: uma barreira que só existe
 * num lugar é uma barreira que some no refactor seguinte.
 */
const PROCESSOS_DO_WINDOWS: ReadonlySet<string> = new Set([
  'explorer.exe',
  'csrss.exe',
  'winlogon.exe',
  'services.exe',
  'lsass.exe',
  'smss.exe',
  'wininit.exe',
  'dwm.exe',
  'svchost.exe',
  'fontdrvhost.exe',
  'sihost.exe',
  'ctfmon.exe',
  'runtimebroker.exe',
  'taskhostw.exe',
  'shellexperiencehost.exe',
  'startmenuexperiencehost.exe',
])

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

  aprender(
    nome: string,
    executavel: string,
    apelidos: readonly string[] = [],
  ): Aplicativo {
    // As mesmas recusas do construtor, e não uma versão relaxada: entrada
    // aprendida por voz merece mais desconfiança que entrada escrita à mão,
    // não menos.
    if (/[&|;<>`$\n\r]/.test(executavel)) {
      throw new ProgramaNaoAbriu(nome)
    }

    // Uma entrada por forma de chamar, todas apontando para o mesmo lugar —
    // exatamente o que o construtor faz com `bloco de notas|bloco|notepad`.
    // O nome é o que o agente fala; a chave é o que ele reconhece.
    const principal = aplicativo(nome)
    for (const apelido of [nome, ...apelidos]) {
      const app = aplicativo(nome, apelido)
      // Sobrescreve pelo caminho novo quando a chave repete: aprender de novo
      // é como o usuário corrige um executável errado, e recusar o obrigaria
      // a mexer no banco à mão.
      if (
        !this.#aplicativos.some((existente) => existente.chave === app.chave)
      ) {
        this.#aplicativos.push(app)
      }
      this.#executaveis.set(app.chave, executavel)
    }

    return principal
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

    /*
     * O Explorador de Arquivos fecha **janela**, não processo.
     *
     * `explorer.exe` é a área de trabalho: a barra de tarefas, os ícones e o
     * menu iniciar são ele. "Feche o Explorador de Arquivos" quer dizer
     * "feche estas janelas de pasta", e nunca "derrube a área de trabalho" —
     * e as duas coisas moram no mesmo processo.
     *
     * Por isso este caminho é o único que não passa pelo `taskkill`. Sem ele,
     * o pedido ou destruía a sessão ou, pior, foi o que aconteceu: com `/T`,
     * levou junto um Edge que tinha sido aberto pela barra de tarefas.
     */
    if (nomeDaImagem.toLowerCase() === 'explorer.exe') {
      if ((await fecharJanelasDoExplorador()) === 0) {
        throw new ProgramaNaoAbriu(app.nome)
      }
      return
    }

    if (PROCESSOS_DO_WINDOWS.has(nomeDaImagem.toLowerCase())) {
      throw new ProgramaDoSistema(app.nome)
    }

    /*
     * Os três desfechos, e cada um tem a sua frase.
     *
     * "Não estava aberto" e "continua aberto" são coisas diferentes, e trocar
     * uma pela outra foi o defeito relatado duas vezes. O veredito vem de
     * olhar a tela depois, nunca do código de saída de quem pediu.
     */
    const desfecho = await operarFechamento(executavel, false)
    if (desfecho === 'ausente') throw new ProgramaNaoAbriu(app.nome)
    if (desfecho === 'aberto') throw new ProgramaEsperandoSalvar(app.nome)
  }

  async fecharDescartando(app: Aplicativo): Promise<void> {
    const executavel = this.#executaveis.get(app.chave)
    if (executavel === undefined) throw new ProgramaNaoAbriu(app.nome)

    const nomeDaImagem = executavel.split(/[\\/]/).pop() ?? executavel

    // A mesma proteção do fechamento educado. Descartar não afrouxa nada: o
    // `/F` num processo do Windows é justamente a versão pior do estrago.
    if (nomeDaImagem.toLowerCase() === 'explorer.exe') {
      await fecharJanelasDoExplorador()
      return
    }
    if (PROCESSOS_DO_WINDOWS.has(nomeDaImagem.toLowerCase())) {
      throw new ProgramaDoSistema(app.nome)
    }

    /*
     * Encerra os processos daquela instalação, e **nada além deles**.
     *
     * A versão anterior usava `taskkill /F /T`, e o `/T` levava a árvore
     * junto. Isso causou estrago de verdade: pedido para fechar o Explorador
     * de Arquivos, derrubou o Edge — que fora aberto pela barra de tarefas e
     * portanto era processo filho do `explorer.exe`. "O Microsoft Edge foi
     * fechado inesperadamente", numa janela que ninguém mandou fechar.
     *
     * Aqui o conjunto é o mesmo do fechamento educado: os processos daquele
     * programa, achados por nome ou pela pasta da instalação. Filho de outro
     * programa não entra por não ser aquele programa — e não por sorte.
     */
    const desfecho = await operarFechamento(executavel, true)
    // "Ausente" também é sucesso: o que se pediu foi que não estivesse mais
    // lá, e ele não está.
    if (desfecho === 'aberto') throw new ProgramaEsperandoSalvar(app.nome)
  }

  async salvar(app: Aplicativo): Promise<void> {
    /*
     * Ctrl+S na janela do programa, e nada além disso.
     *
     * É o atalho universal de salvar, e "universal" aqui é honesto: funciona
     * em editor, planilha e IDE. **Não** funciona quando o arquivo nunca foi
     * salvo — aí o programa abre um diálogo pedindo nome, e este método não
     * tem como respondê-lo. Quem chama precisa conferir se fechou depois, e é
     * o que o caso de uso faz.
     *
     * Manda a combinação **sem escapar**, e é a única diferença para
     * `digitar`: lá o `^` é escapado para virar acento circunflexo digitado;
     * aqui ele precisa continuar sendo o modificador Control. Os dois passam
     * pelo mesmo `#enviarTeclas`, que é onde mora a ativação por pid e a
     * recusa quando não há janela.
     */
    await this.#enviarTeclas(app, '^s')
    // O programa precisa de um instante para gravar antes de receber o pedido
    // de fechar. Sem isto, o fechamento chega no meio da escrita.
    await new Promise((resolver) => setTimeout(resolver, 600))
  }

  async digitar(app: Aplicativo, texto: string): Promise<void> {
    if (texto.trim() === '') return
    // Escapa aqui, e não lá dentro: é o que separa **escrever** de **acionar**.
    // Um `%` cru vira Alt, e Alt seguido de letra abre menu.
    await this.#enviarTeclas(app, escaparParaTeclado(texto))
  }

  async #enviarTeclas(app: Aplicativo, teclas: string): Promise<void> {
    const executavel = this.#executaveis.get(app.chave)
    if (executavel === undefined) throw new ProgramaNaoAbriu(app.nome)
    if (teclas === '') return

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
      { IRON_ALVO: processo, IRON_TEXTO: teclas },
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

/** O que aconteceu com o programa depois do pedido de fechar. */
type DesfechoDoFechamento = 'ausente' | 'fechou' | 'aberto'

/**
 * Pastas onde mora meio mundo, e que por isso não identificam programa nenhum.
 *
 * Lidas do ambiente porque `C:\Program Files` é o padrão e não a garantia —
 * quem instala o Windows em outro disco tem outro caminho, e uma lista fixa
 * aqui deixaria de proteger exatamente essa máquina.
 */
function pastasCompartilhadas(): readonly (string | undefined)[] {
  const windows = process.env.WINDIR ?? process.env.windir
  const local = process.env.LOCALAPPDATA
  return [
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    windows,
    windows && `${windows}\\System32`,
    local,
    process.env.APPDATA,
    local && `${local}\\Programs`,
    local && `${local}\\Microsoft\\WindowsApps`,
  ]
}

/**
 * A pasta que identifica aquele programa — ou vazio, quando nenhuma identifica.
 *
 * Existe porque a versão anterior desta regra vivia dentro do PowerShell, sem
 * teste, e **fechou a máquina do usuário**. O pedido foi "feche o bloco de
 * notas", e o `.env` traz `bloco de notas=notepad.exe`, sem caminho:
 *
 * - a pasta de `notepad.exe` é vazia;
 * - vazio não casava com nenhuma pasta compartilhada, então a busca por pasta
 *   era considerada segura;
 * - e `"qualquer caminho".StartsWith("")` é **verdadeiro** para todo processo
 *   da máquina.
 *
 * O agente mandou fechar tudo o que tinha janela: o VS Code foi junto, e o
 * `explorer.exe` recebendo `CloseMainWindow` é o que abriu a caixa de
 * "Desligar o Windows". Os blocos de notas com texto não salvo foram os únicos
 * que resistiram — pararam no diálogo de salvar.
 *
 * Três casos devolvem vazio, e cada um por si já teria evitado aquilo:
 *
 * 1. **Sem pasta** (`notepad.exe`) — não há critério nenhum a aplicar.
 * 2. **Raiz de disco** (`C:\`) — casa com tudo que está instalado no disco.
 * 3. **Pasta compartilhada** (`C:\Program Files`) — casa com metade da máquina.
 *
 * O que volta termina em `\`, e isso também conserta um erro menor da versão
 * anterior: sem o separador, a pasta `...\App` casava com `...\App2`.
 */
export function pastaParaBuscar(
  executavel: string,
  compartilhadas: readonly (string | undefined)[] = pastasCompartilhadas(),
): string {
  const pasta = caminho.dirname(executavel)
  // `dirname` devolve `.` para um nome sem caminho. É o caso do `.env`.
  if (pasta === '.' || pasta === '') return ''
  // `C:` (de `C:\programa.exe`) e `C:\` — o disco inteiro não é um programa.
  if (/^[a-z]:[\\/]?$/i.test(pasta)) return ''

  const alvo = chaveDePasta(pasta)
  for (const compartilhada of compartilhadas) {
    if (compartilhada && chaveDePasta(compartilhada) === alvo) return ''
  }

  return `${pasta.replace(/\//g, '\\').replace(/\\+$/, '')}\\`
}

/** Compara pasta com pasta: barra de um jeito só, sem barra no fim, sem caixa. */
function chaveDePasta(pasta: string): string {
  return pasta.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

/**
 * Fecha pela **janela**, e acha o processo por duas vias.
 *
 * Substituiu o `taskkill /IM`, que errava por uma premissa falsa: a de que o
 * executável do atalho é o processo que roda. No Insomnia não é —
 *
 * ```
 * atalho:   ...\Local\insomnia\Insomnia.exe          (stub lançador)
 * processo: ...\Local\insomnia\app-13.1.0\insomnia-13.1.0.exe
 * ```
 *
 * — e nenhum processo se chama `Insomnia.exe`. Vale para todo aplicativo
 * empacotado com Squirrel: Discord, Slack, Teams. O agente dizia "não estava
 * aberto" com a janela na tela.
 *
 * Por isso duas vias, **somadas e nunca alternativas**:
 *
 * 1. **Pelo nome da imagem.** Certo na maioria, inclusive nos aplicativos da
 *    Store — o alias `Spotify.exe` não roda, mas o processo se chama `Spotify`.
 * 2. **Pela pasta da instalação.** Pega o que o stub lançou.
 *
 * Somadas porque tentar a segunda só quando a primeira falha **não funciona**,
 * e isso custou uma rodada: o stub `Insomnia.exe` continua vivo depois de
 * lançar o aplicativo, então a busca por nome achava ele — sem janela —,
 * parava ali, e o agente relatava "fechou" com a janela na tela.
 *
 * Quando a pasta não serve de critério, vale só o nome — ver `pastaParaBuscar`.
 *
 * `CloseMainWindow` e não `taskkill`: é o equivalente exato a clicar no X, e é
 * o que deixa o programa perguntar sobre o que não foi salvo em vez de perder.
 */
function operarFechamento(
  executavel: string,
  forcar: boolean,
): Promise<DesfechoDoFechamento> {
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$exe = $env:IRON_ALVO',
    '$nome = [System.IO.Path]::GetFileNameWithoutExtension($exe)',
    // Quem decide se a pasta serve de critério é o TypeScript, em
    // `pastaParaBuscar` — vazio aqui quer dizer "só pelo nome". A decisão
    // saiu do script porque aqui ela não tinha teste, e foi exatamente ela
    // que falhou.
    '$base = $env:IRON_BASE',
    '$usarPasta = -not [string]::IsNullOrEmpty($base)',
    '$protegidos = @($env:IRON_PROTEGIDOS -split ";")',
    '$cmp = [System.StringComparison]::OrdinalIgnoreCase',
    '',
    'function Alvos {',
    '  $achados = @(Get-Process -Name $nome)',
    '  if ($usarPasta) {',
    '    $achados += @(Get-Process | Where-Object {',
    '      $_.Path -and $_.Path.StartsWith($base, $cmp) })',
    '  }',
    // A última barreira, e ela vale para o conjunto inteiro, não só para o
    // alvo pedido. Uma busca ampla demais varria peças do Windows junto, e
    // `CloseMainWindow` no `explorer.exe` é o que abriu a caixa de
    // "Desligar o Windows" na tela do usuário.
    '  $achados = @($achados | Where-Object {',
    '    $protegidos -notcontains $_.ProcessName.ToLower() })',
    // Somadas, e sem repetir: o stub aparece nas duas listas.
    '  return @($achados | Sort-Object -Property Id -Unique)',
    '}',
    '',
    '$alvos = Alvos',
    'if ($alvos.Count -eq 0) { "ausente"; exit }',
    '',
    forcar
      ? '$alvos | ForEach-Object { Stop-Process -Id $_.Id -Force }'
      : // Só quem tem janela recebe o pedido. Auxiliar sem janela não tem o
        // que fechar, e mandar fechá-lo seria matar sem perguntar.
        '$alvos | Where-Object { $_.MainWindowHandle -ne 0 } |' +
        '  ForEach-Object { $_.CloseMainWindow() | Out-Null }',
    '',
    // A espera acontece **aqui dentro**, num processo só. Voltar ao Node a
    // cada 250ms custaria vinte PowerShells por fechamento.
    `$fim = (Get-Date).AddMilliseconds(${String(
      ESPERAS_PARA_FECHAR * INTERVALO_MS,
    )})`,
    'while ((Get-Date) -lt $fim) {',
    `  Start-Sleep -Milliseconds ${String(INTERVALO_MS)}`,
    '  $restam = Alvos',
    forcar
      ? '  if ($restam.Count -eq 0) { "fechou"; exit }'
      : // O veredito é a **janela**, não o processo: Electron deixa auxiliares
        // vivos por segundos depois de a janela sumir, e esperar por eles
        // faria o agente relatar impasse onde não há.
        '  if (@($restam | Where-Object { $_.MainWindowHandle -ne 0 }).Count -eq 0) { "fechou"; exit }',
    '}',
    '"aberto"',
  ].join('\n')

  return new Promise<DesfechoDoFechamento>((resolver) => {
    const processo = spawn(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        shell: false,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        env: {
          ...process.env,
          IRON_ALVO: executavel,
          IRON_BASE: pastaParaBuscar(executavel),
          IRON_PROTEGIDOS: [...PROCESSOS_DO_WINDOWS]
            .map((processo) => processo.replace(/\.exe$/i, ''))
            .join(';'),
        },
      },
    )
    let saida = ''
    processo.stdout.on('data', (parte: Buffer) => {
      saida += parte.toString()
    })
    processo.on('error', () => {
      resolver('aberto')
    })
    processo.on('close', () => {
      const lido = saida.trim().split(/\s+/).pop() ?? ''
      resolver(lido === 'ausente' || lido === 'fechou' ? lido : 'aberto')
    })
  })
}

/**
 * Fecha as janelas de pasta, e deixa a área de trabalho de pé.
 *
 * `Shell.Application.Windows()` enumera as janelas do shell — as de pasta e as
 * do Internet Explorer embutido. Filtrar por `explorer.exe` deixa só as de
 * pasta, e `.Quit()` fecha cada uma como se o usuário clicasse no X.
 *
 * Devolve quantas fechou. Zero significa que não havia janela aberta, e isso é
 * "não estava aberto" — não é falha.
 */
function fecharJanelasDoExplorador(): Promise<number> {
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$shell = New-Object -ComObject Shell.Application',
    '$janelas = @($shell.Windows() | Where-Object {',
    '  $_.FullName -and $_.FullName.ToLower().EndsWith("explorer.exe") })',
    '$janelas | ForEach-Object { $_.Quit() }',
    '$janelas.Count',
  ].join('\n')

  return new Promise<number>((resolver) => {
    const processo = spawn(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { shell: false, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    )
    let saida = ''
    processo.stdout.on('data', (parte: Buffer) => {
      saida += parte.toString()
    })
    processo.on('error', () => {
      resolver(0)
    })
    processo.on('close', () => {
      const lido = Number.parseInt(saida.trim(), 10)
      resolver(Number.isNaN(lido) ? 0 : lido)
    })
  })
}

/*
 * `estaRodando` saiu daqui junto com o `taskkill`.
 *
 * Ela perguntava "existe processo com este nome de imagem?", e era essa
 * pergunta que estava errada: o nome do atalho não é o nome do processo em
 * aplicativo empacotado com Squirrel. Quem responde agora é `operarFechamento`,
 * que procura por nome **e** por pasta e olha a janela, não o processo.
 */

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
