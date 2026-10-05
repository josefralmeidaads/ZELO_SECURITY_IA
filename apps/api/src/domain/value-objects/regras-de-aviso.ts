/**
 * Como o Zelo avisa — quantas vezes, com que intervalo, com que atraso e com
 * que palavras. Pedido do Jose em 2026-10-05: instalar o Zelo num cliente e
 * deixar cada um ajustar os avisos, em vez de valer o que foi escrito para a
 * casa dele.
 *
 * **O padrão é o Zelo de sempre.** Os números de `REGRAS_PADRAO` são os que
 * estavam fixos no código, cada um medido num vídeo de erro; sem nada
 * gravado, nenhum aviso muda. E texto nenhum personalizado quer dizer a frase
 * de sempre, com toda a concordância que ela tem (nome, gênero, "pela roupa").
 */
export interface RegrasDeAviso {
  readonly pessoa: {
    /** Segundos até dizer de novo o nome de quem foi reconhecido pelo rosto. */
    readonly intervaloS: number
    /** O mesmo, quando o reconhecimento é só pela roupa. */
    readonly intervaloPelaRoupaS: number
    /** Avisos da mesma pessoa identificada dentro da janela. 0 = sem limite. */
    readonly maximo: number
    /** Avisos de pessoa sem nome, por câmera, dentro da janela. 0 = sem limite. */
    readonly maximoSemNome: number
    /** A janela dos dois máximos, em minutos. */
    readonly janelaMin: number
    /** Segundos de espera antes de falar e de notificar. 0 = na hora. */
    readonly atrasoS: number
  }
  readonly veiculo: {
    /** Avisos do mesmo veículo (pela placa) dentro da janela. 0 = sem limite. */
    readonly maximo: number
    readonly janelaMin: number
    readonly atrasoS: number
    /** O veículo já identificado pela placa é anunciado de novo ao voltar. */
    readonly repetirIdentificado: boolean
    /** Repetindo: só depois de tantos minutos da última vez. 0 = sempre. */
    readonly intervaloDoIdentificadoMin: number
  }
  readonly porta: {
    /** Segundos entre chegar à porta e a campainha. 0 = imediato. */
    readonly atrasoS: number
  }
  readonly invasao: {
    /** Segundos entre pisar na zona e a sirene. 0 = imediato. */
    readonly atrasoS: number
  }
  /** Os textos que o dono reescreveu. Chave ausente: o texto de sempre. */
  readonly textos: Readonly<Partial<Record<ChaveDeModelo, string>>>
}

export const REGRAS_PADRAO: RegrasDeAviso = {
  pessoa: {
    // O rastreador troca o id de quem fica meio encoberto pela grade, e cada
    // trilha nova seria anunciada — 8 s foi o que calou isso (2026-10-01).
    intervaloS: 8,
    intervaloPelaRoupaS: 60,
    maximo: 0,
    maximoSemNome: 0,
    janelaMin: 60,
    atrasoS: 0,
  },
  veiculo: {
    maximo: 0,
    janelaMin: 60,
    atrasoS: 0,
    repetirIdentificado: true,
    intervaloDoIdentificadoMin: 0,
  },
  // Porteiro que demora não serve: a campainha toca na hora (2026-10-01).
  porta: { atrasoS: 0 },
  invasao: { atrasoS: 0 },
  textos: {},
}

/** Até onde cada número vai — o que a tela aceita e o que a API guarda. */
export const FAIXAS = {
  intervaloS: [1, 3_600],
  intervaloPelaRoupaS: [5, 3_600],
  maximo: [0, 100],
  janelaMin: [1, 1_440],
  atrasoS: [0, 60],
  intervaloDoIdentificadoMin: [0, 1_440],
} as const

/** O tamanho máximo de um texto personalizado. */
export const TAMANHO_DO_TEXTO = 300

/** Por onde o texto sai: falado (Zelo e Alexa) ou escrito (push e WhatsApp). */
export type CanalDoModelo = 'fala' | 'titulo' | 'texto'

export interface ModeloDeAviso {
  readonly chave: ChaveDeModelo
  /** O aviso a que pertence, como a tela o chama. */
  readonly grupo: string
  readonly canal: CanalDoModelo
  /** O texto de sempre, na forma de modelo — o que a tela mostra preenchido. */
  readonly padrao: string
  /** As variáveis que este texto pode usar, com um exemplo de cada. */
  readonly variaveis: readonly { nome: string; exemplo: string }[]
}

