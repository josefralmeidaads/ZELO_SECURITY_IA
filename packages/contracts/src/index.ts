import { z } from 'zod'

/** Resposta de `GET /saude`. Contrato compartilhado entre api e web. */
export const SaudeSchema = z.object({
  ok: z.literal(true),
  versao: z.string(),
  /** Fase do roadmap em que o sistema está. Aparece no painel de diagnóstico. */
  fase: z.number().int().min(0).max(9),
})

export type Saude = z.infer<typeof SaudeSchema>

/** Corpo de `POST /conversar`. Sem `sessaoId`, o orquestrador abre uma nova. */
export const PedidoDeConversaSchema = z.object({
  // `trim` antes do `min`: só espaço em branco é silêncio que o VAD deixou
  // passar, e isso tem que morrer na borda, não virar prompt.
  texto: z.string().trim().min(1),
  sessaoId: z.string().optional(),
  /**
   * Confiança do STT, quando existe. Alimenta a regra 1 do
   * `ResolvedorDeIntencao`: transcrição fraca vira pedido de repetição em vez
   * de comando executado no escuro. Ausente quando o texto veio do teclado.
   */
  confianca: z.number().min(0).max(1).optional(),
})

export type PedidoDeConversa = z.infer<typeof PedidoDeConversaSchema>

/**
 * Eventos NDJSON de `POST /conversar` — uma linha JSON por evento.
 *
 * NDJSON e não JSON único porque a fase 3 sintetiza voz **enquanto** o LLM
 * ainda escreve: o alvo de D6 é a primeira amostra de áudio em 300ms, e
 * esperar a resposta inteira estoura isso sozinho.
 *
 * `erro` é um evento, e não um status HTTP, porque depois do primeiro pedaço o
 * cabeçalho já foi enviado — falhar no meio do stream não tem outro canal.
 */
export const EventoDeConversaSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('pedaco'), texto: z.string() }),
  z.object({
    tipo: z.literal('fim'),
    sessaoId: z.string(),
    interacaoId: z.string(),
    resposta: z.string(),
    primeiraPalavraMs: z.number(),
    totalMs: z.number(),
    /**
     * Como o enunciado foi entendido — `comando`, `conversa`,
     * `pedir_desambiguacao`... É o que a timeline mostra, e o que permite
     * saber que uma resposta veio da casa e não do LLM.
     */
    intencao: z.string(),
    /** Duração por etapa (D2). Alimenta a tabela de latência de D6. */
    etapasMs: z.record(z.string(), z.number()),
  }),
  z.object({
    tipo: z.literal('erro'),
    codigo: z.string(),
    mensagem: z.string(),
  }),
])

export type EventoDeConversa = z.infer<typeof EventoDeConversaSchema>

// ---------------------------------------------------------------------------
// Painel — fase 5
// ---------------------------------------------------------------------------

/**
 * Uma etapa cronometrada, como a timeline exibe.
 *
 * `alvoMs` viaja junto do gasto de propósito: o painel não deveria manter uma
 * segunda cópia do orçamento de D6, porque duas cópias divergem.
 */
export const EtapaMedidaSchema = z.object({
  nome: z.string(),
  duracaoMs: z.number(),
  alvoMs: z.number().optional(),
})

export type EtapaMedida = z.infer<typeof EtapaMedidaSchema>

export const ComandoExecutadoSchema = z.object({
  acao: z.string(),
  dispositivoId: z.string(),
  dispositivo: z.string(),
})

export type ComandoExecutado = z.infer<typeof ComandoExecutadoSchema>

/**
 * A cadeia que a tela de histórico mostra:
 * `áudio → transcrição → intenção → comando → resultado`.
 *
 * apps/web/CLAUDE.md: "Quando o agente errar (e vai errar), essa cadeia diz
 * **onde**." Por isso `confianca` e `intencao` vêm separados do texto — sem
 * eles não dá para distinguir STT ruim de intenção mal resolvida.
 */
export const InteracaoSchema = z.object({
  id: z.string(),
  sessaoId: z.string(),
  iniciadaEm: z.string(),
  enunciado: z.string(),
  confianca: z.number().optional(),
  intencao: z.string().optional(),
  resposta: z.string(),
  resultado: z.enum(['sucesso', 'falha', 'ambigua', 'abandonada']),
  comandos: z.array(ComandoExecutadoSchema),
  etapas: z.array(EtapaMedidaSchema),
  /** Veio do modelo, ou o domínio resolveu sozinho? */
  origem: z.enum(['dominio', 'llm']),
  /**
   * Quantos fatos pessoais entraram no contexto desta volta.
   *
   * Alimenta a métrica de D10 e responde, na timeline, a pergunta que mais
   * importa depois de uma resposta estranha: "ele usou o que sabe sobre mim?"
   */
  fatosUsados: z.number().int().min(0),
  /** D7: destino e o motivo em uma frase. O motivo aparece na timeline. */
  roteamento: z
    .object({
      destino: z.enum(['local', 'nuvem']),
      motivo: z.string(),
    })
    .optional(),
})

export type Interacao = z.infer<typeof InteracaoSchema>

/**
 * Qual voz está ativa, e de onde veio a decisão.
 *
 * D8: a tela **exibe** a voz ativa, o nome da variável e o valor lido — e não
 * oferece troca. `ativa` vem do processo de voz, `declarada` vem do ambiente
 * da API: quando divergem, alguém subiu o pipeline com outra configuração, e
 * é exatamente esse o caso que não pode passar despercebido numa gravação.
 */
export const VozAtivaSchema = z.object({
  declarada: z.enum(['publica', 'privada']),
  variavel: z.literal('VOICE_PROFILE'),
  valorLido: z.string(),
  /** Identificador reportado pelo pipeline, ex. `piper:pt_BR-faber-medium`. */
  ativa: z.string().optional(),
  vistaEm: z.string().optional(),
})

export type VozAtiva = z.infer<typeof VozAtivaSchema>

export const DiagnosticoSchema = z.object({
  fase: z.number().int(),
  modeloLocal: z.string(),
  nuvemHabilitada: z.boolean(),
  /**
   * D1: qual portão de autorização está ativo. `negada-por-omissao` é o padrão
   * e nega tudo; ver essa string com a nuvem ligada explica por que nada sai.
   */
  apresentadorDeAutorizacao: z.string(),
  voz: VozAtivaSchema,
  interacoes: z.number().int(),
  /** Mediana por etapa sobre o histórico recente. */
  medianasMs: z.array(EtapaMedidaSchema),
  orcamentoTotalMs: z.number(),
  /** D10: acima de 0,4 a recuperação de memória apertou errado. */
  taxaComFatoPessoal: z.number().min(0).max(1),
  /**
   * O pipeline escuta (wake word + Whisper)? `false` nos perfis sem escuta
   * (`baixo`): o painel do celular não abre o microfone para ninguém ouvir.
   */
  escuta: z.boolean().optional(),
  /**
   * O HUD em modo leve: sem brasas, anéis parados e o Core a 12 quadros por
   * segundo. `true` no perfil `essencial` (2026-10-07) — no notebook com Iris
   * Xe o painel disputava a placa com o YOLO.
   */
  hudLeve: z.boolean().optional(),
  /**
   * Há uma central de alarme configurada (`ALARME_MAC` e `ALARME_SENHA`):
   * o painel mostra o cartão de armar e desarmar e abre o socket `/alarme`.
   */
  alarme: z.boolean().optional(),
})

export type Diagnostico = z.infer<typeof DiagnosticoSchema>

/**
 * Um dispositivo de áudio como o Windows o apresenta agora.
 *
 * `nome` é a chave de verdade, não `indice`: o índice do PortAudio muda toda
 * vez que qualquer aparelho conecta ou desconecta, então guardar o índice
 * significa apontar para outro aparelho amanhã. O índice viaja só para exibir.
 */
export const DispositivoDeAudioSchema = z.object({
  indice: z.number().int(),
  nome: z.string(),
  canais: z.number().int(),
  /** O que o Windows considera o atual — o que vale quando não se escolhe. */
  padraoDoSistema: z.boolean(),
})

export type DispositivoDeAudio = z.infer<typeof DispositivoDeAudioSchema>

/**
 * O que o pipeline de voz enxerga de áudio **neste momento**.
 *
 * Sai de lá e não daqui porque quem conversa com o PortAudio é o processo
 * Python: a API roda no mesmo PC, mas perguntar duas vezes ao sistema daria
 * duas respostas divergentes na hora em que um aparelho entra.
 */
export const AudioDoPipelineSchema = z.object({
  entradas: z.array(DispositivoDeAudioSchema),
  saidas: z.array(DispositivoDeAudioSchema),
  /** Os nomes realmente abertos agora. Ausente = padrão do sistema. */
  entradaEmUso: z.string().optional(),
  saidaEmUso: z.string().optional(),
})

export type AudioDoPipeline = z.infer<typeof AudioDoPipelineSchema>

/**
 * A escolha feita pelo painel.
 *
 * Três estados, e os três importam:
 * - `null`  — o painel nunca escolheu; vale o `.env`
 * - `''`    — "siga o padrão do Windows", escolha explícita
 * - `'nome'`— pedaço do nome do aparelho
 */
