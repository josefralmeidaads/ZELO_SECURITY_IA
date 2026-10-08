/**
 * O quadro da câmera no navegador: o formato que chega pelo socket, as caixas
 * de pessoa e de veículo desenhadas por cima e o codec lido do próprio vídeo.
 *
 * Saiu do `Camera.tsx` em 2026-10-05, quando o mosaico (`Mosaico.tsx`) passou
 * a desenhar o mesmo quadro em vários azulejos: uma tela só e várias pequenas
 * leem a mesma mensagem e marcam as mesmas caixas.
 */

export const QUADRO_CHAVE = 0x01
export const AUDIO = 0x02

/** O azul do overlay — o mesmo da foto que vai pelo WhatsApp. */
export const AZUL = '#2563eb'

/**
 * O verde do nome: a caixa azul diz que é **uma pessoa** (YOLO); o rótulo
 * verde diz **quem** (o reconhecimento). Cores diferentes porque são certezas
 * de origens diferentes.
 */
export const VERDE = '#16a34a'

/** A zona da porta: âmbar, para não se confundir com a caixa de pessoa. */
export const AMBAR = '#f59e0b'

/** A zona de invasão: vermelha — é a da sirene. */
export const VERMELHO = '#dc2626'

/** A zona de ignorar (spec E3.6): cinza — o que fica dentro não conta. */
export const CINZA = '#9ca3af'

export interface EstadoDaCamera {
  tipo?: 'estado'
  fase: string
  mensagem?: string
  decodificador?: string | null
  codificador?: string | null
  modelo?: string | null
  resolucao?: string | null
  fps?: number
  inferenciaMs?: number
  /** Detecções por segundo de verdade, nos últimos 3 s — o perfil à vista. */
  deteccoesPorSegundo?: number
  /** Onde o YOLO roda: `placa` ou `processador`. */
  yoloNa?: string | null
  /** Quadros/s do vídeo para quem assiste; 0 = todos os da câmera. */
  fpsDoVideo?: number
  /** A detecção vem do vídeo secundário do DVR (perfil `essencial`). */
  deteccaoPeloSecundario?: boolean
  /** O tamanho da imagem que o YOLO vê, quando é a do secundário. */
  resolucaoDaDeteccao?: string | null
  seguindo?: boolean
  /** O chão da porta, em pontos de 0 a 1 — ou nada. */
  zonaDaPorta?: number[][] | null
  /** A zona de invasão — a sirene. */
  zonaDeInvasao?: number[][] | null
  /** A zona de ignorar: o que fica quase inteiro dentro dela não conta. */
  zonaDeIgnorar?: number[][] | null
  /** A câmera está onde a zona foi desenhada? `null`: ainda sem referência. */
  zonaNoLugar?: boolean | null
  /** Quanto a cena andou desde o desenho, de 0 a 1 — a zona acompanha. */
  zonaDeslocamento?: number[]
  vigiaPessoas?: boolean
  vigiaVeiculos?: boolean
  /** O OCR da placa: `null` antes do primeiro veículo. */
  leitorDePlacas?: 'pronto' | 'erro' | null
}

export type TipoDeVeiculo = 'carro' | 'moto' | 'veiculo'

export const ROTULO_DO_VEICULO: Record<TipoDeVeiculo, string> = {
  carro: 'Carro',
  moto: 'Moto',
  veiculo: 'Veículo',
}

export type EventoDaCamera =
  | (EstadoDaCamera & { tipo: 'estado' })
  | { tipo: 'pessoa'; confianca: number }
  | { tipo: 'pessoa_saiu'; duracaoS: number }
  | { tipo: 'seguindo'; ligado: boolean; motivo?: string }

/**
 * Coordenadas de 0 a 1; `c` é a confiança do YOLO. `n` e `s` só existem
 * quando a API reconheceu a pessoa desta trilha: o nome e a semelhança.
 */
export interface PessoaVista {
  x: number
  y: number
  w: number
  h: number
  c: number
  id: number | null
  n?: string
  s?: number
  /** Veículo: o tipo. Ausente, é pessoa. */
  k?: TipoDeVeiculo
  /** Veículo: a placa lida com certeza — com ela, o veículo está identificado. */
  p?: string
  /** Veículo: marca e modelo da consulta, ano, cor. */
  m?: string
  a?: string
  o?: string
  /** Veículo: situação, só quando uma fonte disse. */
  r?: 'regular' | 'irregular'
}

export interface Cores {
  fonte: string
}

