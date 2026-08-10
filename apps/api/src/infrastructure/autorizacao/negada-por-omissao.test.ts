import assert from 'node:assert/strict'
import { test } from 'node:test'

import { FatoPessoal } from '../../domain/entities/fato-pessoal.js'
import { AutorizacaoNegadaPorOmissao } from './negada-por-omissao.js'

const PEDIDO = {
  interacaoId: 'i-1',
  destino: 'nuvem' as const,
  payload: 'qualquer coisa',
  fatos: [
    FatoPessoal.de({
      id: 'fato-1',
      texto: 'meu aniversário é 3 de maio',
      origem: 'dito' as const,
      sensibilidade: 'alta' as const,
      registradoEm: new Date('2026-08-10T12:00:00.000Z'),
    }),
  ],
}

test('D1: nega toda solicitação, sempre', async () => {
  const veredicto = await new AutorizacaoNegadaPorOmissao().solicitar(PEDIDO)
  assert.equal(veredicto.concedida, false)
})

test('D1: o motivo distingue "não havia como perguntar" de "o usuário negou"', async () => {
  // São problemas diferentes, e quem ler o histórico precisa separá-los.
  const veredicto = await new AutorizacaoNegadaPorOmissao().solicitar(PEDIDO)
  assert.equal(veredicto.motivo, 'sem_superficie_de_consentimento')
})

test('o identificador aparece no diagnóstico', () => {
  assert.equal(
    new AutorizacaoNegadaPorOmissao().identificador,
    'negada-por-omissao',
  )
})