export const EscolhaDeAudioSchema = z.object({
  entrada: z.string().nullable(),
  saida: z.string().nullable(),
})

export type EscolhaDeAudio = z.infer<typeof EscolhaDeAudioSchema>

/**
 * O que o pipeline de voz reporta ao orquestrador.
 *
 * `ouvindo` nasce no wake word e é o único evento que o painel precisa ver com
 * latência de dezenas de milissegundos — é o feedback de "ele te ouviu".
 *
 * Os demais existem para a interface **reagir enquanto ele trabalha**, em vez
 * de só mostrar o resultado no fim: ver `docs/briefing-ui-reacao.md`.
 */
export const EventoDoPipelineSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('ouvindo'),
    /**
     * A pontuação do wake word, quando houve wake word.
     *
     * Ausente quando a escuta começou por um toque no botão do celular: ali
     * não há detector para pontuar, e inventar `1.0` seria afirmar uma certeza
     * que ninguém mediu — o painel exibe esse número.
     */
    confianca: z.number().min(0).max(1).optional(),
  }),
  z.object({ tipo: z.literal('silencio') }),
  z.object({
    tipo: z.literal('transcrevendo'),
  }),
  /**
   * O que ele ouviu, no instante em que a transcrição fica pronta.
   *
   * Vai para a tela antes de a resposta existir: é o que transforma a espera
   * em progresso visível, e é o que deixa "ele entendeu errado" aparecer antes
   * de a lâmpada se mexer.
   */
  z.object({
    tipo: z.literal('transcrito'),
    texto: z.string(),
    confianca: z.number().min(0).max(1).optional(),
  }),
  /**
   * Nível do microfone durante a captura, de 0 a 1.
   *
   * Existe porque **enquanto ele escuta, confiança ainda não existe** — e o
   * anel mostrava a confiança da transcrição anterior, que é a interface
   * mentindo. O nível é o único dado real desse instante, e é ele que faz o
   * anel reagir à voz em vez de fingir.
   *
   * Chega no máximo a cada 150ms: o quadro é de 80ms, e reportar todos daria
   * doze requisições por segundo para mover alguns pixels.
   */
  z.object({ tipo: z.literal('nivel'), valor: z.number().min(0).max(1) }),
  /**
   * Quanto da máquina o agente está usando, em porcentagem.
   *
   * Um agente que roda o modelo localmente tem uma pergunta que a nuvem não
   * tem: "ele está pesado?". CPU no talo ou VRAM cheia explicam uma resposta
   * lenta antes de o usuário perceber a lentidão.
   *
   * **Todos opcionais.** Máquina sem NVIDIA não tem `gpu`, e campo ausente
   * vira "—" no painel. Zero seria uma medição, e uma medição falsa é pior que
   * a ausência dela.
   */
  z.object({
    tipo: z.literal('maquina'),
    cpu: z.number().min(0).max(100).optional(),
    ram: z.number().min(0).max(100).optional(),
    gpu: z.number().min(0).max(100).optional(),
    vram: z.number().min(0).max(100).optional(),
  }),
  z.object({ tipo: z.literal('pensando') }),
  /**
   * Uma frase da resposta, no momento em que é enfileirada para a voz.
   *
   * Frase a frase, e não palavra a palavra: é a mesma fronteira que o
   * `AcumuladorDeFrases` usa para sintetizar, então a legenda anda junto com a
   * fala de verdade em vez de com um temporizador que finge acompanhar.
   */
  z.object({ tipo: z.literal('falando'), texto: z.string() }),
  /** O pipeline calou a pedido do painel, e diz quanto áudio jogou fora. */
  z.object({ tipo: z.literal('calou'), blocos: z.number().int().min(0) }),
  /**
   * A resposta vai sair no navegador, e não no alto-falante da máquina.
   *
   * Acontece quando a volta começou no celular: quem perguntou de lá espera
   * ouvir de lá. Tocar nos dois daria a mesma frase duas vezes, defasada pela
   * viagem — e é assim que se descobre que o alto-falante errado estava
   * ligado.
   *
   * `taxa` vem no começo porque ela depende do sintetizador carregado: o Piper
   * entrega 22050Hz, o XTTS 24000. O navegador não pode adivinhar.
   */
  z.object({
    tipo: z.literal('fala.inicio'),
    taxa: z.number().int().positive(),
    /**
     * Em qual satélite esta fala deve sair.
     *
     * Fase 9. Com um aparelho só, transmitir a todos dava certo por acidente;
     * com dois, a resposta de uma pergunta feita na cozinha sairia também no
     * quarto — e defasada, porque cada navegador tem sua própria fila.
     *
     * Ausente quer dizer "todos", e é o que mantém o caminho antigo vivo: o
     * painel aberto no PC continua recebendo tudo.
     */
    destino: z.string().optional(),
    /**
     * Aviso da casa — a campainha da câmera — que **também** saiu na placa da
     * máquina. O painel aberto nela mesma descarta: as caixas do PC já tocaram.
     */
    aviso: z.boolean().optional(),
  }),
  /** Um pedaço de PCM 16 bits mono, base64 — o mesmo formato da ida. */
  z.object({
    tipo: z.literal('fala.pedaco'),
    pcm: z.string(),
    destino: z.string().optional(),
    aviso: z.boolean().optional(),
  }),
  z.object({
    tipo: z.literal('fala.fim'),
    destino: z.string().optional(),
    aviso: z.boolean().optional(),
  }),
  /**
   * A volta acabou. Ele não está mais ouvindo, pensando nem falando.
   *
   * Sem este evento o painel só descobria pelo tempo — havia uma expiração de
   * 15 segundos como rede de segurança, e ela virou o caminho normal: o agente
   * terminava a frase e o Core continuava dizendo "RESPONDENDO" por um quarto
   * de minuto. Quem sabe a hora exata é o pipeline, que acabou de esperar o
   * alto-falante esvaziar.
   */
  z.object({ tipo: z.literal('ocioso') }),
  z.object({
    tipo: z.literal('pronto'),
    /** Identificador do sintetizador realmente carregado. */
    voz: z.string(),
  }),
  z.object({
    tipo: z.literal('audio'),
    audio: AudioDoPipelineSchema,
  }),
])

export type EventoDoPipeline = z.infer<typeof EventoDoPipelineSchema>

// ---------------------------------------------------------------------------
// Memória pessoal e autorização — fase 6
// ---------------------------------------------------------------------------

export const SensibilidadeSchema = z.enum(['baixa', 'media', 'alta'])
export const OrigemDoFatoSchema = z.enum(['dito', 'inferido', 'importado'])

export const FatoPessoalSchema = z.object({
  id: z.string(),
  texto: z.string(),
  origem: OrigemDoFatoSchema,
  sensibilidade: SensibilidadeSchema,
  registradoEm: z.string(),
})

export type FatoPessoal = z.infer<typeof FatoPessoalSchema>

export const NovoFatoSchema = z.object({
  texto: z.string().trim().min(1),
  origem: OrigemDoFatoSchema.default('dito'),
  sensibilidade: SensibilidadeSchema.default('media'),
})

export type NovoFato = z.infer<typeof NovoFatoSchema>

/**
 * O que o diálogo de autorização mostra.
 *
 * `payload` é o texto **exato** que sairia da máquina, não um resumo:
 * `apps/web/CLAUDE.md` exige "o conteúdo exato e o destino". Resumo esconde
 * justamente o que a pessoa precisa ver para decidir.
 */
export const PedidoDeAutorizacaoSchema = z.object({
  interacaoId: z.string(),
  destino: z.enum(['local', 'nuvem']),
  payload: z.string(),
  fatos: z.array(
    z.object({
      id: z.string(),
      texto: z.string(),
      sensibilidade: SensibilidadeSchema,
    }),
  ),
})

export type PedidoDeAutorizacao = z.infer<typeof PedidoDeAutorizacaoSchema>

export const VeredictoSchema = z.object({
  interacaoId: z.string(),
  concedida: z.boolean(),
})

export type Veredicto = z.infer<typeof VeredictoSchema>

/** Registro de saída de dado pessoal, como o histórico exibe (D4). */
export const CompartilhamentoSchema = z.object({
  id: z.string(),
  interacaoId: z.string(),
  destino: z.enum(['local', 'nuvem']),
  veredito: z.enum(['concedida', 'negada', 'sem_superficie_de_consentimento']),
  em: z.string(),
  nomesDosFatos: z.array(z.string()),
  hashDoPayload: z.string(),
  /** Presente só enquanto a autorização concedida não expirou (30 dias). */
  temConteudo: z.boolean(),
  expiraEm: z.string().optional(),
})

export type Compartilhamento = z.infer<typeof CompartilhamentoSchema>

// ---------------------------------------------------------------------------
// Rotinas — frases que o usuário ensina ao agente
// ---------------------------------------------------------------------------

export const AcaoDaRotinaSchema = z.object({
  dispositivoId: z.string(),
  acao: z.enum(['ligar', 'desligar']),
})

/**
 * O que a rotina faz fora da casa — programa e web (D31, passo 5).
 *
 * União discriminada e não um objeto com campos opcionais: um item com `chave`
 * e `termo` ao mesmo tempo não deveria existir nem no schema, e é o painel que
 * decide como desenhar cada um.
 */
export const CapacidadeDaRotinaSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('programa'),
    /** Como a lista de permissão o reconhece. */
    chave: z.string(),
    /** Como o agente o chama ao falar. */
    nome: z.string(),
    acao: z.enum(['abrir', 'fechar']),
  }),
  z.object({
    tipo: z.literal('busca'),
    servico: z.string(),
    termo: z.string(),
  }),
])

export type CapacidadeDaRotina = z.infer<typeof CapacidadeDaRotinaSchema>

/**
 * Frase gatilho → efeito.
 *
 * Um conceito só para dois casos que pareciam diferentes: "cheguei" acende a
 * luz, "acorda criança" só responde. Separá-los dobraria a tela e a tabela
 * para uma distinção que o usuário não faz.
 */
export const RotinaSchema = z.object({
  id: z.string(),
  nome: z.string().trim().min(1),
  /** O que dizer para disparar. Frase inteira, não palavra solta. */
  frases: z.array(z.string().trim().min(2)).min(1),
  acoes: z.array(AcaoDaRotinaSchema).default([]),
  /**
   * Programa e web. `default` e não obrigatório porque as rotinas que já
   * existem em disco nasceram antes deste campo — e a tela precisa continuar
   * mostrando as antigas.
   */
  capacidades: z.array(CapacidadeDaRotinaSchema).default([]),
  /** O que ele responde. Ausente = usa a frase padrão do comando. */
  resposta: z.string().trim().optional(),
})

export type Rotina = z.infer<typeof RotinaSchema>

/** O `id` nasce no servidor; o painel manda o resto. */
export const NovaRotinaSchema = RotinaSchema.omit({ id: true })

export type NovaRotina = z.infer<typeof NovaRotinaSchema>

/**
 * O que o painel recebe pelo WebSocket.
 *
 * apps/web/CLAUDE.md: "Estado de dispositivo e transcrição em andamento chegam
 * por WebSocket, não polling. O painel aberto durante um comando deve mostrar
 * a cadeia se formando ao vivo."
 */
export const EventoDoPainelSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('pipeline'), evento: EventoDoPipelineSchema }),
  z.object({ tipo: z.literal('interacao'), interacao: InteracaoSchema }),
  z.object({ tipo: z.literal('voz'), voz: VozAtivaSchema }),
  z.object({
    tipo: z.literal('autorizacao'),
    pedido: PedidoDeAutorizacaoSchema,
  }),
  z.object({
    tipo: z.literal('audio'),
    audio: AudioDoPipelineSchema,
    escolha: EscolhaDeAudioSchema,
  }),
  /**
   * Quem este painel é, para o servidor.
   *
   * Empurrado assim que o socket abre. O navegador usa para descartar fala
   * endereçada a outro satélite — a decisão de rota é do servidor, mas cada
   * aparelho precisa reconhecer o próprio nome para não tocar o que não é
   * dele.
   */
  z.object({ tipo: z.literal('identidade'), id: z.string() }),
  /** "Abra o histórico" — o domínio resolveu, o painel obedece. */
  z.object({ tipo: z.literal('abrir'), painel: z.string() }),
  /** "Feche a câmera" — a camada aberta sai. */
  z.object({ tipo: z.literal('fechar'), painel: z.string() }),
  /** "Esconda a interface" — a moldura de instrumentos sai ou volta. */
  z.object({ tipo: z.literal('interface'), mostrar: z.boolean() }),
  /**
   * A máquina do Zelo tem internet? (2026-10-06.) Quem mede é a API, e não o
   * navegador: o painel aberto no celular tem a internet do celular.
   */
  z.object({ tipo: z.literal('internet'), ligada: z.boolean() }),
  /**
   * Tudo o que o painel precisa para desenhar a primeira tela.
   *
   * Empurrado quando o socket abre, em vez de o painel buscar quatro rotas.
   * Além de uma viagem em vez de quatro, fecha a porta de uma classe inteira
   * de defeito: o WebSocket não faz preflight nem passa por CORS, e foi
   * justamente aí que o acesso pelo celular quebrou duas vezes seguidas.
   */
  z.object({
    tipo: z.literal('inicial'),
    interacoes: z.array(InteracaoSchema),
    diagnostico: DiagnosticoSchema,
    audio: AudioDoPipelineSchema,
    escolha: EscolhaDeAudioSchema,
    rotinas: z.array(RotinaSchema),
    memoria: z.array(FatoPessoalSchema),
  }),
  z.object({ tipo: z.literal('diagnostico'), diagnostico: DiagnosticoSchema }),
  z.object({ tipo: z.literal('memoria'), fatos: z.array(FatoPessoalSchema) }),
  z.object({ tipo: z.literal('rotinas'), rotinas: z.array(RotinaSchema) }),
  /** Uma ação do painel não deu certo. Sem isto ela falharia em silêncio. */
  z.object({
    tipo: z.literal('falha'),
    acao: z.string(),
    mensagem: z.string(),
  }),
])

/**
 * O que o painel manda de volta pelo mesmo socket.
 *
 * Pedido do Jose: **WebSocket em vez de fetch**. As rotas HTTP continuam
 * existindo como caminho de partida e para depurar com `curl` — o que não
 * existe mais é o painel dependendo delas.
 */
export const ComandoDoPainelSchema = z.discriminatedUnion('tipo', [
  /**
   * Pedido de diagnóstico atualizado.
   *
   * O painel manda depois de cada interação, em vez de a API empurrar sozinha:
   * quem sabe que o número mudou é o servidor, mas quem sabe se **está
   * olhando** é o painel. Uma ida e volta num socket já aberto custa menos que
   * empurrar a tabela inteira para todo mundo a cada volta do agente.
   */
  z.object({ tipo: z.literal('diagnostico.pedir') }),
  /**
   * O botão vermelho: cala o agente no meio da resposta.
   *
   * Um agente de voz que não dá para interromper é irritante em uso diário, e
   * "espera ele terminar" não é resposta quando a resposta já saiu errada na
   * primeira frase.
   */
  z.object({ tipo: z.literal('calar') }),
  z.object({ tipo: z.literal('memoria.buscar'), termo: z.string() }),
  z.object({ tipo: z.literal('memoria.esquecer'), id: z.string() }),
  z.object({ tipo: z.literal('rotina.criar'), nova: NovaRotinaSchema }),
  z.object({ tipo: z.literal('rotina.esquecer'), id: z.string() }),
  z.object({
    tipo: z.literal('audio.escolher'),
    escolha: EscolhaDeAudioSchema,
  }),
  z.object({
    tipo: z.literal('autorizacao.responder'),
    interacaoId: z.string(),
    concedida: z.boolean(),
  }),
  /**
   * Um pedaço do microfone do navegador, em PCM 16 bits mono 16kHz, base64.
   *
   * Existe porque o celular não roda o openWakeWord: o painel aberto no
   * telefone tem microfone e não tem palavra de ativação, então quem abre a
   * captura é o dedo no botão. O áudio vai para o pipeline de voz e é
   * transcrito pelo mesmo faster-whisper que já está quente na GPU — um
   * segundo modelo dentro da API custaria VRAM e divergiria do primeiro na
   * primeira atualização.
   *
   * **Base64 e não quadro binário** porque todo o canal é validado por zod
   * antes de virar comando, e um quadro binário passaria por fora dessa
   * porta. O custo é 33% de volume num tráfego de 32KB/s.
   *
   * Vem em pedaços, e não numa mensagem só, para o pipeline poder acender o
   * indicador de escuta enquanto o usuário ainda fala.
   */
  z.object({
    tipo: z.literal('ouvir.trecho'),
    pcm: z.string(),
    /**
     * O modo de escuta, **repetido em cada pedaço**.
     *
     * Redundante de propósito. Antes ele era combinado uma vez, no
     * `ouvir.abrir`, e vivia só do lado do pipeline — bastava o socket cair e
     * voltar para os dois lados discordarem sem nada que os reconciliasse: o
     * navegador continuava mandando áudio contínuo, o pipeline continuava
     * achando que era o botão, e o "ei zelo" parava de existir até alguém
     * recarregar a página. Foi exatamente o que aconteceu no uso.
     *
     * Um booleano por pedaço custa nada e torna o estado impossível de
     * dessincronizar: cada quadro reafirma o que ele é.
     */
    continuo: z.boolean(),
  }),
  /**
   * Abre a escuta, dizendo de que jeito.
   *
   * `continuo: false` é o botão: tudo que chegar até o `ouvir.fim` é uma frase
   * só, e vai direto para a transcrição.
   *
   * `continuo: true` é o "ei zelo" pelo celular: o áudio atravessa a mesma
   * palavra de ativação que roda para o microfone da máquina — o modelo já
   * está carregado e já está calibrado na voz do usuário (`WAKE_LIMIAR`).
   * Rodar um segundo detector dentro do navegador significaria carregar
   * `onnxruntime-web` e três modelos por cima de uma bateria de celular, para
   * chegar a um resultado pior que o que já existe.
   */
  z.object({
    tipo: z.literal('ouvir.abrir'),
    continuo: z.boolean(),
    /**
     * Como este aparelho se chama — "cozinha", "quarto", "escritório".
     *
     * Só para o humano: aparece no console do pipeline e no painel, para dar
     * para saber qual cômodo ativou. A identidade que o roteamento usa é o
     * socket, gerada pelo servidor, porque um nome escolhido pelo cliente pode
     * repetir e não serve para endereçar.
     */
    nome: z.string().max(40).optional(),
  }),
  /** Fecha a escuta. No modo do botão, é também "transcreva o que chegou". */
  z.object({ tipo: z.literal('ouvir.fim') }),
])

