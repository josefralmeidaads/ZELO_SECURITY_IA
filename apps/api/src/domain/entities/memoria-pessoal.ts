import type { FatoPessoal } from './fato-pessoal.js'

/**
 * D10 (docs/decisoes.md): "No máximo **5 fatos por enunciado**, por
 * relevância."
 *
 * O teto não é economia de tokens. A mitigação de `planejamento.md` — "chamada
 * sem fato pessoal passa direto" — só funciona se existirem muitas chamadas
 * assim. Recuperação generosa transforma toda conversa em pedido de
 * autorização, e pedido de autorização constante vira clique automático.
 */
export const TETO_DE_FATOS = 5

/**
 * Agregado raiz da memória do usuário (apps/api/CLAUDE.md §Agregados).
 *
 * Invariantes 1 e 2 (origem/data e sensibilidade obrigatórias) são impostas
 * por `FatoPessoal`. A invariante 3 — "fato removido é removido de verdade,
 * não marcado como inativo" — é imposta aqui e no repositório: `esquecer`
 * tira da lista, e o adapter faz `DELETE`, nunca `UPDATE ... ativo = 0`.
 */
export class MemoriaPessoal {
  private readonly guardados: FatoPessoal[]

  private constructor(fatos: readonly FatoPessoal[]) {
    this.guardados = [...fatos]
  }

  static com(fatos: readonly FatoPessoal[] = []): MemoriaPessoal {
    return new MemoriaPessoal(fatos)
  }

  get fatos(): readonly FatoPessoal[] {
    return [...this.guardados]
  }

  get quantidade(): number {
    return this.guardados.length
  }

  lembrar(fato: FatoPessoal): void {
    // Mesmo texto duas vezes é ruído: infla a busca e faz o mesmo dado
    // aparecer repetido no diálogo de autorização.
    const jaSabe = this.guardados.some(
      (guardado) => guardado.texto.toLowerCase() === fato.texto.toLowerCase(),
    )
    if (jaSabe) return
    this.guardados.push(fato)
  }

  /** Devolve o fato removido — quem chamou precisa saber se havia algo. */
  esquecer(id: string): FatoPessoal | undefined {
    const posicao = this.guardados.findIndex((fato) => fato.id === id)
    if (posicao === -1) return undefined
    return this.guardados.splice(posicao, 1)[0]
  }

  /**
   * Os fatos que este enunciado justifica carregar.
   *
   * Empate desfeito pelo mais recente: preferência antiga que nunca foi
   * revogada perde para a mesma preferência dita ontem.
   */
  relevantesPara(
    enunciado: string,
    teto = TETO_DE_FATOS,
  ): readonly FatoPessoal[] {
    return this.guardados
      .map((fato) => ({ fato, peso: fato.relevanciaPara(enunciado) }))
      .filter((candidato) => candidato.peso > 0)
      .sort(
        (a, b) =>
          b.peso - a.peso ||
          b.fato.registradoEm.getTime() - a.fato.registradoEm.getTime(),
      )
      .slice(0, teto)
      .map((candidato) => candidato.fato)
  }

  /** Busca da tela de memória: casa por substring, não por relevância. */
  procurar(termo: string): readonly FatoPessoal[] {
    const alvo = termo.trim().toLowerCase()
    if (alvo === '') return this.fatos
    return this.guardados.filter((fato) =>
      fato.texto.toLowerCase().includes(alvo),
    )
  }
}
