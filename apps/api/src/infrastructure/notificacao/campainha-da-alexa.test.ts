import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Serial } from 'alexa-remote2'

import {
  corpoDaRotina,
  escolherDispositivos,
  foiLimite,
  partesDaFala,
  rotinaDaCampainha,
  urlDeLogin,
} from './campainha-da-alexa.js'

function aparelho(
  accountName: string,
  deviceFamily: string,
  capabilities: string[],
): Serial {
  return { accountName, deviceFamily, capabilities } as unknown as Serial
}

const CONTA = [
  aparelho('Echo Dot da Sala', 'ECHO', ['VOLUME_SETTING', 'MICROPHONE']),
  aparelho('Echo Show do Quarto', 'KNIGHT', ['VOLUME_SETTING']),
  aparelho('Alexa no iPhone do José', 'VOX', ['VOLUME_SETTING']),
  aparelho('Casa toda', 'WHA', ['VOLUME_SETTING']),
  aparelho('Lâmpada da varanda', 'UNKNOWN', ['TURN_ON']),
]

test('sem nomes, toca em todo Echo com alto-falante — não no app nem no grupo', () => {
  assert.deepEqual(
    escolherDispositivos(CONTA, []).map((d) => d.accountName),
    ['Echo Dot da Sala', 'Echo Show do Quarto'],
  )
})

test('com nomes, só nos nomeados, sem diferenciar maiúsculas', () => {
  assert.deepEqual(
    escolherDispositivos(CONTA, ['echo dot da sala']).map((d) => d.accountName),
    ['Echo Dot da Sala'],
  )
})

test('a rotina fala em pt-BR, e não no de-DE fixo da lib', () => {
  const rotina = rotinaDaCampainha({
    nodesToExecute: [
      {
        operationPayload: { locale: 'ALEXA_CURRENT_LOCALE', textToSpeak: 'oi' },
      },
    ],
  })
  assert.equal(
    JSON.stringify(rotina.sequence.startNode),
    '{"nodesToExecute":[{"operationPayload":{"locale":"pt-BR","textToSpeak":"oi"}}]}',
  )
})

test('o endereço do login sai da mensagem da lib', () => {
  assert.equal(
    urlDeLogin(
      'Please open http://127.0.0.1:3456/ with your browser and login to Amazon.',
    ),
    'http://127.0.0.1:3456/',
  )
  assert.equal(urlDeLogin('401 Unauthorized'), undefined)
})

test('a frase do veículo cabe no teto da Alexa, em ordem e sem perder nada', () => {
  const frase =
    'Senhor, um carro foi identificado passando na câmera do quintal, placa agá, é, ó, dois, cê, oito, quatro, cor cinza. É um Fiat Palio Elx Flex, ano dois mil e oito, modelo dois mil e oito, motor um ponto quatro, oitenta cavalos, gasolina, de Muriae, MG.'
  const partes = partesDaFala(frase)
  assert.ok(partes.length > 1)
  assert.ok(partes.every((parte) => parte.length <= 250))
  assert.equal(partes.join(' '), frase)
})

test('frase curta vai inteira à Alexa', () => {
  assert.deepEqual(partesDaFala('Senhor, alguém está na entrada.'), [
    'Senhor, alguém está na entrada.',
  ])
})

test('o limite da Amazon é reconhecido no erro e no corpo — e só ele', () => {
  // ATRASO.mp4 (2026-10-03): recusado por limite, o comando era reenviado
  // pela lib 10 a 63 s depois, e a Alexa falava da visita anterior.
  assert.equal(foiLimite(null, { message: 'Rate exceeded' }), true)
  assert.equal(foiLimite(null, 'Too many requests'), true)
  assert.equal(foiLimite(new Error('ThrottlingException'), null), true)
  assert.equal(foiLimite(null, {}), false)
  assert.equal(foiLimite(new Error('no body'), null), false)
})

test('o corpo da rotina leva o Echo certo e fala em pt-BR', () => {
  const corpo = JSON.parse(
    corpoDaRotina(
      {
        sequence: {
          deviceType: 'ALEXA_CURRENT_DEVICE_TYPE',
          deviceSerialNumber: 'ALEXA_CURRENT_DSN',
          customerId: 'ALEXA_CUSTOMER_ID',
          locale: 'ALEXA_CURRENT_LOCALE',
        },
      },
      {
        deviceType: 'A32DOYMUN6DTXA',
        serialNumber: 'G0911',
        deviceOwnerCustomerId: 'CLIENTE',
      },
    ),
  ) as { behaviorId: string; sequenceJson: string; status: string }

  assert.equal(corpo.behaviorId, 'PREVIEW')
  assert.equal(corpo.status, 'ENABLED')
  assert.deepEqual(JSON.parse(corpo.sequenceJson), {
    deviceType: 'A32DOYMUN6DTXA',
    deviceSerialNumber: 'G0911',
    customerId: 'CLIENTE',
    locale: 'pt-BR',
  })
})