export type ComandoDoPainel = z.infer<typeof ComandoDoPainelSchema>

export type EventoDoPainel = z.infer<typeof EventoDoPainelSchema>

// --- Notificações da câmera (push e WhatsApp) ------------------------------

/**
 * O celular do Jose no formato E.164 brasileiro: +55, DDD e os nove dígitos
 * (sempre com o 9 do celular). Mesma regra do imw-guiricema.
 */
export const CelularBrasileiroSchema = z
  .string()
  .regex(/^\+55\d{2}9\d{8}$/, 'celular no formato +55 DDD 9XXXX-XXXX')

export const EstadoDoWhatsAppSchema = z.enum([
  'desconectado',
  'iniciando',
  'aguardando_qr',
  'conectado',
  'falhou',
])

/** Cada lugar em que a campainha da porta pode tocar, ligável um a um. */
export const CanaisDaCampainhaSchema = z.object({
  zelo: z.boolean(),
  alexa: z.boolean(),
  push: z.boolean(),
  whatsapp: z.boolean(),
})

export type CanaisDaCampainha = z.infer<typeof CanaisDaCampainhaSchema>

/**
 * As regras de aviso do dono: quantas vezes, com que intervalo, com que
 * atraso e com que palavras. A API põe cada número na faixa antes de guardar;
 * sem nada guardado valem os do Zelo de sempre.
 */
export const RegrasDeAvisoSchema = z.object({
  pessoa: z.object({
    /** Segundos até repetir o nome de quem foi reconhecido pelo rosto. */
    intervaloS: z.number(),
    intervaloPelaRoupaS: z.number(),
    /** Avisos da mesma pessoa na janela. 0 = sem limite. */
    maximo: z.number(),
    /** Avisos de gente sem nome, por câmera, na janela. 0 = sem limite. */
    maximoSemNome: z.number(),
    janelaMin: z.number(),
    /** Segundos de espera antes do aviso. 0 = na hora. */
    atrasoS: z.number(),
  }),
  veiculo: z.object({
    maximo: z.number(),
    janelaMin: z.number(),
    atrasoS: z.number(),
    /** O veículo já identificado pela placa é anunciado de novo ao voltar. */
    repetirIdentificado: z.boolean(),
    /** Repetindo: só depois de tantos minutos. 0 = sempre. */
    intervaloDoIdentificadoMin: z.number(),
  }),
  /** A campainha da porta: segundos até tocar. 0 = imediato. */
  porta: z.object({ atrasoS: z.number() }),
  invasao: z.object({ atrasoS: z.number() }),
  /** Os textos reescritos, pela chave do modelo. Ausente: o de sempre. */
  textos: z.record(z.string(), z.string().max(300)),
})

/** Um texto que o dono pode reescrever, com o de sempre e as variáveis. */
export const ModeloDeAvisoSchema = z.object({
  chave: z.string(),
  /** O aviso a que pertence: "Pessoa na câmera", "Zona de invasão"… */
  grupo: z.string(),
  /** `fala`: Zelo e Alexa. `titulo` e `texto`: push e WhatsApp. */
  canal: z.enum(['fala', 'titulo', 'texto']),
  padrao: z.string(),
  variaveis: z.array(z.object({ nome: z.string(), exemplo: z.string() })),
})

/** O que uma regra pode custar, dito antes de salvar. */
export const AlertaDeAvisoSchema = z.object({
  /** A regra de que fala: `pessoa.intervaloS`, `textos.porta.fala`… */
  campo: z.string(),
  nivel: z.enum(['aviso', 'risco']),
  texto: z.string(),
})

export type RegrasDeAviso = z.infer<typeof RegrasDeAvisoSchema>
export type ModeloDeAviso = z.infer<typeof ModeloDeAvisoSchema>
export type AlertaDeAviso = z.infer<typeof AlertaDeAvisoSchema>

export const EstadoDaAlexaSchema = z.enum([
  'desligada',
  'iniciando',
  'aguardando_login',
  'conectada',
  'falhou',
])

/** De onde veio uma amostra da biometria. */
export const OrigemDaAmostraSchema = z.enum([
  'camera',
  'navegador',
  'passagem',
  'aprendida',
])

/** Uma amostra guardada: o que a tela Biometria mostra e deixa apagar. */
export const AmostraDaBiometriaSchema = z.object({
  id: z.string(),
  origem: OrigemDaAmostraSchema,
  /** De 0 a 1; `null` nas de antes da biometria. Só rosto tem. */
  qualidade: z.number().nullable(),
  /** ISO; `null` nas de antes da biometria. */
  em: z.string().nullable(),
  /** Há foto em `/camera/biometria/<id>`. */
  temFoto: z.boolean(),
})

export const TipoDeVeiculoSchema = z.enum(['carro', 'moto', 'veiculo'])

/**
 * Um veículo que já passou, conhecido **só pela placa** (2026-10-02) — a tela
 * "Veículos" lista, renomeia e esquece.
 */
export const VeiculoConhecidoSchema = z.object({
  placa: z.string(),
  /** O nome que o dono deu. Ausente: passou, ninguém disse quem é. */
  nome: z.string().optional(),
  tipo: TipoDeVeiculoSchema,
  cor: z.string().optional(),
  /** Marca e modelo da consulta: "Fiat Palio Elx Flex". */
  modelo: z.string().optional(),
  /** Ano, motor, combustível, cidade — a linha da consulta. */
  caracteristicas: z.string().optional(),
  /** A primeira versão da FIPE que bate, com o valor. */
  fipe: z.string().optional(),
  /** De onde veio a consulta. */
  fonte: z.string().optional(),
  avistamentos: z.number(),
  /** Quantas vezes o dono confirmou o nome — a confiabilidade. */
  confirmacoes: z.number(),
  primeiraVez: z.string(),
  ultimaVez: z.string(),
  ultimaCamera: z.string().optional(),
  /** As passagens desta placa que ainda têm foto, da mais nova à mais velha. */
  passagens: z.array(z.string()),
})

export type VeiculoConhecidoDoPainel = z.infer<typeof VeiculoConhecidoSchema>

/** O veículo de uma passagem — a tela da foto e a "Chamada". */
export const VeiculoDaPassagemSchema = z.object({
  tipo: TipoDeVeiculoSchema,
  placa: z.string().optional(),
  /** Só a placa lida com certeza nomeia e é consultada. */
  placaCerta: z.boolean(),
  cor: z.string().optional(),
  modelo: z.string().optional(),
  caracteristicas: z.string().optional(),
  fipe: z.string().optional(),
  fonte: z.string().optional(),
  /** O nome que a placa tinha quando passou; `null`: sem nome. */
  conhecido: z.string().nullable().optional(),
  /** A segunda foto é a placa — ou o veículo inteiro, sem placa legível. */
  ampliadaEPlaca: z.boolean(),
  /**
   * Todos os veículos desta foto, este inclusive — cada um com a sua
   * passagem, para o dono dar nome a cada um (2026-10-05).
   */
  naFoto: z
    .array(
      z.object({
        /** A passagem deste veículo: é ela que o `passagem.nomear` recebe. */
        id: z.string(),
        tipo: TipoDeVeiculoSchema,
        caixa: z.object({
          x: z.number(),
          y: z.number(),
          w: z.number(),
          h: z.number(),
          confianca: z.number().optional(),
        }),
        placa: z.string().optional(),
        placaCerta: z.boolean(),
        cor: z.string().optional(),
        /** O nome: o dado nesta passagem, ou o que a placa já tinha. */
        nome: z.string().optional(),
        /** Tem a foto ampliada (placa, ou o veículo inteiro). */
        temAmpliada: z.boolean(),
        ampliadaEPlaca: z.boolean(),
        /** É o veículo desta passagem. */
        esta: z.boolean(),
      }),
    )
    .optional(),
})

/**
 * Tudo o que a camada de notificações mostra. Empurrado inteiro a cada
 * mudança — é pouco, e mandar o todo evita dois lados discordando do estado.
 */