const DA_CAMERA = { nome: 'da_camera', exemplo: 'da entrada' }
const PELA_ROUPA = {
  nome: 'pela_roupa',
  exemplo: ', pela roupa (ou nada, quando é pelo rosto)',
}
const HORA = { nome: 'hora', exemplo: '10:32' }
const DURACAO = { nome: 'duracao', exemplo: 'dois minutos' }
const CHEGADA = {
  nome: 'chegada',
  exemplo: ' Chegou às 10:32. (ou nada, sem a hora)',
}

const DA_PESSOA = [
  { nome: 'quem', exemplo: 'pessoa José identificado' },
  { nome: 'nome', exemplo: 'José' },
  DA_CAMERA,
  PELA_ROUPA,
  HORA,
  { nome: 'confianca', exemplo: '91%' },
  { nome: 'descricao', exemplo: 'José, pelo rosto (93% de semelhança)' },
]
const DA_SAIDA_DA_PESSOA = [
  { nome: 'quem', exemplo: 'pessoa José' },
  { nome: 'nome', exemplo: 'José' },
  DURACAO,
  { nome: 'de_onde', exemplo: 'da câmera da entrada' },
  CHEGADA,
]
const DA_PORTA = [
  { nome: 'quem', exemplo: 'José' },
  { nome: 'na_entrada', exemplo: 'na entrada do quintal' },
  PELA_ROUPA,
  HORA,
]
const DA_INVASAO = [
  { nome: 'quem', exemplo: 'pessoa identificada' },
  { nome: 'a_camera', exemplo: 'o quintal' },
  { nome: 'na_camera', exemplo: 'no quintal' },
  PELA_ROUPA,
  HORA,
]
const DO_VEICULO = [
  { nome: 'quem', exemplo: 'um carro (ou o nome que você deu: Palio do José)' },
  { nome: 'veiculo', exemplo: 'carro' },
  { nome: 'placa', exemplo: 'HEO2C84 (soletrada, quando é falada)' },
  { nome: 'cor', exemplo: ', cor cinza (ou nada)' },
  { nome: 'modelo', exemplo: 'Fiat Palio ELX Flex 2008' },
  DA_CAMERA,
  HORA,
  { nome: 'descricao', exemplo: 'Carro Fiat Palio, cinza, placa HEO2C84' },
]
const DA_SAIDA_DO_VEICULO = [
  { nome: 'quem', exemplo: 'o carro de placa HEO2C84' },
  DURACAO,
  DA_CAMERA,
  CHEGADA,
]

/**
 * Os textos que o dono pode reescrever. O `padrao` é a frase de sempre no
 * caso mais comum: a de verdade muda com a situação (com ou sem nome, pelo
 * rosto ou pela roupa, carro novo ou já visto), e o texto reescrito vale para
 * todas elas — as variáveis é que levam a diferença.
 *
 * Variável com a primeira letra maiúscula (`{Quem}`) sai com a primeira letra
 * maiúscula: para começo de frase.
 */
