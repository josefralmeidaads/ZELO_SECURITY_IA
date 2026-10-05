import type { PassagemDaCamera, PessoaDaPassagem } from '@zelo/contracts'

/**
 * Quem já não precisa de resposta — a mesma regra da Chamada na API
 * (`pendente`, em `arquivo-de-passagens.ts`): com nome dado pelo dono ("não
 * conheço" também é resposta) ou reconhecido pelo rosto. Pela roupa ainda
 * espera: é só sugestão.
 */
export function pessoaRespondida(pessoa: PessoaDaPassagem): boolean {
  return pessoa.nome !== undefined || pessoa.reconhecida?.por === 'rosto'
}

/** A passagem inteira: com várias pessoas, só quando todas responderam. */
export function passagemRespondida(passagem: PassagemDaCamera): boolean {
  if (passagem.veiculo !== undefined) {
    return passagem.nome !== undefined || passagem.veiculo.conhecido != null
  }
  const pessoas = passagem.pessoas ?? []
  if (pessoas.length >= 2) return pessoas.every(pessoaRespondida)
  return passagem.nome !== undefined || passagem.reconhecida?.por === 'rosto'
}