/** Uma passagem pela câmera — o que a tela da foto e a "Chamada" mostram. */
export const PassagemDaCameraSchema = z.object({
  tipo: z.literal('passagem'),
  id: z.string(),
  em: z.string(),
  confianca: z.number(),
  /** Em qual câmera — ausente nas passagens de antes de 2026-10-02. */
  camera: z.string().optional(),
  /** A foto sai depois da detecção, quando a pessoa entra inteira no quadro. */
  temFoto: z.boolean(),
  temRecorte: z.boolean(),
  /** O rosto ampliado refeito pelo CodeFormer — inventa detalhe, só para ver. */
  temRostoIA: z.boolean().optional(),
  /** O recorte é um rosto de frente (reconhece para sempre). */
  rostoVisivel: z.boolean(),
  /** Dá para nomear e reconhecer depois — pelo rosto ou pela roupa. */
  reconhecivel: z.boolean(),
  /**
   * `false` no perfil `essencial`, que não reconhece ninguém: a foto é só
   * informativa, sem "você conhece?" nem cartão de nome. Ausente: nomeável.
   */
  nomeavel: z.boolean().optional(),
  reconhecida: z
    .object({
      nome: z.string(),
      semelhanca: z.number(),
      por: z.enum(['rosto', 'aparencia']),
    })
    .nullable(),
  /** A resposta do dono: nome, `null` para anônima, ausente se não respondeu. */
  nome: z.string().nullable().optional(),
  /** Quantos rostos e roupas a passagem guardou — o que nomear ensina. */
  amostras: z.object({ rostos: z.number(), roupas: z.number() }).optional(),
  /** Passagem de veículo; ausente, é de gente. */
  veiculo: VeiculoDaPassagemSchema.optional(),
  /**
   * Cada pessoa da passagem — com duas ou mais na cena, o dono escolhe uma
   * por uma para dar nome (2026-10-05). Ausente nas passagens de veículo.
   */
  pessoas: z.array(z.lazy(() => PessoaDaPassagemSchema)).optional(),
})

/** Uma das pessoas de uma passagem. */
export const PessoaDaPassagemSchema = z.object({
  /** É por ela que o `passagem.nomear` diz de quem é o nome. */
  chave: z.string(),
  /** É a pessoa que a foto escolheu — a do recorte ampliado. */
  daFoto: z.boolean(),
  /** Onde ela está na foto inteira, de 0 a 1; ausente em quem veio depois. */
  caixa: z
    .object({
      x: z.number(),
      y: z.number(),
      w: z.number(),
      h: z.number(),
      /** A confiança escrita na caixa da foto: "Pessoa 85%". */
      confianca: z.number().optional(),
    })
    .optional(),
  /** As fotos pequenas dela: o sufixo de `/camera/fotos/<id>/…`. */
  fotoDoRosto: z.string().optional(),
  fotoDoCorpo: z.string().optional(),
  rostos: z.number(),
  roupas: z.number(),
  /** O que o dono respondeu: nome, `null` para "não conheço", ausente se nada. */
  nome: z.string().nullable().optional(),
  reconhecida: z
    .object({
      nome: z.string(),
      semelhanca: z.number(),
      por: z.enum(['rosto', 'aparencia']),
    })
    .optional(),
})

export type PessoaDaPassagem = z.infer<typeof PessoaDaPassagemSchema>

export type PassagemDaCamera = z.infer<typeof PassagemDaCameraSchema>

export const EventoDeNotificacaoSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('estado'),
    push: z.object({
      /** A chave VAPID que o `PushManager` do navegador precisa para assinar. */
      chavePublica: z.string(),
      aparelhos: z.array(
        z.object({ endpoint: z.string(), nome: z.string(), em: z.string() }),
      ),
    }),
    whatsapp: z.object({
      estado: EstadoDoWhatsAppSchema,
      /** O texto do QR — o painel desenha. `null` fora de `aguardando_qr`. */
      qr: z.string().nullable(),
      erro: z.string().nullable(),
      /** Quem recebe os avisos e as perguntas — um ou mais celulares. */
      numeros: z.array(z.string()).readonly(),
    }),
    /** A campainha nos Echos. */
    alexa: z.object({
      estado: EstadoDaAlexaSchema,
      /** O proxy de login da Amazon, em 127.0.0.1, enquanto ninguém entrou. */
      loginUrl: z.string().nullable(),
      erro: z.string().nullable(),
      dispositivos: z.array(z.string()),
    }),
    /** Onde a campainha da porta toca. */
    campainha: CanaisDaCampainhaSchema,
    /** Onde a sirene da zona de invasão toca — os mesmos canais. */
    invasao: CanaisDaCampainhaSchema,
    /** As regras de aviso em vigor, as de sempre, e o que há para reescrever. */
    avisos: z
      .object({
        regras: RegrasDeAvisoSchema,
        padrao: RegrasDeAvisoSchema,
        /** O mínimo e o máximo de cada número, pelo nome do campo. */
        faixas: z.record(z.string(), z.tuple([z.number(), z.number()])),
        modelos: z.array(ModeloDeAvisoSchema),
        /** Os alertas das regras **em vigor**. */
        alertas: z.array(AlertaDeAvisoSchema),
        /** O perfil de máquina contra o qual as regras são conferidas. */
        perfil: z.string().nullable(),
      })
      .optional(),
    /** Onde o aviso de veículo sai: Zelo, Alexa, push, WhatsApp. */
    veiculo: CanaisDaCampainhaSchema,
    /** Os veículos que já passaram, conhecidos pela placa. */
    veiculos: z.array(VeiculoConhecidoSchema),
    /** Câmera e YOLO rodando mesmo com o painel fechado. */
    vigilancia: z.boolean(),
    /** Quais câmeras a vigilância cobre, por id. `null` = todas. */
    vigiadas: z.array(z.string()).nullable().optional(),
    /** As câmeras salvas, para escolher pelo nome. */
    camerasSalvas: z
      .array(z.object({ id: z.string(), nome: z.string() }))
      .optional(),
    /** A biometria: quem o dono já nomeou, e cada amostra guardada. */
    conhecidos: z.array(
      z.object({
        nome: z.string(),
        /** Quantos rostos — o número que a camada de avisos mostra. */
        fotos: z.number(),
        rostos: z.array(AmostraDaBiometriaSchema),
        /** As roupas do dia — o que reconhece de costas. */
        roupas: z.array(AmostraDaBiometriaSchema),
        /** Para a concordância das frases; ausente: neutro ("pessoa ... identificada"). */
        genero: z.enum(['masculino', 'feminino']).optional(),
      }),
    ),
  }),
  PassagemDaCameraSchema,
  /**
   * A "Chamada": quem passou e ainda não tem nome, da mais nova para a mais
   * velha — para o dono nomear pelo PC (2026-10-02).
   */
  z.object({
    tipo: z.literal('chamada'),
    pendentes: z.array(PassagemDaCameraSchema),
  }),
  /** A resposta do `passagens.recentes`: da mais nova para a mais velha. */
  z.object({
    tipo: z.literal('recentes'),
    de: z.enum(['pessoa', 'veiculo']),
    passagens: z.array(PassagemDaCameraSchema),
  }),
  /** O cadastro da tela Biometria, enquanto acontece. */
  z.object({
    tipo: z.literal('biometria'),
    estado: z.enum(['parado', 'coletando', 'pronto']),
    nome: z.string().optional(),
    origem: z.enum(['camera', 'navegador']).optional(),
    /** ISO: quando a coleta pela câmera termina. */
    termina: z.string().optional(),
    amostras: z.array(
      z.object({
        indice: z.number(),
        tipo: z.enum(['rosto', 'roupa']),
        qualidade: z.number().nullable(),
        /** `data:image/jpeg;base64,…` — pequena (rosto 112 px, corpo 96 de largura). */
        foto: z.string().nullable(),
      }),
    ),
    mensagem: z.string().optional(),
    /** As câmeras da casa, para escolher de qual cadastrar. */
    cameras: z.array(z.object({ id: z.string(), nome: z.string() })),
  }),
  /** A resposta de um "testar": o que chegou e o que falhou, por canal. */
  /** A resposta do `avisos.avaliar`: os alertas do que está na tela. */
  z.object({
    tipo: z.literal('avisos.alertas'),
    alertas: z.array(AlertaDeAvisoSchema),
  }),
  z.object({
    tipo: z.literal('resultado'),
    mensagem: z.string(),
    ok: z.boolean(),
    /**
     * O `ref` do pedido que gerou esta resposta, quando ele trouxe um — é
     * como o cartão clicado sabe que a resposta é dele (2026-10-05: a
     * confirmação aparecia no alto da lista, longe do clique).
     */
    ref: z.string().optional(),
  }),
])

/**
 * Qualquer pedido pode levar um `ref` (até 40 caracteres), fora do schema: a
 * API o lê do JSON cru e o devolve em todo `resultado` daquele pedido —
 * inclusive no de pedido inválido.
 */
export const TAMANHO_DO_REF = 40

