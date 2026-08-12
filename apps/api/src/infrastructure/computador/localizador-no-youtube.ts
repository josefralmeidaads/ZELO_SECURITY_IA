import {
  ehIdDeVideo,
  enderecoDe,
  YOUTUBE,
  type LocalizadorDeVideo,
} from '../../domain/ports/navegador.js'

/**
 * Descobre o primeiro vídeo de uma busca lendo a própria página do YouTube.
 *
 * **Sem chave de API de propósito.** A API de dados do Google seria mais
 * estável, e custa uma credencial a mais para guardar, renovar e vazar — por
 * uma funcionalidade que degrada bem sozinha. Se este caminho parar de
 * funcionar, o agente volta a abrir a busca e **diz** que não escolheu; o
 * usuário clica. Nada quebra, e ninguém fica esperando por uma mentira.
 *
 * O que isso custa em troca: a extração depende do HTML do YouTube, que muda
 * quando quiserem. É por isso que o recuo não é detalhe — é a metade que
 * torna a escolha defensável.
 */
export class LocalizadorNoYoutube implements LocalizadorDeVideo {
  constructor(private readonly tempoLimiteMs = 2_500) {}

  async primeiro(termo: string): Promise<string | undefined> {
    if (termo.trim() === '') return undefined

    try {
      // Teto de tempo curto: isto está no caminho de uma resposta falada, e o
      // orçamento de D6 é de 2,9s de ponta a ponta. Melhor abrir a busca em
      // dois segundos que o vídeo certo em oito.
      const resposta = await fetch(enderecoDe(YOUTUBE, termo), {
        signal: AbortSignal.timeout(this.tempoLimiteMs),
        headers: {
          // Sem User-Agent de navegador, vem uma página reduzida sem os dados.
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
            '(KHTML, like Gecko) Chrome/126.0 Safari/537.36',
          'Accept-Language': 'pt-BR,pt;q=0.9',
          // Pula a página de consentimento, que substitui os resultados.
          Cookie: 'CONSENT=YES+cb; SOCS=CAI',
        },
      })
      if (!resposta.ok) return undefined
      return primeiroVideoId(await resposta.text())
    } catch {
      // Rede fora, tempo esgotado, HTML mudado — todos o mesmo desfecho para
      // quem chama: não sei qual é, abra a busca.
      return undefined
    }
  }
}

/**
 * O primeiro `videoId` do JSON embutido na página.
 *
 * Função pura e exportada para o teste não depender de rede: o que quebra
 * aqui é o formato do HTML, e é isso que precisa estar coberto.
 *
 * **Pula anúncio e o primeiro bloco de "shorts"**, que aparecem antes dos
 * resultados de verdade — daí procurar o id dentro de um `videoRenderer`, e
 * não o primeiro `videoId` que aparecer no arquivo.
 */
export function primeiroVideoId(html: string): string | undefined {
  const comRenderer = /"videoRenderer":\{"videoId":"([A-Za-z0-9_-]{11})"/.exec(
    html,
  )
  const id =
    comRenderer?.[1] ?? /"videoId":"([A-Za-z0-9_-]{11})"/.exec(html)?.[1]

  // Valida mesmo tendo vindo de um grupo que já exige o formato: o dia em que
  // alguém afrouxar a expressão, esta linha continua sendo verdade.
  return id !== undefined && ehIdDeVideo(id) ? id : undefined
}
