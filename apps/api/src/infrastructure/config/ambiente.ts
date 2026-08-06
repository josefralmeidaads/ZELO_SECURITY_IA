import { z } from 'zod'

/**
 * Configuração de ambiente, validada no boot.
 *
 * Decisão D5 (docs/decisoes.md): a API faz bind em 127.0.0.1 por padrão.
 * O painel é operado só no PC — não há acesso pelo celular, e portanto não há
 * motivo para a API responder na rede.
 *
 * Expor é opt-in explícito. E expor SEM token aborta o processo: a combinação
 * "aberto na rede e sem autenticação" não pode existir nem por engano, porque
 * o que trafega aqui é a memória pessoal do usuário e o controle da casa.
 */
const EsquemaAmbiente = z.object({
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3333),
  API_TOKEN: z.string().min(32).optional(),
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
})

export type Ambiente = z.infer<typeof EsquemaAmbiente> & {
  readonly exposto: boolean
}

const ENDERECOS_LOCAIS = new Set(['127.0.0.1', 'localhost', '::1'])

export class ConfiguracaoInsegura extends Error {
  readonly codigo = 'configuracao_insegura'
}

export function carregarAmbiente(
  bruto: NodeJS.ProcessEnv = process.env,
): Ambiente {
  const env = EsquemaAmbiente.parse(bruto)
  const exposto = !ENDERECOS_LOCAIS.has(env.API_HOST)

  if (exposto && env.API_TOKEN === undefined) {
    throw new ConfiguracaoInsegura(
      [
        `API_HOST="${env.API_HOST}" expõe a API fora da máquina, mas API_TOKEN não foi definido.`,
        '',
        'Esta API serve a memória pessoal do usuário e o controle dos dispositivos da casa.',
        'Aberta na rede e sem autenticação, qualquer coisa na LAN alcança as duas.',
        '',
        'Defina API_TOKEN (mínimo 32 caracteres) ou volte API_HOST para 127.0.0.1.',
      ].join('\n'),
    )
  }

  return { ...env, exposto }
}