export const PedidoDeNotificacaoSchema = z.discriminatedUnion('tipo', [
  /** Salva as regras de aviso: valem a partir do próximo aviso. */
  z.object({ tipo: z.literal('avisos.regras'), regras: RegrasDeAvisoSchema }),
  /** Só confere o que está na tela, sem salvar — os alertas voltam. */
  z.object({ tipo: z.literal('avisos.avaliar'), regras: RegrasDeAvisoSchema }),
  z.object({
    tipo: z.literal('push.vincular'),
    /** O `PushSubscription.toJSON()` do navegador. */
    assinatura: z.object({
      endpoint: z.url(),
      keys: z.object({ p256dh: z.string(), auth: z.string() }),
    }),
    /** A origem do painel como este aparelho a vê (o endereço do Tailscale). */
    origem: z.string(),
    nome: z.string().max(60),
  }),
  z.object({ tipo: z.literal('push.desvincular'), endpoint: z.string() }),
  z.object({ tipo: z.literal('whatsapp.conectar') }),
  z.object({ tipo: z.literal('whatsapp.desconectar') }),
  /** A lista inteira de números que recebem (até 5); vazia, ninguém recebe. */
  z.object({
    tipo: z.literal('whatsapp.numeros'),
    numeros: z.array(CelularBrasileiroSchema).max(5),
  }),
  /** O nome que o aparelho do push mostra na lista ("Android da Maria"). */
  z.object({
    tipo: z.literal('push.renomear'),
    endpoint: z.string(),
    nome: z.string().trim().min(1).max(60),
  }),
  /**
   * Liga ou desliga a vigilância. `cameras`: os ids escolhidos, `null` para
   * todas; ausente, mantém a escolha que já havia.
   */
  z.object({
    tipo: z.literal('vigilancia'),
    ligada: z.boolean(),
    cameras: z.array(z.string()).nullable().optional(),
  }),
  z.object({ tipo: z.literal('testar') }),
  z.object({ tipo: z.literal('alexa.conectar') }),
  z.object({ tipo: z.literal('alexa.desconectar') }),
  /** A campainha inteira — Zelo, navegadores, Alexa, push e WhatsApp. */
  z.object({ tipo: z.literal('campainha.testar') }),
  /** A sirene da zona de invasão — os mesmos lugares, com o som de sirene. */
  z.object({ tipo: z.literal('sirene.testar') }),
  z.object({
    tipo: z.literal('campainha.canais'),
    canais: CanaisDaCampainhaSchema,
  }),
  z.object({
    tipo: z.literal('invasao.canais'),
    canais: CanaisDaCampainhaSchema,
  }),
  z.object({
    tipo: z.literal('veiculo.canais'),
    canais: CanaisDaCampainhaSchema,
  }),
  /** O nome de uma placa, na tela "Veículos"; `null` tira o nome. */
  z.object({
    tipo: z.literal('veiculo.renomear'),
    placa: z.string().min(7).max(7),
    nome: z.string().trim().min(1).max(40).nullable(),
  }),
  /** Esquecer a placa de vez: nome, consulta e contagem. */
  z.object({ tipo: z.literal('veiculo.esquecer'), placa: z.string() }),
  /** Consultar a placa de novo (a consulta pode ter falhado na passagem). */
  z.object({ tipo: z.literal('veiculo.consultar'), placa: z.string() }),
  z.object({ tipo: z.literal('passagem.ler'), id: z.string() }),
  /** A lista da "Chamada" — vem de novo sozinha a cada mudança. */
  z.object({ tipo: z.literal('chamada.ler') }),
  /**
   * Todas as passagens recentes de gente ou de veículo — as mesmas que o push
   * e o WhatsApp avisaram, nomeadas ou não (2026-10-05). As novas chegam
   * depois uma a uma, pelo evento `passagem`.
   */
  z.object({
    tipo: z.literal('passagens.recentes'),
    de: z.enum(['pessoa', 'veiculo']),
  }),
  z.object({
    tipo: z.literal('passagem.nomear'),
    id: z.string(),
    /** "Você conhece esta pessoa?" — o select da tela da foto. */
    conhece: z.boolean(),
    /** Obrigatório com `conhece`. */
    nome: z.string().trim().min(1).max(40).optional(),
    /** De qual das pessoas da passagem é o nome. Ausente: a da foto. */
    pessoa: z.string().max(16).optional(),
  }),
  /** Esquecer alguém de verdade: nome e todas as fotos do rosto. */
  z.object({ tipo: z.literal('rosto.esquecer'), nome: z.string() }),
  /** Uma amostra só — a foto errada que entrou na biometria de alguém. */
  z.object({ tipo: z.literal('rosto.esquecerAmostra'), id: z.string() }),
  /** Masculino ou feminino, para as frases; `null` volta ao neutro. */
  z.object({
    tipo: z.literal('rosto.genero'),
    nome: z.string(),
    genero: z.enum(['masculino', 'feminino']).nullable(),
  }),
  /** Cadastro da Biometria: por uma câmera da casa, ou pela do navegador. */
  z.object({
    tipo: z.literal('biometria.comecar'),
    nome: z.string().trim().min(1).max(40),
    fonte: z.enum(['camera', 'navegador']),
    /** O id da câmera, com `fonte: 'camera'`. Ausente: a principal. */
    camera: z.string().optional(),
  }),
  /** Uma foto da câmera do navegador, JPEG em base64 (sem o `data:`). */
  z.object({
    tipo: z.literal('biometria.foto'),
    jpeg: z.string().min(100).max(3_000_000),
  }),
  z.object({ tipo: z.literal('biometria.descartar'), indice: z.number() }),
  z.object({ tipo: z.literal('biometria.salvar') }),
  z.object({ tipo: z.literal('biometria.cancelar') }),
])

export type EventoDeNotificacao = z.infer<typeof EventoDeNotificacaoSchema>
export type PedidoDeNotificacao = z.infer<typeof PedidoDeNotificacaoSchema>

// --- Config. Câmera --------------------------------------------------------

/**
 * Como a ponte fala com a câmera: `yoosee` pela DLL (P2P, com PTZ e som — a
 * Entrada), `rtsp` por qualquer câmera IP (vídeo; PTZ só com ONVIF de verdade).
 */
export const TipoDeCameraSchema = z.enum(['yoosee', 'rtsp'])

/** Uma câmera salva, como o painel a vê — a senha nunca volta, só `temSenha`. */
export const CameraConfiguradaSchema = z.object({
  id: z.string(),
  nome: z.string(),
  tipo: TipoDeCameraSchema,
  ativa: z.boolean(),
  /** Yoosee: o id do aparelho na conta. */
  dispositivo: z.string().optional(),
  ip: z.string().optional(),
  porta: z.number().int().optional(),
  caminho: z.string().optional(),
  usuario: z.string().optional(),
  temSenha: z.boolean(),
  transporte: z.enum(['udp', 'tcp']).optional(),
  /** É por ele que a câmera é reconhecida quando muda de IP. */
  mac: z.string().optional(),
  fabricante: z.string().optional(),
  modelo: z.string().optional(),
  /**
   * O chão da porta, em pontos "x,y;x,y;..." de 0 a 1 — quem chega nele vindo
   * de fora toca a campainha. Ausente: a zona do `.env` (a da Entrada).
   */
  zonaDaPorta: z.string().optional(),
  /** A zona de invasão, no mesmo formato: quem pisa nela dispara a sirene. */
  zonaDeInvasao: z.string().optional(),
  /**
   * A zona de ignorar (spec E3.6), no mesmo formato: o que fica quase inteiro
   * dentro dela não conta — o expositor, a caixa de papelão.
   */
  zonaDeIgnorar: z.string().optional(),
  /** Desenhada e guardada, mas fora da vigia — o dono desligou. */
  zonaDaPortaDesligada: z.boolean().optional(),
  zonaDeInvasaoDesligada: z.boolean().optional(),
  zonaDeIgnorarDesligada: z.boolean().optional(),
  /** Abaixar a câmera até o fim ao abrir, para a zona cair sempre no mesmo chão. */
  abaixar: z.boolean().optional(),
  /** O que esta câmera vigia. Ausente: vigia (pessoas e veículos). */
  vigiarPessoas: z.boolean().optional(),
  vigiarVeiculos: z.boolean().optional(),
  /** Está na vigilância contínua: aberta e detectando com o painel fechado. */
  vigiada: z.boolean().optional(),
})

/**
 * Quantas câmeras o perfil desta máquina aguenta **ao mesmo tempo** — o que o
 * mosaico do painel respeita. `null` = sem teto (nenhum perfil escolhido, ou
 * o vídeo vai pela placa).
 */
export const LimitesDeCamerasSchema = z.object({
  perfil: z.enum(['essencial', 'baixo', 'medio', 'alto', 'ultra']).nullable(),
  /** Com o vídeo fluido. */
  video: z.number().int().nullable(),
  /** Com o YOLO ligado. As outras abrem só com o vídeo. */
  deteccao: z.number().int().nullable(),
})

/**
 * De que família é a câmera — cada uma tem o seu endereço RTSP e o seu jeito
 * de pedir senha. `intelbras` é a linha Dahua (câmeras e DVRs); `xm` são as
 * XiongMai do app iCSee, vendidas sob muitas marcas.
 */
export const FamiliaDeCameraSchema = z.enum([
  'intelbras',
  'xm',
  'hikvision',
  'yoosee',
  'outra',
])

/**
 * Um jeito de abrir o vídeo, medido por alguns segundos (2026-10-06): é o que
 * diz se a câmera vai melhor por TCP ou por UDP **nesta rede**.
 */
export const MedidaDeConexaoSchema = z.object({
  transporte: z.enum(['udp', 'tcp']),
  /** O vídeo veio. Sem isto, os outros campos não existem. */
  abriu: z.boolean(),
  /** Do pedido ao primeiro quadro. */
  abreEmMs: z.number().int().optional(),
  quadrosPorSegundo: z.number().optional(),
  kbps: z.number().int().optional(),
  /** Pacotes que a rede perdeu no caminho — o que pixela a imagem. */
  perdas: z.number().int().optional(),
  /** O maior intervalo entre dois quadros seguidos: o "tranco". */
  maiorBuracoMs: z.number().int().optional(),
})

