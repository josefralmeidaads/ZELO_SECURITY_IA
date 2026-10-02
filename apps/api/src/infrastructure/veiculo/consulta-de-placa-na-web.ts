import { execFile } from 'node:child_process'

import type { ConsultaDePlaca } from '../../domain/ports/veiculos.js'
import type { DadosDaPlaca } from '../../domain/services/veiculo.js'

/**
 * As fontes, na ordem: o Ke Placa e o Tabela FIPE Brasil, que leem a mesma
 * base e publicam a mesma tabela "Marca: / Modelo: / Ano: …".
 *
 * Escolhidas em 2026-10-02 porque respondem a uma requisição simples. O
 * PlacaFipe (placafipe.com), que o Jose usa no celular, fica atrás do
 * desafio do Cloudflare e não responde a programa nenhum.
 *
 * **O que nenhuma das duas diz:** roubo, furto, licenciamento ou IPVA pago. O
 * "situação legal" dos apps vem de API paga (com token), e fica para quando o
 * Jose quiser assinar uma — esta porta recebe outro adapter sem mudar o resto.
 */
const FONTES = [
  {
    nome: 'keplaca.com',
    url: (placa: string) => `https://www.keplaca.com/placa/${placa}`,
  },
  {
    nome: 'tabelafipebrasil.com',
    url: (placa: string) => `https://www.tabelafipebrasil.com/placa/${placa}`,
  },
] as const

const PRAZO_MS = 8_000

/** Um navegador comum: sem isto, as duas devolvem a página de bloqueio. */
const NAVEGADOR =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'

/** Os rótulos da tabela → os campos. Sem acento: as duas grafam diferente. */
const CAMPOS: Record<string, keyof Omit<DadosDaPlaca, 'fipe' | 'fonte'>> = {
  marca: 'marca',
  modelo: 'modelo',
  ano: 'ano',
  'ano modelo': 'anoModelo',
  cor: 'cor',
  cilindrada: 'cilindrada',
  potencia: 'potencia',
  combustivel: 'combustivel',
  uf: 'uf',
  municipio: 'municipio',
}

/** Uma página baixada: o status HTTP e o HTML. */
export type Baixar = (url: string) => Promise<{ status: number; html: string }>

/**
 * Pelo `curl` do Windows, e não pelo `fetch` do Node: medido em 2026-10-02, o
 * Cloudflare das duas fontes devolve 403 ao Node (a "impressão digital" do TLS
 * dele) e 200 ao curl, com a mesma URL e o mesmo user-agent.
 */
export const baixarComCurl: Baixar = (url) =>
  new Promise((pronto, falhou) => {
    execFile(
      'curl',
      [
        '-s',
        '-L',
        '-m',
        String(PRAZO_MS / 1000),
        '-A',
        NAVEGADOR,
        '-H',
        'Accept: text/html',
        '-w',
        '\n%{http_code}',
        url,
      ],
      { maxBuffer: 4_000_000, windowsHide: true },
      (erro, saida) => {
        if (erro !== null) {
          falhou(new Error(`curl falhou: ${erro.message}`))
          return
        }
        const corte = saida.lastIndexOf('\n')
        pronto({
          status: Number(saida.slice(corte + 1)),
          html: saida.slice(0, corte),
        })
      },
    )
  })

/** A consulta gratuita pela página pública da placa. */
export class ConsultaDePlacaNaWeb implements ConsultaDePlaca {
  readonly nome = 'web'

  constructor(private readonly baixar: Baixar = baixarComCurl) {}

  async consultar(placa: string): Promise<DadosDaPlaca | undefined> {
    let ultimoErro: unknown
    for (const fonte of FONTES) {
      try {
        const resposta = await this.baixar(fonte.url(placa))
        if (resposta.status !== 200) {
          ultimoErro = new Error(
            `${fonte.nome} respondeu ${String(resposta.status)}`,
          )
          continue
        }
        const dados = lerPagina(resposta.html, fonte.nome)
        if (dados !== undefined) return dados
      } catch (erro) {
        ultimoErro = erro
      }
    }
    if (ultimoErro !== undefined) {
      throw ultimoErro instanceof Error
        ? ultimoErro
        : new Error('a consulta da placa falhou')
    }
    return undefined
  }
}

/**
 * A tabela da página → os dados. Sem "Marca" e sem "Modelo", a página é a de
 * "placa não encontrada": nada.
 */
export function lerPagina(
  html: string,
  fonte: string,
): DadosDaPlaca | undefined {
  const dados: Record<string, string> = {}
  for (const [, rotulo = '', valor = ''] of html.matchAll(
    /<b>([^<:]+):<\/b>\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/g,
  )) {
    const campo = CAMPOS[semAcento(rotulo).trim()]
    const texto = textoPuro(valor)
    if (campo !== undefined && texto !== '' && dados[campo] === undefined) {
      dados[campo] = texto
    }
  }
  if (dados['marca'] === undefined && dados['modelo'] === undefined) {
    return undefined
  }
  const fipe = [
    ...textoPuro(html).matchAll(
      /FIPE:\s*(\d{6}-\d)\s*Modelo:\s*(.+?)\s*Valor:\s*(R\$\s?[\d.,]+)/g,
    ),
  ].map(([, codigo = '', modelo = '', valor = '']) => ({
    codigo,
    modelo,
    valor: valor.replace(/R\$\s?/, 'R$ '),
  }))
  return {
    ...dados,
    ...(fipe.length === 0 ? {} : { fipe }),
    fonte,
  }
}

function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

function textoPuro(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}
