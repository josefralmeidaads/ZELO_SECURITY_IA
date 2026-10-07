import { z } from 'zod'

import { PERFIS_DE_MAQUINA } from '../../domain/value-objects/perfil-de-maquina.js'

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
  /**
   * Os programas que o agente pode abrir por voz (D20).
   *
   * Formato: `bloco de notas=notepad.exe, calculadora=calc.exe`.
   *
   * **Vazio é o padrão, e é o padrão certo.** Sem esta variável o agente não
   * abre programa nenhum e diz isso quando pedirem — "acender a luz errada é
   * irritante; executar o programa errado é execução de código disparada por
   * voz". Ligar é um ato deliberado fora da aplicação, como `VOICE_PROFILE`.
   */
  PROGRAMAS_PERMITIDOS: z.string().default(''),
  /**
   * Se o agente pode desligar o computador por voz.
   *
   * **Falso é o padrão**, e é a trava mais importante das três: é a única ação
   * cujo erro não tem desfazer — um trabalho aberto some junto. O wake word
   * tem falso positivo medido neste projeto e o STT confunde palavras.
   */
  DESLIGAR_PERMITIDO: z
    .enum(['true', 'false'])
    .default('false')
    .transform((valor) => valor === 'true'),
  /**
   * Se desligar exige a confirmação do segundo turno (D28, trava 2).
   *
   * `true` é o padrão e continua sendo o certo para quem não pediu o
   * contrário. Em `false`, o pedido reconhecido desliga na hora — a pedido do
   * Jose, que quer "ei zelo, desligue o computador" imediato.
   *
   * **Nunca dispensa o que veio do classificador de D31.** O usuário pode
   * abrir mão da confirmação sobre o que ele mesmo disse; sobre o que um
   * modelo deduziu, não.
   */
  DESLIGAR_CONFIRMACAO: z
    .enum(['true', 'false'])
    .default('true')
    .transform((valor) => valor === 'true'),
  /**
   * Contagem antes do apagão, em segundos.
   *
   * Sem a confirmação, esta deixa de ser redundância e vira **a única chance
   * de voltar atrás** depois de um wake word disparado por engano. Zero é
   * aceito e desaconselhado: nem a frase "desligando, senhor" caberia.
   */
  DESLIGAR_SEGUNDOS: z.coerce.number().int().min(0).max(600).default(20),
  /**
   * Se requisição vinda da própria máquina dispensa o token.
   *
   * `true` por padrão, e é o certo no uso normal: o pipeline de voz e o
   * `dev.mjs` falam por `127.0.0.1`, e exigir credencial deles não protegeria
   * ninguém — quem já está na máquina lê este arquivo.
   *
   * **Vire para `false` atrás de um proxy.** O `tailscale serve` entrega
   * HTTPS e repassa para o `localhost`, então TODA requisição chega como
   * loopback — inclusive a do celular. Com a confiança ligada, o token deixa
   * de ser cobrado de qualquer um que alcance o proxy, e a única autenticação
   * que resta é a do Tailscale. Ela é boa, mas é uma só, e o boot não deveria
   * decidir isso em silêncio.
   */
  API_CONFIAR_LOOPBACK: z
    .enum(['true', 'false'])
    .default('true')
    .transform((valor) => valor === 'true'),
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),

  /**
   * Nível do log da API.
   *
   * `info` mesmo em desenvolvimento: `debug` registra toda requisição, e o
   * painel faz várias por segundo. Rodando os três serviços no mesmo terminal
   * (`pnpm dev`), isso afoga a saída do pipeline de voz — que é justamente a
   * que se está lendo. Quem quiser o detalhe pede: `LOG_NIVEL=debug pnpm dev`.
   */
  LOG_NIVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),

  // --- LLM (fase 2) ---
  OLLAMA_URL: z.url().default('http://127.0.0.1:11434'),
  OLLAMA_MODELO: z.string().min(1).default('llama3.1:8b'),
  /**
   * D1: a nuvem **nasce desligada**.
   *
   * Ligá-la não aborta mais o boot: desde a fase 6 o portão de autorização
   * existe, e ligar a nuvem com o apresentador padrão apenas faz toda
   * solicitação ser negada — que é exatamente o comportamento desejado.
   */
  LLM_NUVEM_HABILITADO: z
    .enum(['true', 'false'])
    .default('false')
    .transform((valor) => valor === 'true'),
  /**
   * O Ollama existe nesta instalação? `desligada` nos perfis `baixo` e
   * `medio` (`docs/teste-performance.md`): a conversa responde com uma frase
   * pronta e o interpretador de D31 sai — comando por regra segue igual.
   * Quem define é o `infra/dev.mjs`, a partir do perfil escolhido no painel.
   */
  ZELO_CONVERSA: z.enum(['ligada', 'desligada']).default('ligada'),
  /**
   * O perfil com que o `pnpm dev` subiu. Ausente: ninguém escolheu, e tudo
   * sobe como sempre subiu. Só para mostrar no painel — quem age é o dev.mjs.
   */
  ZELO_PERFIL: z.enum(PERFIS_DE_MAQUINA).optional(),
  /**
   * O pipeline de voz escuta? O `infra/dev.mjs` define junto com o perfil, e
   * a API só repassa ao painel — que não abre o microfone do celular à toa.
   */
  VOICE_ESCUTA: z.enum(['ligada', 'desligada']).default('ligada'),
  /**
   * Rosto, roupa e placa. `desligado` no perfil `essencial` (2026-10-07): a
   * ponte não carrega os modelos, a API não pergunta "você conhece?" e o
   * painel mostra a foto só como informação. O `infra/dev.mjs` define.
   */
  CAMERA_RECONHECIMENTO: z.enum(['ligado', 'desligado']).default('ligado'),
  /**
   * `1` quando quem subiu a API foi um `pnpm dev` que vigia o perfil e troca
   * as peças sozinho. Sem ela (um `pnpm dev` antigo, ou a API avulsa), aplicar
   * um perfil reinicia o Zelo inteiro (`infra/reiniciar.mjs`).
   */
  ZELO_DEV_VIGIA: z.string().optional(),
  /**
   * `1` quando o Zelo subiu pelo atalho (`Zelo.bat`) e o `infra/dev.mjs` só
   * pôs no ar a API e o painel, à espera de o dono escolher o perfil na
   * primeira tela. Escolhido, o `dev.mjs` sobe o resto e reinicia a API sem
   * esta marca.
   */
  ZELO_AGUARDANDO_PERFIL: z.string().optional(),

  // --- Memória pessoal e autorização (fase 6) ---
  /**
   * Qual portão de autorização usar — D1.
   *
   * O padrão é o que **nega**. Trocar para `painel` é ato deliberado, igual à
   * troca de voz: o default seguro é o que sobrevive à distração.
   */
  AUTORIZACAO_APRESENTADOR: z
    .enum(['negada-por-omissao', 'painel'])
    .default('negada-por-omissao'),

  /**
   * Onde o SQLite vive (D11). Contém `FatoPessoal` e o histórico de
   * `Interacao` — está no `.gitignore` desde o commit 1.
   */
  BANCO_CAMINHO: z.string().default('./dados/iron.db'),

  // --- Sessão (invariantes 1 e 2 do agregado) ---
  /** Turnos guardados. "Janela limitada e **explícita**" — por isso é config. */
  SESSAO_JANELA: z.coerce.number().int().min(2).max(200).default(20),
  SESSAO_INATIVIDADE_MIN: z.coerce.number().min(1).max(1440).default(15),

  // --- Resolução de intenção (fase 4) ---
  /**
   * Abaixo disto o agente pede para repetir em vez de agir. Executar comando
   * sobre transcrição ruim é o erro caro: acende a luz errada e o usuário
   * perde a confiança no sistema inteiro.
   *
   * **0.2 é calibrado, não escolhido.** A confiança que o `voice/stt` produz é
   * `1.0 + avg_logprob` do Whisper, e a convenção do próprio Whisper trata
   * `avg_logprob < -1.0` como falha — o que nesta escala é 0.0, não 0.5. Fala
   * curta e correta fica tipicamente entre 0.4 e 0.7.
   *
   * Medido com voz real em 2026-08-10:
   *
   * | confiança      | o que era                                   |
   * | -------------- | ------------------------------------------- |
   * | 0.02, 0.18     | lixo ("E já...", resposta inventada pelo LLM) |
   * | 0.23 a 0.72    | fala real, incluindo "Acenda a luz." em 0.50 |
   *
   * O primeiro valor tentado foi 0.5, por intuição, e recusava transcrições
   * perfeitas. Amostra pequena — vale revisar quando houver mais dado.
   */
  INTENCAO_LIMIAR_CONFIANCA: z.coerce.number().min(0).max(1).default(0.2),

  // --- Voz (a API não sintetiza; ela declara e exibe) ---
  /**
   * D8: o painel **exibe** a voz ativa, o nome da variável e o valor lido — e
   * não oferece troca. A API lê isto para poder mostrar de onde veio a
   * decisão; quem carrega o modelo é o pipeline Python.
   *
   * voice/CLAUDE.md, inegociável 2: `publica` é o padrão. Nunca o contrário.
   */
  VOICE_PROFILE: z.enum(['publica', 'privada']).default('publica'),

  // --- Casa (fase 7) ---
  /**
   * A ponte Tuya (D21). Local por definição: ela controla a casa e não tem
   * autenticação nenhuma — expor seria pior que expor a própria API.
   */
  PONTE_CASA_URL: z.url().default('http://127.0.0.1:8787'),

  /**
   * A ponte da câmera da Entrada (`integrations/camera`), por WebSocket.
   * Local pelo mesmo motivo da ponte da casa: não tem autenticação, e quem
   * cobra token de quem assiste é esta API.
   */
  PONTE_CAMERA_URL: z.url().default('ws://127.0.0.1:8790/fluxo'),

  /**
   * Onde o Tailscale Funnel publica `/publico` na internet — a foto do push
   * abrindo fora de casa, sem Tailscale no celular. Ex.:
   * `https://<máquina>.<tailnet>.ts.net:10000`. Sem ela, o push só abre no
   * tailnet. Só o prefixo `/publico` é publicado, e cada link é assinado para
   * uma passagem (`infrastructure/camera/link-publico.ts`).
   */
  PUBLICO_URL: z.url().optional(),

  /**
   * Os Echos que tocam a campainha da porta, pelos nomes do app Alexa,
   * separados por vírgula. Vazio: todos os que têm alto-falante.
   */
  ALEXA_DISPOSITIVOS: z
    .string()
    .default('')
    .transform((texto) =>
      texto
        .split(',')
        .map((nome) => nome.trim())
        .filter((nome) => nome !== ''),
    ),
  /** Som da biblioteca da Amazon tocado antes da frase. */
  ALEXA_SOM: z.string().min(1).default('amzn_sfx_doorbell_chime_02'),
  /** O som da zona de invasão na Alexa — o alarme da biblioteca da Amazon. */
  ALEXA_SIRENE: z.string().min(1).default('amzn_sfx_scifi_alarm_04'),
  /** O proxy de login da Amazon, em 127.0.0.1 — usado uma vez. */
  ALEXA_PORTA_LOGIN: z.coerce.number().int().min(1).max(65_535).default(3456),
  /**
   * A consulta da placa de quem passa na câmera (2026-10-02): `web` lê o Ke
   * Placa e, se falhar, o Tabela FIPE Brasil — só a placa sai da máquina.
   * `desligada`: o Zelo fala a placa e a cor, sem modelo nem ano.
   */
  PLACA_CONSULTA: z.enum(['web', 'desligada']).default('web'),

  // --- Alarme (2026-10-07) ---
  /**
   * A central de alarme Intelbras do lugar, pelo Cloud da fabricante: o MAC
   * dela e a senha de usuário, os mesmos do app. Sem os dois, não há cartão
   * de alarme no painel. Conferidos em `centralDoAmbiente`, que avisa e
   * segue sem alarme em vez de abortar o boot — as câmeras não caem por um
   * MAC digitado errado.
   *
   * **O que sai da máquina**: o MAC e a senha da central, para
   * `amt.intelbras.com.br` — o que o app do dono já manda. Não é fato
   * pessoal nem passa por LLM; a central só atende por esse caminho.
   */
  ALARME_MAC: z.string().optional(),
  ALARME_SENHA: z.string().optional(),

  // --- Painel (fase 5) ---
  /**
   * Origens do painel no Vite, separadas por vírgula.
   *
   * São duas porque `localhost` e `127.0.0.1` são **origens diferentes** para
   * o navegador, ainda que resolvam para a mesma máquina. Liberar só uma faz o
   * painel funcionar ou falhar conforme o que a pessoa digitou na barra de
   * endereço — e o sintoma é um `Failed to fetch` que não aponta para o CORS.
   *
   * Continua tudo local: a API não sai de 127.0.0.1 (D5), então nada aqui
   * expõe a rede.
   */
  PAINEL_ORIGEM: z
    .string()
    .default('http://127.0.0.1:5173,http://localhost:5173'),
})

export type Ambiente = z.infer<typeof EsquemaAmbiente> & {
  readonly exposto: boolean
  /** `PAINEL_ORIGEM` já separado — o servidor compara, não faz parsing. */
  readonly origensDoPainel: ReadonlySet<string>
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

  const origensDoPainel = new Set(
    env.PAINEL_ORIGEM.split(',')
      .map((origem) => origem.trim())
      .filter((origem) => origem !== ''),
  )

  return { ...env, exposto, origensDoPainel }
}