/** O canvas não lê `var(--...)`: a fonte do tema é resolvida uma vez. */
export function lerCores(): Cores {
  const raiz = getComputedStyle(document.documentElement)
  return { fonte: raiz.getPropertyValue('--font-sans').trim() || 'sans-serif' }
}

export function desenharPessoas(
  contexto: CanvasRenderingContext2D,
  pessoas: readonly PessoaVista[],
  largura: number,
  altura: number,
  cores: Cores,
): void {
  // Tudo proporcional à imagem: a 1080p um traço de 2px some quando o canvas
  // é reduzido para caber na camada.
  const escala = altura / 540
  contexto.lineWidth = 2.5 * escala
  const tamanho = Math.round(17 * escala)
  contexto.font = `600 ${String(tamanho)}px ${cores.fonte}`
  contexto.textBaseline = 'top'

  for (const pessoa of pessoas) {
    if (pessoa.k !== undefined) {
      desenharVeiculo(contexto, pessoa, pessoa.k, largura, altura, escala)
      contexto.font = `600 ${String(tamanho)}px ${cores.fonte}`
      contexto.lineWidth = 2.5 * escala
      continue
    }
    const x = pessoa.x * largura
    const y = pessoa.y * altura
    const w = pessoa.w * largura
    const h = pessoa.h * altura

    contexto.strokeStyle = AZUL
    contexto.strokeRect(x, y, w, h)

    const rotulo = `Pessoa ${String(Math.round(pessoa.c * 100))}%`
    const margem = 5 * escala
    const alturaDoRotulo = tamanho + margem * 2
    const larguraDoRotulo = contexto.measureText(rotulo).width + margem * 2
    // Acima da caixa; dentro dela quando a pessoa encosta no topo do quadro.
    const topo = y - alturaDoRotulo >= 0 ? y - alturaDoRotulo : y
    // Preso dentro da imagem: quem está na borda direita teria o rótulo cortado.
    const esquerda = Math.max(
      0,
      Math.min(x - contexto.lineWidth / 2, largura - larguraDoRotulo),
    )

    contexto.fillStyle = AZUL
    contexto.fillRect(esquerda, topo, larguraDoRotulo, alturaDoRotulo)
    contexto.fillStyle = '#ffffff'
    contexto.fillText(rotulo, esquerda + margem, topo + margem)

    if (pessoa.n !== undefined) {
      // Embaixo da caixa, nos pés: em cima já está o "Pessoa NN%".
      const nome = `${pessoa.n} ${String(Math.round((pessoa.s ?? 0) * 100))}%`
      const larguraDoNome = contexto.measureText(nome).width + margem * 2
      const baixo = Math.min(y + h, altura - alturaDoRotulo)
      const esquerdaDoNome = Math.max(
        0,
        Math.min(x - contexto.lineWidth / 2, largura - larguraDoNome),
      )
      contexto.fillStyle = VERDE
      contexto.fillRect(esquerdaDoNome, baixo, larguraDoNome, alturaDoRotulo)
      contexto.fillStyle = '#ffffff'
      contexto.fillText(nome, esquerdaDoNome + margem, baixo + margem)
    }
  }
}

/**
 * O veículo, pedido do Jose em 2026-10-02: caixa **branca** enquanto a placa
 * não foi lida com certeza, **verde** quando foi — e, identificado, um cartão
 * com tipo e placa, o nome que o dono deu, modelo e ano, cor e a situação.
 *
 * A situação é verde ("regular") ou vermelha ("irregular") só quando uma
 * fonte disse; a consulta gratuita não diz, e aí ela aparece em âmbar como
 * "situação não consultada" — nunca verde por omissão.
 */
