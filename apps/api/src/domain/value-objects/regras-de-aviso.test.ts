import assert from 'node:assert/strict'
import { test } from 'node:test'

import { avaliarRegrasDeAviso } from '../services/avaliar-regras-de-aviso.js'
import { ContadorDeAvisos } from '../services/contador-de-avisos.js'
import {
  MODELOS_DE_AVISO,
  normalizarRegras,
  preencher,
  REGRAS_PADRAO,
  textoDoAviso,
  variaveisDesconhecidas,
} from './regras-de-aviso.js'

test('sem nada gravado, as regras são as de sempre', () => {
  assert.deepEqual(normalizarRegras(null), REGRAS_PADRAO)
  assert.deepEqual(normalizarRegras('lixo'), REGRAS_PADRAO)
  assert.deepEqual(normalizarRegras({ pessoa: 3 }), REGRAS_PADRAO)
})

test('cada número fica dentro da faixa — nunca chega intervalo zero ao aviso', () => {
  const regras = normalizarRegras({
    pessoa: { intervaloS: 0, maximo: 9_999, atrasoS: -4, janelaMin: 2.6 },
    veiculo: { repetirIdentificado: 'sim', intervaloDoIdentificadoMin: 30 },
    invasao: { atrasoS: 600 },
  })
  assert.equal(regras.pessoa.intervaloS, 1)
  assert.equal(regras.pessoa.maximo, 100)
  assert.equal(regras.pessoa.atrasoS, 0)
  assert.equal(regras.pessoa.janelaMin, 3)
  assert.equal(regras.pessoa.intervaloPelaRoupaS, 60) // o que falta, padrão
  assert.equal(regras.veiculo.repetirIdentificado, true) // não é booleano
  assert.equal(regras.veiculo.intervaloDoIdentificadoMin, 30)
  assert.equal(regras.invasao.atrasoS, 60)
})

test('texto igual ao de sempre, vazio ou de chave que não existe não é guardado', () => {
  const regras = normalizarRegras({
    textos: {
      'porta.fala': 'Senhor, {quem} está {na_entrada}{pela_roupa}.',
      'pessoa.fala': '   ',
      'invasao.fala': '  Alerta!\n{Quem}   invadiu.  ',
      'nao.existe': 'x',
      'veiculo.fala': 7,
    },
  })
  assert.deepEqual(regras.textos, { 'invasao.fala': 'Alerta! {Quem} invadiu.' })
  assert.equal(
    normalizarRegras({ textos: { 'porta.fala': 'a'.repeat(900) } }).textos[
      'porta.fala'
    ]?.length,
    300,
  )
})

test('preenche as variáveis; a de maiúscula começa a frase', () => {
  const variaveis = { quem: 'pessoa identificada', hora: '10:32', vazio: '' }
  assert.equal(
    preencher('{Quem} às {hora}{vazio}.', variaveis),
    'Pessoa identificada às 10:32.',
  )
  // O que não existe fica à vista, para o dono ver.
  assert.equal(
    preencher('{quem} {nada}', variaveis),
    'pessoa identificada {nada}',
  )
  assert.equal(preencher('a  {vazio}  b', variaveis), 'a b')
})

test('sem texto reescrito vale o de sempre, inteiro', () => {
  const variaveis = { quem: 'José' }
  assert.equal(
    textoDoAviso(REGRAS_PADRAO, 'porta.fala', variaveis, 'o de sempre'),
    'o de sempre',
  )
  const regras = normalizarRegras({ textos: { 'porta.fala': '{Quem} chegou' } })
  assert.equal(
    textoDoAviso(regras, 'porta.fala', variaveis, 'o de sempre'),
    'José chegou',
  )
})

test('o texto de sempre de cada modelo só usa variável que o modelo oferece', () => {
  for (const modelo of MODELOS_DE_AVISO) {
    assert.deepEqual(
      variaveisDesconhecidas(modelo.chave, modelo.padrao),
      [],
      modelo.chave,
    )
  }
  assert.deepEqual(
    variaveisDesconhecidas('porta.fala', '{Quem} na {porta} às {horas}'),
    ['porta', 'horas'],
  )
})

