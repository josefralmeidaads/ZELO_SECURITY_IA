import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Serial } from 'alexa-remote2'

import {
  escolherDispositivos,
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