/** Um vídeo que a busca **abriu** numa câmera — pronto para virar câmera salva. */
export const FluxoEncontradoSchema = z.object({
  /** "principal", "secundário", "canal 2 · principal". */
  nome: z.string(),
  /** O canal do aparelho, a contar de 1 — o DVR tem vários; a câmera, um. */
  canal: z.number().int().optional(),
  /**
   * O nome que a câmera escreve na imagem ("Garagem", "Canal1") — o que o
   * dono deu a ela no app, e o nome com que ela nasce no Zelo.
   */
  titulo: z.string().optional(),
  /**
   * A qualidade indicada para o perfil desta máquina: o vídeo principal no
   * `alto` e no `ultra`, o secundário (mais leve) no `baixo` e no `medio`.
   */
  recomendado: z.boolean().optional(),
  porta: z.number().int(),
  caminho: z.string(),
  /** Vazio quando a câmera põe a credencial no próprio caminho (as XM). */
  usuario: z.string(),
  /** O transporte que abriu — e, depois de medido, o que mediu melhor. */
  transporte: z.enum(['udp', 'tcp']),
  /** Cada transporte medido. Ausente: ainda não mediu (ou o vídeo não serve). */
  medidas: z.array(MedidaDeConexaoSchema).optional(),
  codec: z.string(),
  largura: z.number().int().optional(),
  altura: z.number().int().optional(),
  /** A ponte só decodifica HEVC: o que não é, aparece mas não entra. */
  serve: z.boolean(),
  /** Abre com a senha digitada na busca (ou a já salva deste IP). */
  comSenha: z.boolean(),
  /** Já é uma câmera salva — o id dela. */
  configurada: z.string().optional(),
})

/** O que a busca achou na rede. */
export const CameraEncontradaSchema = z.object({
  ip: z.string(),
  /** Os outros endereços do mesmo aparelho (mesmo MAC): cabo e Wi-Fi, ou o fixo de fábrica. */
  ips: z.array(z.string()).optional(),
  mac: z.string().optional(),
  /** Porta 554 aberta. */
  rtsp: z.boolean(),
  /** Respondeu à descoberta ONVIF, ou tem a porta dela aberta. */
  onvif: z.number().int().optional(),
  fabricante: z.string().optional(),
  modelo: z.string().optional(),
  /** O ONVIF pediu usuário e senha para se descrever. */
  pedeSenha: z.boolean(),
  /** MAC da Gwell (`1c:4e:a2`): uma Yoosee — melhor pela DLL, com PTZ e som. */
  yoosee: z.boolean(),
  /** Já é uma câmera salva — o id dela. */
  configurada: z.string().optional(),
  familia: FamiliaDeCameraSchema.optional(),
  /** Os vídeos que abriram. Ausente: a busca não sondou esta câmera. */
  fluxos: z.array(FluxoEncontradoSchema).optional(),
  /** Por que nenhum vídeo abriu, dito para o dono. */
  motivo: z.string().optional(),
  /** Quanto a câmera leva para responder (ida e volta), medido na busca. */
  latenciaMs: z.number().optional(),
})

export const EventoDeCamerasSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('estado'),
    cameras: z.array(CameraConfiguradaSchema),
    encontradas: z.array(CameraEncontradaSchema),
    /** Uma busca ou a procura de uma câmera que mudou de IP está em curso. */
    buscando: z.boolean(),
    /** O passo da busca em andamento, para o painel mostrar. */
    etapa: z.string().optional(),
    /**
     * A medição da melhor conexão, que roda **depois** da busca, uma câmera
     * por vez: a lista já está na tela, e os números vão chegando.
     */
    medindo: z.string().optional(),
    /** A última câmera que mudou de IP e foi achada de novo, dito para o dono. */
    aviso: z.string().optional(),
    limites: LimitesDeCamerasSchema.optional(),
    /** As redes varridas na última busca, ex.: 192.168.2.0/24. */
    redes: z.array(z.string()),
  }),
  z.object({
    tipo: z.literal('resultado'),
    ok: z.boolean(),
    mensagem: z.string(),
    /**
     * O teste falhou, mas a câmera disse o endereço certo dela (ONVIF) e ele
     * abriu: o painel oferece preencher o formulário com isto.
     */
    sugestao: z
      .object({
        ip: z.string(),
        porta: z.number().int(),
        caminho: z.string(),
        usuario: z.string(),
        transporte: z.enum(['udp', 'tcp']),
      })
      .optional(),
  }),
])

/** Os dados de uma câmera RTSP, para testar ou salvar. */
const DadosDeRtspSchema = z.object({
  ip: z.string().min(1),
  porta: z.number().int().min(1).max(65_535).default(554),
  caminho: z.string().default('/onvif1'),
  usuario: z.string().default('admin'),
  /** Vazia ao editar: mantém a senha salva. */
  senha: z.string().default(''),
  transporte: z.enum(['udp', 'tcp']).default('udp'),
})

export const PedidoDeCamerasSchema = z.discriminatedUnion('tipo', [
  /**
   * Varre as redes e **abre o vídeo** de cada câmera achada. Usuário e senha
   * são para as que pedem (o DVR); valem só para esta busca, não ficam salvos.
   */
  z.object({
    tipo: z.literal('buscar'),
    usuario: z.string().max(64).optional(),
    senha: z.string().max(128).optional(),
  }),
  z.object({ tipo: z.literal('testar'), rtsp: DadosDeRtspSchema }),
  z.object({
    tipo: z.literal('salvar'),
    /** Ausente: câmera nova. */
    id: z.string().optional(),
    nome: z.string().trim().min(1).max(40),
    rtsp: DadosDeRtspSchema,
    mac: z.string().optional(),
    zonaDaPorta: z.string().optional(),
    abaixar: z.boolean().optional(),
  }),
  /** Uma Yoosee pelo ID do app — alcança a câmera pela nuvem, em qualquer rede. */
  z.object({
    tipo: z.literal('salvarYoosee'),
    id: z.string().optional(),
    nome: z.string().trim().min(1).max(40),
    dispositivo: z.string().regex(/^\d{6,12}$/, 'o ID da câmera no app Yoosee'),
    mac: z.string().optional(),
    zonaDaPorta: z.string().optional(),
    abaixar: z.boolean().optional(),
  }),
  z.object({ tipo: z.literal('ativar'), id: z.string() }),
  z.object({ tipo: z.literal('remover'), id: z.string() }),
  /** O botão "reiniciar": a ponte fecha e reabre a câmera (todas, sem id). */
  z.object({ tipo: z.literal('reiniciar'), id: z.string().optional() }),
  /**
   * O botão "procurar de novo": a câmera mudou de IP. Procura o aparelho na
   * rede dele e, achando, troca o endereço de todas as salvas dele.
   */
  z.object({ tipo: z.literal('reencontrar'), id: z.string() }),
  /** Usar o transporte que a busca mediu melhor para esta câmera. */
  z.object({
    tipo: z.literal('transporte'),
    id: z.string(),
    transporte: z.enum(['udp', 'tcp']),
  }),
  /**
   * A zona desenhada no vídeo. `qual`: a da campainha (`porta`, o padrão), a
   * de invasão, a de ignorar, ou `todas` (só para apagar). Vazia: a zona some.
   */
  z.object({
    tipo: z.literal('zona'),
    id: z.string(),
    zonaDaPorta: z.string(),
    qual: z.enum(['porta', 'invasao', 'ignorar', 'todas']).optional(),
  }),
  /** Ligar ou desligar uma zona sem apagar o desenho. */
  z.object({
    tipo: z.literal('zonaLigada'),
    id: z.string(),
    qual: z.enum(['porta', 'invasao', 'ignorar']),
    ligada: z.boolean(),
  }),
  /**
   * O que a câmera vigia: pessoas, veículos, os dois — ou nenhum, e aí ela só
   * transmite o vídeo (pedido do Jose em 2026-10-02).
   */
  z.object({
    tipo: z.literal('alvos'),
    id: z.string(),
    pessoas: z.boolean(),
    veiculos: z.boolean(),
  }),
])

export type CameraConfigurada = z.infer<typeof CameraConfiguradaSchema>
export type CameraEncontrada = z.infer<typeof CameraEncontradaSchema>
export type FamiliaDeCamera = z.infer<typeof FamiliaDeCameraSchema>
export type FluxoEncontrado = z.infer<typeof FluxoEncontradoSchema>
export type MedidaDeConexao = z.infer<typeof MedidaDeConexaoSchema>
export type LimitesDeCameras = z.infer<typeof LimitesDeCamerasSchema>
export type EventoDeCameras = z.infer<typeof EventoDeCamerasSchema>
export type PedidoDeCameras = z.infer<typeof PedidoDeCamerasSchema>

// --- Máquina e perfil (2026-10-03) ----------------------------------------

/**
 * Quanto do Zelo esta máquina roda — `essencial` (só YOLO, sem reconhecer
 * ninguém), `baixo` (só YOLO), `medio` (+ escuta), `alto` (+ Ollama 3B) e
 * `ultra` (tudo, 8B). Ver `docs/teste-performance.md` e `docs/performance/`.
 */
