/**
 * Quanto custa este fato vazar.
 *
 * É esta classificação que decide se um fato pode sair da máquina
 * (apps/api/CLAUDE.md, linguagem ubíqua) — não o tamanho, não a idade, não a
 * frequência de uso.
 *
 * - `baixa`  — preferência trivial: "gosta de café forte"
 * - `media`  — rotina, projetos, contexto do dia a dia
 * - `alta`   — saúde, dinheiro, credenciais, e **qualquer coisa sobre outra
 *              pessoa**: consentimento de terceiro não existe aqui
 */
export type Sensibilidade = 'baixa' | 'media' | 'alta'

export const ORDEM: Record<Sensibilidade, number> = {
  baixa: 0,
  media: 1,
  alta: 2,
}

export function maisSensivel(
  a: Sensibilidade,
  b: Sensibilidade,
): Sensibilidade {
  return ORDEM[a] >= ORDEM[b] ? a : b
}

/**
 * De onde o fato veio.
 *
 * Importa porque um fato **inferido** pode estar errado, e o usuário precisa
 * conseguir distinguir "eu disse isso" de "ele deduziu isso" na hora de
 * esquecer.
 */
export type OrigemDoFato = 'dito' | 'inferido' | 'importado'
