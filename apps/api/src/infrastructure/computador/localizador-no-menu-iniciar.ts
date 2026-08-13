import { spawn } from 'node:child_process'

import type {
  LocalizadorDePrograma,
  ProgramaEncontrado,
} from '../../domain/ports/localizador-de-programa.js'
import {
  contemExpressaoParecida,
  normalizar,
} from '../../domain/value-objects/texto.js'

/**
 * Acha programas instalados pelos atalhos do menu iniciar.
 *
 * O menu iniciar é a fonte certa, e não o `PATH` nem a lista de programas
 * instalados: ele guarda o nome **que o usuário vê e fala** ("Google Chrome"),
 * enquanto as outras guardam o nome do executável (`chrome.exe`). Quem diz
 * "aprenda a abrir o Chrome" está falando do atalho.
 *
 * Os atalhos são lidos **de uma vez e guardados**, sem passar o termo da busca
 * para o PowerShell. É de propósito: o filtro acontece em TypeScript, então
 * não existe caminho em que a fala do usuário entre num script. Mesmo
 * raciocínio de `digitar` mandar o texto por variável de ambiente.
 */
export class LocalizadorNoMenuIniciar implements LocalizadorDePrograma {
  #cache: readonly ProgramaEncontrado[] | undefined
  #lidoEm = 0

  constructor(private readonly validadeMs = 5 * 60 * 1_000) {}

  async procurar(nome: string): Promise<readonly ProgramaEncontrado[]> {
    const alvo = normalizar(nome)
    if (alvo === '') return []

    /*
     * Os embutidos vêm antes da busca, e sozinhos.
     *
     * Não é atalho de conveniência: é o único jeito de acertar. O atalho "File
     * Explorer" do menu iniciar aponta para um lugar do shell, não para um
     * `.exe`, então ele é descartado na leitura — e o que sobrava com o nome
     * mais parecido era o **Internet Explorer**. Foi o que aconteceu de
     * verdade: "aprenda a abrir o explorador de arquivos" guardou
     * `iexplore.exe`, e o pedido seguinte abriu o Edge.
     *
     * Sozinhos porque aqui não há o que desambiguar. Devolver a lista com os
     * concorrentes reabriria a porta pela qual o erro entrou.
     */
    const embutido = EMBUTIDOS.find((programa) =>
      programa.chamados.some((chamado) => chamado === alvo),
    )
    if (embutido !== undefined) {
      return [{ nome: embutido.nome, executavel: embutido.executavel }]
    }

    const instalados = await this.#instalados()
    // O usuário fala português; o Windows instala em inglês. Sem isto,
    // "aprenda a abrir a calculadora" não acha o `Calculator` que está ali.
    const alvos = [alvo, ...(EM_INGLES[alvo] ?? [])]

    const notados = instalados
      .map((programa) => ({
        programa,
        nota: Math.max(
          ...alvos.map((termo) => pontuar(termo, normalizar(programa.nome))),
        ),
      }))
      .filter((candidato) => candidato.nota > 0)
      .sort((a, b) => b.nota - a.nota)

    /*
     * **Só a melhor faixa sai daqui. Ambiguidade é empate, não semelhança.**
     *
     * "Spotify" acha três coisas nesta máquina: `Spotify`, e dois
     * `spotify_cli`. Devolver as três faria o agente perguntar "qual deles?"
     * com um vencedor evidente — o nome falado bate exatamente com um, e
     * apenas começa os outros. Perguntar aí não é prudência, é ruído.
     *
     * Perguntar continua valendo quando há empate de verdade, como "Chrome"
     * entre "Google Chrome" e "Chrome Remote Desktop" — dois nomes igualmente
     * plausíveis, e escolher sozinho deixaria o errado guardado para sempre.
     */
    const melhor = notados[0]?.nota ?? 0
    const ranqueados = notados.filter((candidato) => candidato.nota === melhor)

    /*
     * **Um executável, um candidato.**
     *
     * As três fontes se sobrepõem — o Chrome aparece no menu iniciar e no
     * `App Paths`, apontando para o mesmo arquivo. Sem isto, "aprenda a abrir
     * o Chrome" viraria "achei mais de um, senhor: Google Chrome ou Chrome",
     * uma pergunta sem diferença entre as respostas.
     *
     * O primeiro vence porque a lista já está ordenada por nota, e a nota
     * premia o nome mais parecido com o que foi falado.
     */
    const vistos = new Set<string>()
    const unicos: ProgramaEncontrado[] = []
    for (const { programa } of ranqueados) {
      // Pelo caminho **e** pelo nome. O caminho tira o Chrome que aparece em
      // duas fontes; o nome tira o "achei mais de um: spotify_cli ou
      // spotify_cli", que é uma pergunta sem resposta possível para quem
      // responde falando.
      const chave = programa.executavel.toLowerCase()
      const porNome = normalizar(programa.nome)
      if (vistos.has(chave) || vistos.has(porNome)) continue
      vistos.add(chave)
      vistos.add(porNome)
      unicos.push(programa)
      if (unicos.length === 5) break
    }

    return unicos
  }