export const MODELOS_DE_AVISO = [
  {
    chave: 'pessoa.fala',
    grupo: 'Pessoa na câmera',
    canal: 'fala',
    padrao: 'Senhor, {quem} na câmera {da_camera}{pela_roupa}.',
    variaveis: DA_PESSOA,
  },
  {
    chave: 'pessoa.titulo',
    grupo: 'Pessoa na câmera',
    canal: 'titulo',
    padrao: '{nome} na câmera {da_camera}',
    variaveis: DA_PESSOA,
  },
  {
    chave: 'pessoa.texto',
    grupo: 'Pessoa na câmera',
    canal: 'texto',
    padrao: '{descricao} às {hora} · {confianca} de confiança.',
    variaveis: DA_PESSOA,
  },
  {
    chave: 'pessoa.saida.fala',
    grupo: 'Pessoa saiu',
    canal: 'fala',
    padrao: 'Senhor, {quem} permaneceu por {duracao} e saiu {de_onde}.',
    variaveis: DA_SAIDA_DA_PESSOA,
  },
  {
    chave: 'pessoa.saida.titulo',
    grupo: 'Pessoa saiu',
    canal: 'titulo',
    padrao: '{nome} saiu {de_onde}',
    variaveis: DA_SAIDA_DA_PESSOA,
  },
  {
    chave: 'pessoa.saida.texto',
    grupo: 'Pessoa saiu',
    canal: 'texto',
    padrao: 'Permaneceu {duracao} e saiu {de_onde}.{chegada}',
    variaveis: DA_SAIDA_DA_PESSOA,
  },
  {
    chave: 'porta.fala',
    grupo: 'Campainha da porta',
    canal: 'fala',
    padrao: 'Senhor, {quem} está {na_entrada}{pela_roupa}.',
    variaveis: DA_PORTA,
  },
  {
    chave: 'porta.titulo',
    grupo: 'Campainha da porta',
    canal: 'titulo',
    padrao: '🔔 {Quem} está {na_entrada}',
    variaveis: DA_PORTA,
  },
  {
    chave: 'porta.texto',
    grupo: 'Campainha da porta',
    canal: 'texto',
    padrao: '{Quem} está {na_entrada} às {hora}.',
    variaveis: DA_PORTA,
  },
  {
    chave: 'invasao.fala',
    grupo: 'Zona de invasão',
    canal: 'fala',
    padrao: 'Senhor, {quem} está invadindo {a_camera}{pela_roupa}.',
    variaveis: DA_INVASAO,
  },
  {
    chave: 'invasao.titulo',
    grupo: 'Zona de invasão',
    canal: 'titulo',
    padrao: '🚨 Invasão {na_camera}',
    variaveis: DA_INVASAO,
  },
  {
    chave: 'invasao.texto',
    grupo: 'Zona de invasão',
    canal: 'texto',
    padrao: '{Quem} às {hora}.',
    variaveis: DA_INVASAO,
  },
  {
    chave: 'veiculo.fala',
    grupo: 'Veículo na câmera',
    canal: 'fala',
    padrao:
      'Senhor, {quem} foi identificado passando na câmera {da_camera}, placa {placa}{cor}.',
    variaveis: DO_VEICULO,
  },
  {
    chave: 'veiculo.titulo',
    grupo: 'Veículo na câmera',
    canal: 'titulo',
    padrao: '🚗 {Quem} na câmera {da_camera}',
    variaveis: DO_VEICULO,
  },
  {
    chave: 'veiculo.texto',
    grupo: 'Veículo na câmera',
    canal: 'texto',
    padrao: '{descricao} às {hora}.',
    variaveis: DO_VEICULO,
  },
  {
    chave: 'veiculo.saida.fala',
    grupo: 'Veículo saiu',
    canal: 'fala',
    padrao: 'Senhor, {quem} permaneceu por {duracao} na câmera {da_camera}.',
    variaveis: DA_SAIDA_DO_VEICULO,
  },
  {
    chave: 'veiculo.saida.titulo',
    grupo: 'Veículo saiu',
    canal: 'titulo',
    padrao: '{Quem} saiu da câmera {da_camera}',
    variaveis: DA_SAIDA_DO_VEICULO,
  },
  {
    chave: 'veiculo.saida.texto',
    grupo: 'Veículo saiu',
    canal: 'texto',
    padrao: 'Permaneceu {duracao} na câmera {da_camera}.{chegada}',
    variaveis: DA_SAIDA_DO_VEICULO,
  },
] as const satisfies readonly {
  chave: string
  grupo: string
  canal: CanalDoModelo
  padrao: string
  variaveis: readonly { nome: string; exemplo: string }[]
}[]

export type ChaveDeModelo = (typeof MODELOS_DE_AVISO)[number]['chave']

const CHAVES = new Set<string>(MODELOS_DE_AVISO.map((modelo) => modelo.chave))

export function ehChaveDeModelo(chave: string): chave is ChaveDeModelo {
  return CHAVES.has(chave)
}

function entre(valor: unknown, [minimo, maximo]: readonly [number, number]) {
  return (padrao: number): number =>
    typeof valor === 'number' && Number.isFinite(valor)
      ? Math.min(maximo, Math.max(minimo, Math.round(valor)))
      : padrao
}

/**
 * As regras como podem ser usadas: cada número dentro da faixa, cada texto
 * com o tamanho certo, e o que falta com o padrão. O que vem do disco ou do
 * painel passa por aqui — nunca chega um intervalo de zero ao aviso.
 */
