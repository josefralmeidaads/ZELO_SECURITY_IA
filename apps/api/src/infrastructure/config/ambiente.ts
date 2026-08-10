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

  // --- LLM (fase 2) ---
  OLLAMA_URL: z.url().default('http://127.0.0.1:11434'),
  OLLAMA_MODELO: z.string().min(1).default('llama3.1:8b'),
  /** D1: a nuvem nasce desligada e só liga quando houver tela de autorização. */
  LLM_NUVEM_HABILITADO: z
    .enum(['true', 'false'])
    .default('false')
    .transform((valor) => valor === 'true'),

  // --- Sessão (invariantes 1 e 2 do agregado) ---
  /** Turnos guardados. "Janela limitada e **explícita**" — por isso é config. */
  SESSAO_JANELA: z.coerce.number().int().min(2).max(200).default(20),
  SESSAO_INATIVIDADE_MIN: z.coerce.number().min(1).max(1440).default(15),

  // --- Resolução de intenção (fase 4) ---
  /**
   * Abaixo disto o agente pede para repetir em vez de agir. Executar comando
   * sobre transcrição ruim é o erro caro: acende a luz errada e o usuário
   * perde a confiança no sistema inteiro.
   */
  INTENCAO_LIMIAR_CONFIANCA: z.coerce.number().min(0).max(1).default(0.5),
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

  // D1: "se alguém ligar a flag da nuvem antes de a UI existir, o sistema
  // recusa em vez de vazar". Até a fase 6 não existe `AutorizadorDeCompartilhamento`
  // nem diálogo que mostre o payload — logo, não há como pedir autorização, e
  // um adapter de nuvem aqui enviaria dado pessoal sem portão nenhum.
  if (env.LLM_NUVEM_HABILITADO) {
    throw new ConfiguracaoInsegura(
      [
        'LLM_NUVEM_HABILITADO=true, mas o portão de autorização ainda não existe.',
        '',
        'A nuvem só liga junto com o AutorizadorDeCompartilhamento e a tela que',
        'mostra o payload antes de enviar (fase 6 do roadmap). Antes disso, ligar',
        'a rota de nuvem mandaria fato pessoal para fora sem o senhor ver.',
        '',
        'Volte LLM_NUVEM_HABILITADO para false.',
      ].join('\n'),
    )
  }

  return { ...env, exposto }
}
