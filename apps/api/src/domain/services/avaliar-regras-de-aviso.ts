import type { PerfilDeMaquina } from '../value-objects/perfil-de-maquina.js'
import {
  MODELOS_DE_AVISO,
  variaveisDesconhecidas,
  type ChaveDeModelo,
  type RegrasDeAviso,
} from '../value-objects/regras-de-aviso.js'

/**
 * O que uma regra de aviso pode custar — dito antes de o dono salvar.
 *
 * `aviso` é uma consequência que ele precisa saber; `risco` é configuração que
 * tende a dar atraso ou aviso perdido.
 */
export interface AlertaDeAviso {
  /** A regra de que fala: `pessoa.intervaloS`, `textos.porta.fala`… */
  readonly campo: string
  readonly nivel: 'aviso' | 'risco'
  readonly texto: string
}

export interface MaquinaDosAvisos {
  readonly perfil: PerfilDeMaquina | null
  /** O YOLO roda no processador (máquina sem placa de vídeo que sirva). */
  readonly yoloNoProcessador: boolean
}

/*
 * Os números abaixo são medidos, e é por isso que a tela pode afirmar:
 *
 * - a frase de aviso tem ~4 s de fala (`docs/teste-performance.md` §3);
 * - o Zelo descarta o aviso que esperou mais de 15 s na fila e guarda no
 *   máximo 4 (`voice/avisos.py`); a Alexa, 15 s com som e 10 s só a frase,
 *   também 4, uma fala por vez (`fila-da-alexa.ts`);
 * - a Amazon recusa comandos em rajada ("Rate exceeded", 2026-10-03);
 * - o Piper custa ~0,44 s de processador por frase num i3 (0,31 s emulado
 *   × 1,4), e sem placa esse processador é o do YOLO;
 * - a saída da pessoa é declarada de 2 a 5 s depois de ela sumir.
 */
const SEGUNDOS_DE_UMA_FRASE = 4
const VALIDADE_DA_FILA_S = 15
const FILA = 4
const CPU_POR_FRASE_SEM_PLACA_S = 0.44
/** Letras por segundo da fala do Zelo: ~60 letras nos 4 s da frase de aviso. */
const LETRAS_POR_SEGUNDO = 15
/** Quanto de um núcleo a voz pode tomar do YOLO antes de a tela reclamar. */
const NUCLEO_PARA_A_VOZ = 0.1

/**
 * Confere as regras contra o que o Zelo e a máquina aguentam.
 *
 * Pura: as regras e o perfil entram, as frases saem prontas para a tela.
 * Nada aqui impede de salvar — quem escolhe viu o motivo.
 */