export function normalizarRegras(dadas: unknown): RegrasDeAviso {
  const objeto = (valor: unknown): Record<string, unknown> =>
    typeof valor === 'object' && valor !== null
      ? (valor as Record<string, unknown>)
      : {}
  const raiz = objeto(dadas)
  const pessoa = objeto(raiz['pessoa'])
  const veiculo = objeto(raiz['veiculo'])
  const porta = objeto(raiz['porta'])
  const invasao = objeto(raiz['invasao'])
  const padrao = REGRAS_PADRAO

  const textos: Partial<Record<ChaveDeModelo, string>> = {}
  for (const [chave, valor] of Object.entries(objeto(raiz['textos']))) {
    if (!ehChaveDeModelo(chave) || typeof valor !== 'string') continue
    const limpo = limparTexto(valor)
    const modelo = MODELOS_DE_AVISO.find((item) => item.chave === chave)
    // Igual ao de sempre (ou vazio) é não ter mexido: a frase volta a ser a
    // de sempre, com a concordância toda.
    if (limpo === '' || limpo === modelo?.padrao) continue
    textos[chave] = limpo
  }

  return {
    pessoa: {
      intervaloS: entre(
        pessoa['intervaloS'],
        FAIXAS.intervaloS,
      )(padrao.pessoa.intervaloS),
      intervaloPelaRoupaS: entre(
        pessoa['intervaloPelaRoupaS'],
        FAIXAS.intervaloPelaRoupaS,
      )(padrao.pessoa.intervaloPelaRoupaS),
      maximo: entre(pessoa['maximo'], FAIXAS.maximo)(padrao.pessoa.maximo),
      maximoSemNome: entre(
        pessoa['maximoSemNome'],
        FAIXAS.maximo,
      )(padrao.pessoa.maximoSemNome),
      janelaMin: entre(
        pessoa['janelaMin'],
        FAIXAS.janelaMin,
      )(padrao.pessoa.janelaMin),
      atrasoS: entre(pessoa['atrasoS'], FAIXAS.atrasoS)(padrao.pessoa.atrasoS),
    },
    veiculo: {
      maximo: entre(veiculo['maximo'], FAIXAS.maximo)(padrao.veiculo.maximo),
      janelaMin: entre(
        veiculo['janelaMin'],
        FAIXAS.janelaMin,
      )(padrao.veiculo.janelaMin),
      atrasoS: entre(
        veiculo['atrasoS'],
        FAIXAS.atrasoS,
      )(padrao.veiculo.atrasoS),
      repetirIdentificado:
        typeof veiculo['repetirIdentificado'] === 'boolean'
          ? veiculo['repetirIdentificado']
          : padrao.veiculo.repetirIdentificado,
      intervaloDoIdentificadoMin: entre(
        veiculo['intervaloDoIdentificadoMin'],
        FAIXAS.intervaloDoIdentificadoMin,
      )(padrao.veiculo.intervaloDoIdentificadoMin),
    },
    porta: {
      atrasoS: entre(porta['atrasoS'], FAIXAS.atrasoS)(padrao.porta.atrasoS),
    },
    invasao: {
      atrasoS: entre(
        invasao['atrasoS'],
        FAIXAS.atrasoS,
      )(padrao.invasao.atrasoS),
    },
    textos,
  }
}

/** Sem quebra de linha nem caractere de controle, e no tamanho. */
function limparTexto(texto: string): string {
  return texto
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, TAMANHO_DO_TEXTO)
}

/**
 * O modelo com as variáveis trocadas. `{Quem}` (maiúscula) é o `{quem}` com a
 * primeira letra maiúscula. Variável que não existe fica como foi escrita —
 * o dono vê o erro no aviso, e a tela o aponta antes.
 */
export function preencher(
  modelo: string,
  variaveis: Readonly<Record<string, string>>,
): string {
  return modelo
    .replace(/\{(\w+)\}/g, (inteiro, nome: string) => {
      const direto = variaveis[nome]
      if (direto !== undefined) return direto
      const minusculo = variaveis[nome.charAt(0).toLowerCase() + nome.slice(1)]
      if (
        minusculo === undefined ||
        nome.charAt(0) === nome.charAt(0).toLowerCase()
      ) {
        return inteiro
      }
      return minusculo.charAt(0).toUpperCase() + minusculo.slice(1)
    })
    .replace(/ {2,}/g, ' ')
    .trim()
}

/**
 * O texto de um aviso: o que o dono reescreveu, com as variáveis desta
 * situação — ou, sem nada reescrito, o texto de sempre (`padrao`).
 */
export function textoDoAviso(
  regras: RegrasDeAviso,
  chave: ChaveDeModelo,
  variaveis: Readonly<Record<string, string>>,
  padrao: string,
): string {
  const proprio = regras.textos[chave]
  return proprio === undefined ? padrao : preencher(proprio, variaveis)
}

/** As variáveis que um texto usa e o modelo dele não oferece. */
export function variaveisDesconhecidas(
  chave: ChaveDeModelo,
  texto: string,
): string[] {
  const modelo = MODELOS_DE_AVISO.find((item) => item.chave === chave)
  const conhecidas = new Set<string>(
    (modelo?.variaveis ?? []).map((variavel) => variavel.nome),
  )
  const usadas = [...texto.matchAll(/\{(\w+)\}/g)].flatMap(([, nome]) =>
    nome === undefined ? [] : [nome],
  )
  return [
    ...new Set(
      usadas.filter(
        (nome) =>
          !conhecidas.has(nome) &&
          !conhecidas.has(nome.charAt(0).toLowerCase() + nome.slice(1)),
      ),
    ),
  ]
}