  async #instalados(): Promise<readonly ProgramaEncontrado[]> {
    const agora = Date.now()
    if (this.#cache !== undefined && agora - this.#lidoEm < this.validadeMs) {
      return this.#cache
    }

    const lidos = await lerAtalhos()

    /*
     * **Lista vazia não entra no cache.**
     *
     * Uma máquina real sempre tem algo instalado, então vazio aqui significa
     * que a leitura falhou — PowerShell que não subiu, JSON que não veio. Sem
     * esta guarda, uma falha de um segundo virava cinco minutos de "não achei
     * nenhum programa" para tudo o que fosse perguntado, e o sintoma não
     * apontaria para a causa: a segunda tentativa falharia igual, em silêncio,
     * sem sequer tentar de novo.
     */
    if (lidos.length === 0) return lidos

    this.#cache = lidos
    this.#lidoEm = agora
    return lidos
  }
}

/**
 * O que o menu iniciar não sabe dizer, e a lista precisa saber.
 *
 * O Explorador de Arquivos é peça do Windows, e o atalho dele não guarda um
 * executável — guarda um lugar do shell. As três fontes de `lerAtalhos` leem
 * caminho de `.exe`, então ele simplesmente não aparece em nenhuma delas.
 *
 * Curta pelo mesmo motivo da tabela de nomes em inglês: cresce quando um pedido
 * real falhar, e não por antecipação.
 *
 * `explorer.exe` fecha por um caminho próprio no controlador — janela de pasta,
 * nunca o processo, que é a área de trabalho inteira.
 */
const EMBUTIDOS: readonly {
  readonly nome: string
  readonly executavel: string
  /** Como o usuário chama isto, já normalizado. */
  readonly chamados: readonly string[]
}[] = [
  {
    nome: 'Explorador de Arquivos',
    executavel: `${process.env.WINDIR ?? 'C:\\Windows'}\\explorer.exe`,
    chamados: [
      'explorador de arquivos',
      'explorador',
      'gerenciador de arquivos',
      'file explorer',
      'windows explorer',
    ],
  },
]

/**
 * O nome em inglês do que o usuário pede em português.
 *
 * Não é tradução — é a lista curta do que **este Windows** chama de outro
 * jeito. Aplicativo da Store vem em inglês mesmo com o sistema em português:
 * "Calculadora" no menu iniciar é `Calculator.exe` no disco, e o alias de
 * execução usa o nome de disco.
 *
 * Curta de propósito. Cresce quando um pedido real falhar, não por antecipação
 * — uma tabela grande de sinônimos vira fonte de falso positivo.
 */
const EM_INGLES: Readonly<Record<string, readonly string[]>> = {
  calculadora: ['calculator', 'calc'],
  'bloco de notas': ['notepad'],
  'bloco de nota': ['notepad'],
  configuracoes: ['settings'],
  fotos: ['photos'],
  camera: ['camera'],
  // "explorador de arquivos" não entra aqui: o apelido `explorer` casava com o
  // **Internet Explorer**, que é o que ele tinha de mais parecido no disco.
  // Quem responde por ele agora é `EMBUTIDOS`.
  'gravador de som': ['soundrecorder', 'sound recorder'],
  relogio: ['clock', 'alarms'],
  mapas: ['maps'],
  'central de midia': ['media player'],
  'tocador de midia': ['media player'],
}

/**
 * Quanto o nome falado se parece com o do atalho. Zero = não serve.
 *
 * Igual vale mais que "começa com", que vale mais que "contém". A ordem
 * importa porque "Chrome" precisa achar o Google Chrome antes do Chrome
 * Remote Desktop — e um empate deixaria a escolha para a ordem do disco.
 */
function pontuar(falado: string, instalado: string): number {
  if (instalado === falado) return 100
  if (instalado.startsWith(`${falado} `)) return 80
  if (instalado.endsWith(` ${falado}`)) return 70
  if (instalado.includes(` ${falado} `)) return 60
  // Sem fronteira de palavra: "edge" dentro de "Microsoft Edge" já foi pego
  // acima; aqui sobra o caso de digitação junta, que vale menos.
  if (instalado.includes(falado)) return 30

  /*
   * Última faixa: o que o reconhecimento de fala errou por uma letra.
   *
   * Mesmo raciocínio que fez D20 ganhar tolerância depois de três "bloco de
   * nota" perdidos — e aqui pesa mais, porque nome de programa costuma ser
   * palavra estrangeira. "Docker" dito em português volta do Whisper como
   * "doker", "dockar", "docher".
   *
   * Vale só para o nome inteiro e para palavra longa: abaixo de cinco letras,
   * uma diferença já é outro programa.
   */
  if (falado.length >= 5 && contemExpressaoParecida(instalado, falado)) {
    return 20
  }

  return 0
}

