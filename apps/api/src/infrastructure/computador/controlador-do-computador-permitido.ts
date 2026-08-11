import { spawn } from 'node:child_process'

import {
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

  constructor(declaracao: string) {
    for (const [nome, executavel] of interpretar(declaracao)) {
      const app = aplicativo(nome)
      this.#aplicativos.push(app)
      this.#executaveis.set(app.chave, executavel)
    }
  }

  permitidos(): readonly Aplicativo[] {
    return this.#aplicativos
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
}

/**
 * `bloco de notas=notepad.exe, calculadora=calc.exe` → pares.
 *
 * Entrada malformada é **ignorada em silêncio**, e isso é deliberado: uma
 * linha torta na configuração não pode derrubar o boot do agente inteiro, e
 * também não pode virar um aplicativo permitido por acidente. Some, e o
 * usuário descobre porque o agente diz que não tem permissão.
 */
function interpretar(declaracao: string): [string, string][] {
  const pares: [string, string][] = []

  for (const item of declaracao.split(',')) {
    const [nome, executavel] = item.split('=').map((parte) => parte.trim())
    if (nome === undefined || executavel === undefined) continue
    if (nome === '' || executavel === '') continue
    // Metacaracteres de shell não têm o que fazer num caminho de executável, e
    // recusá-los aqui fecha a porta mesmo que alguém religue o shell adiante.
    if (/[&|;<>`$\n\r]/.test(executavel)) continue
    pares.push([nome, executavel])
  }

  return pares
}
