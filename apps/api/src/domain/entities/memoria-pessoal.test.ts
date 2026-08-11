import assert from 'node:assert/strict'
import { test } from 'node:test'

import { FatoVazio } from '../errors/fato-vazio.js'
import { FatoPessoal } from './fato-pessoal.js'
import { MemoriaPessoal, TETO_DE_FATOS } from './memoria-pessoal.js'

let contador = 0

function fato(texto: string, quandoDias = 0): FatoPessoal {
  contador += 1
  return FatoPessoal.de({
    id: `fato-${String(contador)}`,
    texto,
    origem: 'dito',
    sensibilidade: 'media',
    registradoEm: new Date(Date.UTC(2026, 7, 10 - quandoDias)),
  })
}

test('fato sem texto é recusado', () => {
  assert.throws(
    () =>
      FatoPessoal.de({
        id: 'x',
        texto: '   ',
        origem: 'dito',
        sensibilidade: 'baixa',
        registradoEm: new Date(),
      }),
    FatoVazio,
  )
})

test('termos curtos não entram na busca', () => {
  // Artigos e preposições casam com tudo, e fato que casa com tudo é
  // recuperado sempre — o que estoura a métrica de 40% de D10.
  const guardado = fato('eu uso o trem para ir ao escritorio')
  assert.ok(!guardado.termos.includes('eu'))
  assert.ok(!guardado.termos.includes('para'))
  assert.ok(guardado.termos.includes('escritorio'))
})

test('recupera só o que o enunciado justifica', () => {
  const memoria = MemoriaPessoal.com([
    fato('trabalho com desenvolvimento de software'),
    fato('tenho alergia a camarão'),
  ])

  const relevantes = memoria.relevantesPara('o que posso comer com camarão?')
  assert.equal(relevantes.length, 1)
  assert.match(relevantes[0]?.texto ?? '', /alergia/)
})

test('enunciado sem relação não carrega fato nenhum', () => {
  // É esta a mitigação que faz a autorização não virar fadiga.
  const memoria = MemoriaPessoal.com([fato('tenho alergia a camarão')])
  assert.equal(memoria.relevantesPara('como foi seu dia?').length, 0)
})

test('D10: no máximo cinco fatos por enunciado', () => {
  const memoria = MemoriaPessoal.com(
    Array.from({ length: 12 }, (_, i) =>
      fato(`projeto numero ${String(i)} sobre servidores`),
    ),
  )

  assert.equal(
    memoria.relevantesPara('me fale dos projeto servidores').length,
    TETO_DE_FATOS,
  )
})

test('empate de relevância desempata pelo mais recente', () => {
  const antigo = fato('prefiro reuniões pela manhã', 30)
  const recente = fato('prefiro reuniões pela tarde', 1)
  const memoria = MemoriaPessoal.com([antigo, recente])

  const relevantes = memoria.relevantesPara('quando marcar reuniões?', 1)
  assert.equal(relevantes[0]?.texto, recente.texto)
})

test('invariante 3: esquecer remove de verdade', () => {
  const guardado = fato('tenho alergia a camarão')
  const memoria = MemoriaPessoal.com([guardado])

  assert.equal(memoria.esquecer(guardado.id)?.id, guardado.id)
  assert.equal(memoria.quantidade, 0)
  assert.equal(memoria.esquecer(guardado.id), undefined)
})

test('não guarda o mesmo fato duas vezes', () => {
  const memoria = MemoriaPessoal.com()
  memoria.lembrar(fato('tenho alergia a camarão'))
  memoria.lembrar(fato('Tenho Alergia A Camarão'))
  assert.equal(memoria.quantidade, 1)
})

test('a busca da tela casa por substring, não por relevância', () => {
  const memoria = MemoriaPessoal.com([
    fato('tenho alergia a camarão'),
    fato('trabalho com software'),
  ])

  assert.equal(memoria.procurar('alerg').length, 1)
  assert.equal(memoria.procurar('').length, 2)
})
