import type { RepositorioDeRostos } from '../../domain/ports/canal-de-aviso.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import {
  nomeRespondido,
  type OrigemDaAmostra,
} from '../../domain/services/reconhecer-rosto.js'

/** Uma amostra que a ponte juntou e o dono ainda não salvou. */
export interface AmostraColetada {
  readonly tipo: 'rosto' | 'roupa'
  readonly vetor: readonly number[]
  /** Só rosto tem. */
  readonly qualidade?: number
  readonly foto?: Uint8Array
}

export interface RetratoDoCadastro {
  /** `coletando`: a câmera está juntando; `pronto`: o dono revisa e salva. */
  readonly estado: 'parado' | 'coletando' | 'pronto'
  readonly nome?: string
  readonly origem?: 'camera' | 'navegador'
  /** Quando a coleta pela câmera termina, em ms desde a época. */
  readonly termina?: number
  readonly amostras: readonly (AmostraColetada & { readonly indice: number })[]
  readonly mensagem?: string
}

/** Quanto a câmera junta, se o dono não disser outra coisa. */
export const SEGUNDOS_DA_COLETA = 20
const AMOSTRAS_NO_MAXIMO = 40

/**
 * O cadastro da tela Biometria: a pessoa para diante de uma câmera da casa,
 * ou da câmera do navegador, e o Zelo junta amostras dela com o nome dado
 * pelo dono.
 *
 * Pedido do Jose em 2026-10-01, depois de nomes errados: a biometria que
 * crescia só de passagens guardava o que viesse — o mesmo rosto várias vezes,
 * perfis de 30 px. Aqui o dono **vê** cada amostra antes de salvar e descarta
 * a ruim; só o que ele salva entra (`RepositorioDeRostos`).
 *
 * Um cadastro por vez: é o dono, num painel, cadastrando alguém que está ali.
 */
export class CadastrarBiometria {
  #retrato: RetratoDoCadastro = { estado: 'parado', amostras: [] }
  #proximo = 0

  constructor(
    private readonly deps: {
      readonly rostos: RepositorioDeRostos
      readonly relogio: Relogio
      readonly aoMudar: (retrato: RetratoDoCadastro) => void
    },
  ) {}

  retrato(): RetratoDoCadastro {
    return this.#retrato
  }

  /** Começa. Devolve o erro para o dono, ou `undefined` se começou. */
  comecar(
    nomeDito: string,
    origem: 'camera' | 'navegador',
    segundos = SEGUNDOS_DA_COLETA,
  ): string | undefined {
    const nome = nomeRespondido(nomeDito)
    if (nome === undefined || nome === null) {
      return 'Diga um nome de verdade: letras, até 40.'
    }
    this.#proximo = 0
    this.#mudar({
      estado: 'coletando',
      nome,
      origem,
      ...(origem === 'camera'
        ? { termina: this.deps.relogio.agora().getTime() + segundos * 1000 }
        : {}),
      amostras: [],
      mensagem:
        origem === 'camera'
          ? `Juntando ${nome} por ${String(segundos)} s: de frente, perto, depois de lado e de costas.`
          : `Tire fotos de ${nome}: de frente, perto, com luz. Uma por vez.`,
    })
    return undefined
  }

  /** Uma amostra da ponte (coleta pela câmera ou foto do navegador). */
  receber(amostra: AmostraColetada): void {
    if (this.#retrato.estado === 'parado') return
    if (this.#retrato.amostras.length >= AMOSTRAS_NO_MAXIMO) return
    this.#mudar({
      ...this.#retrato,
      amostras: [
        ...this.#retrato.amostras,
        { ...amostra, indice: this.#proximo++ },
      ],
    })
  }

  /** A foto do navegador não serviu: o motivo vai para a tela. */
  recusar(motivo: string): void {
    if (this.#retrato.estado === 'parado') return
    this.#mudar({ ...this.#retrato, mensagem: `Foto recusada: ${motivo}.` })
  }

  /** A câmera terminou de juntar: agora o dono revisa. */
  terminouAColeta(): void {
    if (this.#retrato.estado !== 'coletando') return
    if (this.#retrato.origem !== 'camera') return
    const { termina: _termina, ...resto } = this.#retrato
    const rostos = resto.amostras.filter((a) => a.tipo === 'rosto').length
    const roupas = resto.amostras.length - rostos
    this.#mudar({
      ...resto,
      estado: 'pronto',
      mensagem:
        rostos === 0
          ? `Nenhum rosto bom em ${String(SEGUNDOS_DA_COLETA)} s (${String(roupas)} roupas). Chegue mais perto da câmera, de frente, e tente de novo.`
          : `${String(rostos)} rostos e ${String(roupas)} roupas. Descarte o que não for ${resto.nome ?? 'a pessoa'} e salve.`,
    })
  }

  descartar(indice: number): void {
    this.#mudar({
      ...this.#retrato,
      amostras: this.#retrato.amostras.filter((a) => a.indice !== indice),
    })
  }

  /** Grava o que sobrou na biometria da pessoa. Devolve a confirmação. */
  salvar(): string {
    const { nome, origem, amostras } = this.#retrato
    if (nome === undefined || origem === undefined || amostras.length === 0) {
      return 'Não há amostras para salvar.'
    }
    const em = this.deps.relogio.agora().getTime()
    const deOnde: OrigemDaAmostra = origem
    for (const amostra of amostras) {
      this.deps.rostos.lembrar(
        nome,
        amostra.tipo === 'rosto'
          ? {
              rosto: amostra.vetor,
              qualidade: amostra.qualidade,
              miniatura: amostra.foto,
              origem: deOnde,
            }
          : { aparencia: amostra.vetor, corpo: amostra.foto, origem: deOnde },
        em,
      )
    }
    const rostos = amostras.filter((a) => a.tipo === 'rosto').length
    const roupas = amostras.length - rostos
    this.#mudar({ estado: 'parado', amostras: [] })
    return roupas === 0
      ? `Biometria de ${nome} salva: ${String(rostos)} rostos.`
      : `Biometria de ${nome} salva: ${String(rostos)} rostos e ${String(roupas)} roupas de hoje (a roupa vale até o fim do dia).`
  }

  cancelar(): void {
    this.#mudar({ estado: 'parado', amostras: [] })
  }

  #mudar(retrato: RetratoDoCadastro): void {
    this.#retrato = retrato
    this.deps.aoMudar(retrato)
  }
}