export function desenharVeiculo(
  contexto: CanvasRenderingContext2D,
  veiculo: PessoaVista,
  tipo: TipoDeVeiculo,
  largura: number,
  altura: number,
  escala: number,
): void {
  const x = veiculo.x * largura
  const y = veiculo.y * altura
  const w = veiculo.w * largura
  const h = veiculo.h * altura
  const identificado = veiculo.p !== undefined
  const cor = identificado ? VERDE : '#ffffff'
  const corDoTexto = identificado ? '#ffffff' : '#111827'

  contexto.lineWidth = (identificado ? 3.5 : 2.5) * escala
  contexto.strokeStyle = cor
  contexto.strokeRect(x, y, w, h)

  // Em cima: "Carro 98%", ou "Carro · HEO2C84" quando identificado.
  const tamanho = Math.round(17 * escala)
  contexto.font = `700 ${String(tamanho)}px ${lerCores().fonte}`
  const margem = 5 * escala
  const topoDoTitulo = identificado
    ? `${ROTULO_DO_VEICULO[tipo]} · ${veiculo.p ?? ''}`
    : `${ROTULO_DO_VEICULO[tipo]} ${String(Math.round(veiculo.c * 100))}%`
  const alturaDoRotulo = tamanho + margem * 2
  const larguraDoRotulo = contexto.measureText(topoDoTitulo).width + margem * 2
  const topo = y - alturaDoRotulo >= 0 ? y - alturaDoRotulo : y
  const esquerda = Math.max(
    0,
    Math.min(x - contexto.lineWidth / 2, largura - larguraDoRotulo),
  )
  contexto.fillStyle = cor
  contexto.fillRect(esquerda, topo, larguraDoRotulo, alturaDoRotulo)
  contexto.fillStyle = corDoTexto
  contexto.fillText(topoDoTitulo, esquerda + margem, topo + margem)
  if (!identificado) return

  // O cartão, dentro da caixa, no canto de baixo: nome, modelo e ano, cor,
  // situação. Fundo escuro para ler sobre qualquer lataria.
  const linhas: { texto: string; cor: string; negrito?: boolean }[] = []
  if (veiculo.n !== undefined) {
    linhas.push({ texto: veiculo.n, cor: '#ffffff', negrito: true })
  }
  const modelo = [veiculo.m, veiculo.a].filter(Boolean).join(' · ')
  if (modelo !== '') linhas.push({ texto: modelo, cor: '#e5e7eb' })
  if (veiculo.o !== undefined) {
    linhas.push({ texto: `cor ${veiculo.o}`, cor: '#e5e7eb' })
  }
  linhas.push(
    veiculo.r === 'regular'
      ? { texto: '● Regular', cor: '#4ade80', negrito: true }
      : veiculo.r === 'irregular'
        ? { texto: '● Irregular', cor: '#f87171', negrito: true }
        : { texto: '● situação não consultada', cor: AMBAR },
  )

  const tamanhoDoCartao = Math.round(15 * escala)
  const entrelinha = tamanhoDoCartao * 1.35
  const fonte = lerCores().fonte
  let maior = 0
  for (const linha of linhas) {
    contexto.font = `${linha.negrito === true ? '700' : '500'} ${String(tamanhoDoCartao)}px ${fonte}`
    maior = Math.max(maior, contexto.measureText(linha.texto).width)
  }
  const larguraDoCartao = maior + margem * 4
  const alturaDoCartao = linhas.length * entrelinha + margem * 2
  const cartaoX = Math.max(
    0,
    Math.min(x + contexto.lineWidth, largura - larguraDoCartao),
  )
  const cartaoY = Math.min(
    altura - alturaDoCartao,
    Math.max(0, y + h - alturaDoCartao - contexto.lineWidth),
  )
  contexto.fillStyle = 'rgba(3, 7, 18, 0.78)'
  contexto.fillRect(cartaoX, cartaoY, larguraDoCartao, alturaDoCartao)
  contexto.fillStyle = cor
  contexto.fillRect(cartaoX, cartaoY, 4 * escala, alturaDoCartao)
  linhas.forEach((linha, indice) => {
    contexto.font = `${linha.negrito === true ? '700' : '500'} ${String(tamanhoDoCartao)}px ${fonte}`
    contexto.fillStyle = linha.cor
    contexto.fillText(
      linha.texto,
      cartaoX + margem * 2.5,
      cartaoY + margem + indice * entrelinha,
    )
  })
}

/**
 * O `codec` que o `VideoDecoder` pede, lido do SPS do próprio quadro-chave.
 *
 * Lido em vez de fixo: o perfil e o nível dependem do codificador que a ponte
 * conseguiu abrir (NVENC, QSV, AMF ou, em último caso, x264).
 */
export function codecDoSps(h264: Uint8Array): string | undefined {
  for (let i = 0; i + 7 < h264.length; i++) {
    const inicio =
      h264[i] === 0 && h264[i + 1] === 0 && h264[i + 2] === 1
        ? i + 3
        : undefined
    if (inicio === undefined) continue
    if (((h264[inicio] ?? 0) & 0x1f) !== 7) continue
    const hex = (valor: number | undefined): string =>
      (valor ?? 0).toString(16).padStart(2, '0')
    return `avc1.${hex(h264[inicio + 1])}${hex(h264[inicio + 2])}${hex(h264[inicio + 3])}`
  }
  return undefined
}