export function avaliarRegrasDeAviso(
  regras: RegrasDeAviso,
  maquina: MaquinaDosAvisos,
): AlertaDeAviso[] {
  const alertas: AlertaDeAviso[] = []
  const { pessoa, veiculo, porta, invasao } = regras

  if (pessoa.intervaloS < SEGUNDOS_DE_UMA_FRASE + 1) {
    alertas.push({
      campo: 'pessoa.intervaloS',
      nivel: 'risco',
      texto: `Uma frase de aviso leva cerca de ${String(SEGUNDOS_DE_UMA_FRASE)} s para ser dita. Com ${String(pessoa.intervaloS)} s de intervalo elas se acumulam: o Zelo e a Alexa guardam até ${String(FILA)} na fila e descartam a que esperar mais de ${String(VALIDADE_DA_FILA_S)} s — o aviso some em vez de atrasar.`,
    })
  } else if (pessoa.intervaloS < 8) {
    alertas.push({
      campo: 'pessoa.intervaloS',
      nivel: 'aviso',
      texto:
        'Abaixo de 8 s o mesmo nome sai repetido: o rastreador troca o número de quem fica meio encoberto (a grade, outra pessoa), e cada troca vira um aviso. Na Alexa, falas em rajada já foram recusadas pela Amazon ("Rate exceeded").',
    })
  }
  if (pessoa.intervaloPelaRoupaS < 60) {
    alertas.push({
      campo: 'pessoa.intervaloPelaRoupaS',
      nivel: 'aviso',
      texto:
        'Pela roupa o Zelo reconhece de longe e de costas, a cada passo: abaixo de 1 minuto o nome volta enquanto a pessoa anda pela cena.',
    })
  }

  if (maquina.yoloNoProcessador) {
    // No pior caso — gente em cena o tempo todo — uma frase a cada intervalo.
    const porMinuto = 60 / pessoa.intervaloS
    const nucleo = (porMinuto * CPU_POR_FRASE_SEM_PLACA_S) / 60
    if (nucleo > NUCLEO_PARA_A_VOZ) {
      alertas.push({
        campo: 'pessoa.intervaloS',
        nivel: 'risco',
        texto: `Esta máquina detecta pelo processador (perfil ${maquina.perfil ?? 'sem placa'}). Com movimento contínuo, ${String(Math.round(porMinuto))} frases por minuto tomam ~${String(Math.round(nucleo * 100))}% de um núcleo que o YOLO está usando: as detecções caem e a campainha atrasa. Estimado pela bancada (0,44 s de processador por frase num i3).`,
      })
    }
  }

  for (const [campo, atraso, quem] of [
    ['pessoa.atrasoS', pessoa.atrasoS, 'da pessoa'],
    ['veiculo.atrasoS', veiculo.atrasoS, 'do veículo'],
  ] as const) {
    if (atraso > 5) {
      alertas.push({
        campo,
        nivel: 'aviso',
        texto: `O aviso ${quem} sai ${String(atraso)} s depois do fato. Quem passa rápido já saiu de cena quando ele chega — a saída é declarada de 2 a 5 s depois de a pessoa sumir, e também espera o mesmo tempo para não vir antes.`,
      })
    }
  }
  if (porta.atrasoS > 5) {
    alertas.push({
      campo: 'porta.atrasoS',
      nivel: 'risco',
      texto: `A campainha só toca ${String(porta.atrasoS)} s depois de a pessoa chegar à porta. Quem chega e entra em menos tempo já passou quando ela tocar — porteiro que demora não avisa.`,
    })
  } else if (porta.atrasoS > 0) {
    alertas.push({
      campo: 'porta.atrasoS',
      nivel: 'aviso',
      texto: `A campainha toca ${String(porta.atrasoS)} s depois de a pessoa chegar à porta, e não na hora.`,
    })
  }
  if (invasao.atrasoS > 5) {
    alertas.push({
      campo: 'invasao.atrasoS',
      nivel: 'risco',
      texto: `A sirene só toca ${String(invasao.atrasoS)} s depois de alguém pisar na zona de invasão. Quem entra e sai em menos tempo já foi embora quando ela tocar.`,
    })
  } else if (invasao.atrasoS > 0) {
    alertas.push({
      campo: 'invasao.atrasoS',
      nivel: 'aviso',
      texto: `A sirene toca ${String(invasao.atrasoS)} s depois de alguém pisar na zona de invasão, e não na hora.`,
    })
  }

  if (!veiculo.repetirIdentificado) {
    alertas.push({
      campo: 'veiculo.repetirIdentificado',
      nivel: 'aviso',
      texto:
        'Veículo já identificado pela placa passa calado dali em diante — sem fala, push nem WhatsApp, inclusive na saída. A foto, a placa no vídeo e a tela Veículos continuam.',
    })
  }
  for (const [campo, maximo, janela, quem] of [
    ['pessoa.maximo', pessoa.maximo, pessoa.janelaMin, 'da mesma pessoa'],
    [
      'pessoa.maximoSemNome',
      pessoa.maximoSemNome,
      pessoa.janelaMin,
      'de pessoas sem nome, por câmera,',
    ],
    ['veiculo.maximo', veiculo.maximo, veiculo.janelaMin, 'do mesmo veículo'],
  ] as const) {
    if (maximo > 0) {
      alertas.push({
        campo,
        nivel: 'aviso',
        texto: `Depois de ${String(maximo)} ${maximo === 1 ? 'aviso' : 'avisos'} ${quem} em ${String(janela)} min, os seguintes ficam calados até a janela andar. A campainha e a sirene não entram nessa conta: tocam sempre.`,
      })
    }
  }

  for (const [chave, texto] of Object.entries(regras.textos) as [
    ChaveDeModelo,
    string,
  ][]) {
    const campo = `textos.${chave}`
    const desconhecidas = variaveisDesconhecidas(chave, texto)
    if (desconhecidas.length > 0) {
      alertas.push({
        campo,
        nivel: 'risco',
        texto: `${desconhecidas.map((nome) => `{${nome}}`).join(', ')} não ${desconhecidas.length === 1 ? 'é variável' : 'são variáveis'} deste texto: ${desconhecidas.length === 1 ? 'sai escrita' : 'saem escritas'} assim mesmo no aviso.`,
      })
    }
    const modelo = MODELOS_DE_AVISO.find((item) => item.chave === chave)
    if (modelo?.canal === 'fala') {
      const segundos = Math.round(texto.length / LETRAS_POR_SEGUNDO)
      if (segundos > SEGUNDOS_DE_UMA_FRASE * 2) {
        alertas.push({
          campo,
          nivel: 'aviso',
          texto: `Frase longa: ~${String(segundos)} s para ser dita, o dobro da de sempre. As próximas esperam por ela, e a que esperar mais de ${String(VALIDADE_DA_FILA_S)} s é descartada.`,
        })
      }
      if (!/\{quem\}|\{nome\}/i.test(texto)) {
        alertas.push({
          campo,
          nivel: 'aviso',
          texto:
            'Esta frase não usa {quem} nem {nome}: vai soar igual para qualquer um.',
        })
      }
    }
  }

  return alertas
}