test('o contador: máximo por janela, e zero é sem limite', () => {
  const contador = new ContadorDeAvisos()
  const hora = 60 * 60_000
  assert.equal(contador.gastar('josé', 0, 2, hora), true)
  assert.equal(contador.gastar('josé', 1_000, 2, hora), true)
  assert.equal(contador.gastar('josé', 2_000, 2, hora), false)
  // Outra pessoa tem a própria conta.
  assert.equal(contador.gastar('bruno', 2_000, 2, hora), true)
  // A janela anda: o primeiro saiu dela.
  assert.equal(contador.gastar('josé', hora + 500, 2, hora), true)
  for (let vez = 0; vez < 50; vez += 1) {
    assert.equal(contador.gastar('qualquer', vez, 0, hora), true)
  }
})

const COM_PLACA = { perfil: 'ultra', yoloNoProcessador: false } as const
const SEM_PLACA = { perfil: 'baixo', yoloNoProcessador: true } as const

test('as regras de sempre não têm alerta nenhum, em máquina nenhuma', () => {
  assert.deepEqual(avaliarRegrasDeAviso(REGRAS_PADRAO, COM_PLACA), [])
  assert.deepEqual(avaliarRegrasDeAviso(REGRAS_PADRAO, SEM_PLACA), [])
})

test('intervalo curto: repete o nome; mais curto que a frase, perde aviso', () => {
  const de = (intervaloS: number, maquina = COM_PLACA) =>
    avaliarRegrasDeAviso(
      normalizarRegras({ pessoa: { intervaloS } }),
      maquina,
    ).filter((alerta) => alerta.campo === 'pessoa.intervaloS')

  assert.deepEqual(
    de(6).map((alerta) => alerta.nivel),
    ['aviso'],
  )
  assert.match(de(6)[0]?.texto ?? '', /mesmo nome sai repetido/)
  assert.deepEqual(
    de(3).map((alerta) => alerta.nivel),
    ['risco'],
  )
  assert.match(de(3)[0]?.texto ?? '', /descartam/)
})

test('sem placa de vídeo, a voz em rajada tira processador do YOLO', () => {
  const regras = normalizarRegras({ pessoa: { intervaloS: 3 } })
  const comPlaca = avaliarRegrasDeAviso(regras, COM_PLACA)
  const semPlaca = avaliarRegrasDeAviso(regras, SEM_PLACA)
  assert.equal(semPlaca.length, comPlaca.length + 1)
  assert.match(semPlaca.at(-1)?.texto ?? '', /núcleo que o YOLO está usando/)
  // 8 s, o de sempre, cabe até sem placa.
  assert.deepEqual(avaliarRegrasDeAviso(REGRAS_PADRAO, SEM_PLACA), [])
})

test('atraso na invasão, veículo que não repete, máximos e textos: cada um diz o que custa', () => {
  const alertas = avaliarRegrasDeAviso(
    normalizarRegras({
      pessoa: { maximo: 3, atrasoS: 10 },
      veiculo: { repetirIdentificado: false },
      porta: { atrasoS: 3 },
      invasao: { atrasoS: 8 },
      textos: {
        'invasao.fala': 'Alerta na {zona}!',
        'porta.titulo': '{Quem} chegou',
      },
    }),
    COM_PLACA,
  )
  const de = (campo: string) =>
    alertas.filter((alerta) => alerta.campo === campo)
  assert.equal(de('invasao.atrasoS')[0]?.nivel, 'risco')
  // Na campainha, 3 s é aviso; acima de 5 seria risco, como na invasão.
  assert.equal(de('porta.atrasoS')[0]?.nivel, 'aviso')
  assert.equal(de('pessoa.atrasoS')[0]?.nivel, 'aviso')
  assert.match(de('veiculo.repetirIdentificado')[0]?.texto ?? '', /calado/)
  assert.match(de('pessoa.maximo')[0]?.texto ?? '', /Depois de 3 avisos/)
  // {zona} não existe, e a frase não diz quem é.
  assert.deepEqual(
    de('textos.invasao.fala').map((alerta) => alerta.nivel),
    ['risco', 'aviso'],
  )
  assert.deepEqual(de('textos.porta.titulo'), [])
})