/**
 * Lê os programas instaláveis de **três** fontes, porque uma não basta.
 *
 * O menu iniciar sozinho não achou o Spotify desta máquina, e o motivo é
 * estrutural: aplicativo da Microsoft Store não cria atalho `.lnk` com alvo
 * `.exe` — ele cria um **alias de execução** em `WindowsApps`. Calculadora e
 * boa parte do que veio com o Windows estão na mesma situação.
 *
 * | Fonte | Cobre |
 * | --- | --- |
 * | Atalhos do menu iniciar | instalação clássica, com o nome que o usuário lê |
 * | `WindowsApps` | aplicativo da Store — Spotify, Calculadora |
 * | `App Paths` no registro | instalação clássica fora do menu iniciar |
 *
 * As três dão caminhos que o `spawn` abre direto, que é o requisito real:
 * `abrir` não usa shell, então alias e `.exe` servem e atalho `.lnk` não.
 */
function lerAtalhos(): Promise<readonly ProgramaEncontrado[]> {
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$achados = New-Object System.Collections.ArrayList',
    '',
    '$sh = New-Object -ComObject WScript.Shell',
    '$pastas = @(',
    '  "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs",',
    '  "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs"',
    ')',
    'Get-ChildItem -Path $pastas -Filter *.lnk -Recurse |',
    '  ForEach-Object {',
    '    $alvo = $sh.CreateShortcut($_.FullName).TargetPath',
    '    if ($alvo -and $alvo.ToLower().EndsWith(".exe")) {',
    '      [void]$achados.Add([pscustomobject]@{',
    '        nome = $_.BaseName; executavel = $alvo })',
    '    }',
    '  }',
    '',
    // Alias de execução da Store. O arquivo tem zero byte e é um ponto de
    // reanálise; o Windows o resolve para o pacote na hora de executar.
    'Get-ChildItem "$env:LOCALAPPDATA\\Microsoft\\WindowsApps" -Filter *.exe |',
    '  ForEach-Object {',
    '    [void]$achados.Add([pscustomobject]@{',
    '      nome = $_.BaseName; executavel = $_.FullName })',
    '  }',
    '',
    '@("HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths",',
    '  "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths") |',
    '  ForEach-Object { Get-ChildItem $_ } |',
    '  ForEach-Object {',
    '    $alvo = (Get-ItemProperty $_.PSPath)."(default)"',
    '    if ($alvo) {',
    "      $alvo = $alvo.Trim('\"')",
    '      if (Test-Path -LiteralPath $alvo) {',
    '        [void]$achados.Add([pscustomobject]@{',
    '          nome = [System.IO.Path]::GetFileNameWithoutExtension(',
    '            $_.PSChildName); executavel = $alvo })',
    '      }',
    '    }',
    '  }',
    '',
    '$achados | ConvertTo-Json -Compress',
  ].join('\n')

  return new Promise((resolver) => {
    const processo = spawn(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { shell: false, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    )

    let saida = ''
    processo.stdout.on('data', (parte: Buffer) => {
      saida += parte.toString()
    })
    // Falhar aqui devolve lista vazia, e o caso de uso diz "não achei". Não
    // existe desfecho em que isto derrube o agente: aprender um programa é
    // conveniência, não caminho crítico.
    processo.on('error', () => {
      resolver([])
    })
    processo.on('close', () => {
      resolver(interpretar(saida))
    })
  })
}

function interpretar(saida: string): readonly ProgramaEncontrado[] {
  if (saida.trim() === '') return []

  try {
    const cru: unknown = JSON.parse(saida)
    // Um atalho só não vira array no `ConvertTo-Json`. Já custou tempo em
    // outros lugares deste projeto; aqui já nasce coberto.
    const lista = Array.isArray(cru) ? cru : [cru]

    return lista.flatMap((item) => {
      if (typeof item !== 'object' || item === null) return []
      const { nome, executavel } = item as Record<string, unknown>
      if (typeof nome !== 'string' || typeof executavel !== 'string') return []
      if (nome.trim() === '' || executavel.trim() === '') return []
      return [{ nome, executavel }]
    })
  } catch {
    return []
  }
}
