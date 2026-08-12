import { spawn } from 'node:child_process'

import {
  enderecoDe,
  enderecoDoVideo,
  NavegadorNaoAbriu,
  SERVICOS_CONHECIDOS,
  type Navegador,
  type ServicoWeb,
} from '../../domain/ports/navegador.js'

/**
 * Abre a busca no navegador padrão do Windows.
 *
 * `rundll32 url.dll,FileProtocolHandler` e não `start`: `start` é builtin do
 * `cmd`, e usá-lo exigiria abrir um shell — o mesmo shell que
 * `ControladorDoComputadorPermitido` desliga de propósito. Sem shell não há
 * categoria de injeção por metacaractere, e o endereço chega como um
 * argumento só.
 *
 * `explorer.exe` também abriria, mas sai com código diferente de zero mesmo
 * quando dá certo — e este projeto trata saída não-zero como falha falada.
 */
export class NavegadorDoSistema implements Navegador {
  constructor(
    private readonly conhecidos: readonly ServicoWeb[] = SERVICOS_CONHECIDOS,
  ) {}

  servicos(): readonly ServicoWeb[] {
    return this.conhecidos
  }

  async buscar(servico: ServicoWeb, termo: string): Promise<void> {
    // Codificado no domínio (D31): nada que o usuário diga vira outra parte
    // da URL. Aqui já chega pronto.
    await this.#abrir(servico, enderecoDe(servico, termo))
  }

  async assistir(servico: ServicoWeb, id: string): Promise<void> {
    const endereco = enderecoDoVideo(servico, id)
    if (endereco === undefined) {
      // Id fora do formato, ou serviço que não toca item direto. Recusar aqui
      // além do domínio é o mesmo raciocínio de `podeDesligar`: uma barreira
      // que só existe num lugar é uma barreira que some no refactor seguinte.
      throw new NavegadorNaoAbriu(servico.nome)
    }
    await this.#abrir(servico, endereco)
  }

  async #abrir(servico: ServicoWeb, endereco: string): Promise<void> {
    await new Promise<void>((resolver, rejeitar) => {
      const processo = spawn(
        'rundll32.exe',
        ['url.dll,FileProtocolHandler', endereco],
        { shell: false, stdio: 'ignore', windowsHide: true, detached: true },
      )

      processo.on('error', (erro) => {
        rejeitar(new NavegadorNaoAbriu(servico.nome, erro))
      })
      processo.on('spawn', () => {
        // O navegador sobrevive à API, como o bloco de notas de D20: fechar o
        // orquestrador não pode fechar a aba que o usuário está usando.
        processo.unref()
        resolver()
      })
    })
  }
}