export const PerfilDeMaquinaSchema = z.enum([
  'essencial',
  'baixo',
  'medio',
  'alto',
  'ultra',
])

/**
 * Máquina de cliente que esta finge ser: prende câmera e voz aos núcleos dela
 * e, sem placa, esconde a GPU. Não emula a velocidade de cada núcleo.
 */
export const MaquinaEmuladaSchema = z.enum([
  'i5-com-placa',
  'i3-com-placa',
  'i3-sem-placa',
  'i3-antigo',
])

/** Onde o vídeo é decodificado e codificado. `auto`: placa se houver. */
export const VideoNaSchema = z.enum(['auto', 'gpu', 'cpu'])

export const PlacaDeVideoSchema = z.object({
  nome: z.string(),
  fabricante: z.enum(['nvidia', 'amd', 'intel', 'outra']),
  vramMb: z.number().nullable(),
  computeCapability: z.number().nullable(),
})

export const HardwareSchema = z.object({
  processador: z.string(),
  nucleos: z.number(),
  threads: z.number(),
  ramGb: z.number(),
  placas: z.array(PlacaDeVideoSchema).readonly(),
})

const ComponentesDoPerfilSchema = z.object({
  yolo: z.literal(true),
  /**
   * Rosto, roupa e placa. `false` só no `essencial`: a foto do aviso é
   * informativa. Ausente nos perfis gravados antes dele — vale ligado.
   */
  reconhecimento: z.boolean().default(true),
  /** Wake word + Whisper. */
  escuta: z.boolean(),
  /** Ollama: conversa livre e interpretador. */
  conversa: z.boolean(),
})

export const LimitesDoPerfilSchema = z.object({
  perfil: PerfilDeMaquinaSchema,
  cabe: z.boolean(),
  motivos: z.array(z.string()).readonly(),
  componentes: ComponentesDoPerfilSchema,
  modeloDeConversa: z.enum(['llama3.2:3b', 'llama3.1:8b']).nullable(),
  ondeOuve: z.enum(['gpu', 'cpu']).nullable(),
  ondeDetecta: z.enum(['gpu', 'cpu']),
  cameras: z.number().int(),
  camerasComDeteccao: z.number().int(),
  deteccoesPorCamera: z.number(),
  /** Teto somando as câmeras; `null` = sem teto, como hoje. */
  deteccoesTotais: z.number().nullable(),
  threadsDoYolo: z.number().int().nullable(),
  /** `botsort` compensa o giro da câmera; `bytetrack` custa ~40% menos CPU. */
  rastreador: z.enum(['botsort', 'bytetrack']),
})

export const AvaliacaoDaMaquinaSchema = z.object({
  emulada: MaquinaEmuladaSchema.nullable(),
  hardware: HardwareSchema,
  placa: PlacaDeVideoSchema.nullable(),
  sobreAPlaca: z.string(),
  recomendado: PerfilDeMaquinaSchema,
  perfis: z.array(LimitesDoPerfilSchema).readonly(),
})

export const PerfilGravadoSchema = z.object({
  perfil: PerfilDeMaquinaSchema,
  escolhidoEm: z.string(),
  recomendado: PerfilDeMaquinaSchema,
  componentes: ComponentesDoPerfilSchema,
  modeloDeConversa: z.enum(['llama3.2:3b', 'llama3.1:8b']).nullable(),
  ondeOuve: z.enum(['gpu', 'cpu']).nullable(),
  cameras: z.number().int(),
  /** Câmeras com o YOLO ao mesmo tempo, quando a avaliação mediu um teto. */
  camerasComDeteccao: z.number().int().optional(),
  deteccoesTotais: z.number().nullable(),
  threadsDoYolo: z.number().int().nullable(),
  rastreador: z.enum(['botsort', 'bytetrack']),
  video: VideoNaSchema,
  emulada: MaquinaEmuladaSchema.nullable(),
  nucleosEmulados: z.number().int().nullable(),
  semPlaca: z.boolean(),
})

export const EventoDaMaquinaSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('estado'),
    /** A última avaliação desta execução da API; `null` antes do botão. */
    avaliacao: AvaliacaoDaMaquinaSchema.nullable(),
    avaliando: z.boolean(),
    /** O que está gravado para o próximo `pnpm dev`. */
    escolhido: PerfilGravadoSchema.nullable(),
    /** Com que perfil este `pnpm dev` subiu; `null` = como sempre subiu. */
    emVigor: PerfilDeMaquinaSchema.nullable(),
    /**
     * O `pnpm dev` no ar troca o perfil sozinho (reinicia câmera, API e voz).
     * `false`: aplicar reinicia o Zelo inteiro numa janela nova do terminal.
     */
    trocaAutomatica: z.boolean(),
    /** O Zelo inteiro está sendo reiniciado — o painel volta sozinho. */
    reiniciando: z.boolean(),
    /**
     * O Zelo subiu pelo atalho e está **esperando a escolha do perfil**: só a
     * API e o painel estão no ar. A primeira tela é a verificação da máquina;
     * escolhido o perfil, o resto sobe com ele.
     */
    aguardando: z.boolean().optional(),
    /**
     * O Ollama desta máquina, conferido junto com a avaliação: no ar ou não,
     * e os modelos baixados. `null` antes da primeira conferência.
     */
    ollama: z
      .object({
        responde: z.boolean(),
        modelos: z.array(z.string()),
        /** O modelo que o perfil `ultra` usa (o `OLLAMA_MODELO` do `.env`). */
        modeloDoUltra: z.string(),
      })
      .nullable()
      .optional(),
  }),
  z.object({ tipo: z.literal('falha'), mensagem: z.string() }),
])

export const PedidoDaMaquinaSchema = z.discriminatedUnion('tipo', [
  /**
   * O botão "avaliar esta máquina" — ou a máquina de cliente que ela emula.
   * `reler`: lê o hardware de novo em vez de usar o da primeira leitura.
   */
  z.object({
    tipo: z.literal('avaliar'),
    emulada: MaquinaEmuladaSchema.nullable().default(null),
    reler: z.boolean().default(false),
  }),
  /**
   * Grava o perfil. O `pnpm dev` vigia o arquivo e reinicia câmera, voz e API
   * com ele — o efeito aparece em segundos, sem reiniciar nada à mão.
   */
  /** O botão "reiniciar o Zelo": derruba o `pnpm dev` e abre outro. */
  z.object({ tipo: z.literal('reiniciar') }),
  z.object({
    tipo: z.literal('escolher'),
    perfil: PerfilDeMaquinaSchema,
    emulada: MaquinaEmuladaSchema.nullable().default(null),
    video: VideoNaSchema.default('auto'),
  }),
])

export type PerfilDeMaquina = z.infer<typeof PerfilDeMaquinaSchema>
export type MaquinaEmulada = z.infer<typeof MaquinaEmuladaSchema>
export type VideoNa = z.infer<typeof VideoNaSchema>
export type LimitesDoPerfil = z.infer<typeof LimitesDoPerfilSchema>
export type AvaliacaoDaMaquina = z.infer<typeof AvaliacaoDaMaquinaSchema>
export type PerfilGravado = z.infer<typeof PerfilGravadoSchema>
export type EventoDaMaquina = z.infer<typeof EventoDaMaquinaSchema>
export type PedidoDaMaquina = z.infer<typeof PedidoDaMaquinaSchema>

/**
 * A central de alarme do lugar — socket `/alarme` (2026-10-07).
 *
 * Um evento só, o estado inteiro, para todo painel aberto: quem arma pelo PC
 * vê o celular mudar junto. **Sem consulta periódica**: a central é lida
 * quando um painel abre e depois de cada comando, e mais nada.
 */
export const EventoDoAlarmeSchema = z.object({
  tipo: z.literal('estado'),
  /**
   * O que a **central** disse por último. `null`: ainda não respondeu. O
   * painel nunca mostra "armado" sem a central ter dito.
   */
  situacao: z.enum(['armado', 'desarmado']).nullable(),
  /**
   * O pedido em curso: o painel mostra o carregando até a central responder.
   * `ler` é só a leitura do estado.
   */
  aguardando: z.enum(['armar', 'desarmar', 'ler']).nullable(),
  /**
   * Os setores anulados, com ela armada: estavam abertos na hora de armar, e
   * o armar forçado os tirou da proteção até o próximo desarme. O painel diz
   * quais são — armado com setor de fora não é o mesmo que armado.
   */
  setoresAnulados: z.array(z.number().int()).default([]),
  /** Quando a central respondeu pela última vez (ISO). */
  lidaEm: z.string().nullable(),
  /** Por que o último pedido não deu certo, em frase para o dono. */
  falha: z.string().nullable(),
})

export const PedidoDoAlarmeSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('armar') }),
  z.object({ tipo: z.literal('desarmar') }),
  /** Ler a central de novo — o botão "atualizar" e a volta à aba. */
  z.object({ tipo: z.literal('atualizar') }),
])

export type EventoDoAlarme = z.infer<typeof EventoDoAlarmeSchema>
export type PedidoDoAlarme = z.infer<typeof PedidoDoAlarmeSchema>
