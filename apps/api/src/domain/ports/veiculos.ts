import type { DadosDaPlaca, TipoDeVeiculo } from '../services/veiculo.js'

/**
 * A consulta da placa: marca, modelo, ano, cor e cidade a partir dela.
 *
 * **Só a placa sai da máquina** — nenhuma foto, nenhum nome, nada do dono.
 * Placa não é `FatoPessoal` (é o que qualquer um lê na rua), e consultar foi
 * pedido do Jose (2026-10-02); mesmo assim fica atrás desta porta, desligável
 * por `PLACA_CONSULTA=desligada`.
 *
 * Devolve `undefined` quando a fonte não conhece a placa. Erro de rede é
 * exceção: quem chama decide se fala sem os dados.
 */
export interface ConsultaDePlaca {
  readonly nome: string
  consultar(placa: string): Promise<DadosDaPlaca | undefined>
}

/** Um veículo que já passou — conhecido **só pela placa**. */
export interface VeiculoConhecido {
  readonly placa: string
  /** O nome que o dono deu. Ausente: passou, mas ninguém disse quem é. */
  readonly nome?: string
  readonly tipo: TipoDeVeiculo
  /** A cor do documento, se consultada; senão, a última vista na imagem. */
  readonly cor?: string
  readonly dados?: DadosDaPlaca
  /** Quando a consulta foi feita (ms). Velha demais, consulta de novo. */
  readonly consultadoEm?: number
  /** Quantas passagens com esta placa lida com certeza. */
  readonly avistamentos: number
  /** Quantas vezes o dono confirmou o nome numa foto — a confiabilidade. */
  readonly confirmacoes: number
  readonly primeiraVez: number
  readonly ultimaVez: number
  readonly ultimaCamera?: string
  /** As últimas passagens desta placa, as fotos dela. */
  readonly passagens: readonly string[]
}

/**
 * Os veículos que já passaram. A chave é a placa e nada mais: nome nunca
 * pula de um carro para outro parecido (pedido do Jose).
 */
export interface RepositorioDeVeiculos {
  ler(placa: string): VeiculoConhecido | undefined
  listar(): VeiculoConhecido[]
  /** Mais uma passagem com esta placa — cria o registro na primeira. */
  avistar(
    placa: string,
    visto: {
      readonly tipo: TipoDeVeiculo
      readonly cor?: string
      readonly camera: string
      readonly passagemId: string
    },
    em: number,
  ): VeiculoConhecido
  /** A última vez em cena: a saída, que é o que diz "acabou de passar". */
  viuPorUltimo(placa: string, em: number): void
  guardarDados(placa: string, dados: DadosDaPlaca, em: number): void
  /** O dono disse quem é (e confirmou mais uma vez), ou `null`: sem nome. */
  nomear(placa: string, nome: string | null): VeiculoConhecido | undefined
  esquecer(placa: string): void
}

/** O que a passagem de um veículo guarda, para o aviso e para nomear depois. */
export interface VeiculoDaPassagem {
  readonly tipo: TipoDeVeiculo
  readonly camera?: string
  readonly placa?: string
  readonly placaCerta: boolean
  readonly cor?: string
  readonly dados?: DadosDaPlaca
}

export interface RegistroDePassagensDeVeiculo {
  abrirVeiculo(dados: {
    readonly tipo: TipoDeVeiculo
    readonly confianca: number
    readonly camera: string
  }): { readonly id: string }
  fotografarVeiculo(
    id: string,
    dados: {
      readonly original?: Uint8Array
      readonly ampliada?: Uint8Array
      readonly ampliadaEPlaca: boolean
      readonly placa?: string
      readonly placaCerta: boolean
      readonly certezaDaPlaca?: number
      readonly leituras: number
      readonly cor?: string
      readonly tipo: TipoDeVeiculo
    },
  ): void
  /** A consulta, a cor final, o nome conhecido — o que chega depois da foto. */
  anotarVeiculo(
    id: string,
    campos: {
      readonly placa?: string
      readonly placaCerta?: boolean
      readonly cor?: string
      readonly dados?: DadosDaPlaca
      readonly conhecido?: string | null
      readonly ampliada?: Uint8Array
    },
  ): void
  lerVeiculo(id: string): VeiculoDaPassagem | undefined
  marcar(id: string, nome: string | null): void
}
