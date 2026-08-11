import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Dispositivo } from '../entities/dispositivo.js'
import { Enunciado } from '../value-objects/enunciado.js'
import { EstadoDoDispositivo } from '../value-objects/estado-do-dispositivo.js'
import { ResolvedorDeIntencao } from './resolvedor-de-intencao.js'

const LIMIAR = 0.5

const LUZ_TETO = Dispositivo.de({
  id: 'luz-sala-teto',
  nome: 'luz do teto',
  comodo: 'sala',
  tipo: 'luz',
})
const ABAJUR = Dispositivo.de({
  id: 'luz-sala-abajur',
  nome: 'abajur do canto',
  comodo: 'sala',
  tipo: 'luz',
})
const LUZ_COZINHA = Dispositivo.de({
  id: 'luz-cozinha',
  nome: 'luz da cozinha',
  comodo: 'cozinha',
  tipo: 'luz',
})
const TOMADA_MORTA = Dispositivo.de({
  id: 'tomada-varanda',
  nome: 'tomada da varanda',
  comodo: 'varanda',
  tipo: 'tomada',
  estado: EstadoDoDispositivo.inalcancavel(),
})

const CASA = [LUZ_TETO, ABAJUR, LUZ_COZINHA, TOMADA_MORTA]

function resolver(texto: string, confianca?: number, casa = CASA) {
  return new ResolvedorDeIntencao(LIMIAR).resolver(
    Enunciado.de(texto, confianca),
    casa,
  )
}

// --- caminho 1 ---

test('1. transcrição fraca vira pedido de repetição, não comando', () => {
  const intencao = resolver('acenda a luz da cozinha', 0.2)
  assert.equal(intencao.tipo, 'pedir_repeticao')
})

test('1. confiança ausente não bloqueia — texto digitado não tem confiança', () => {
  assert.equal(resolver('acenda a luz da cozinha').tipo, 'comando')
})

test('1. a checagem de confiança vem antes de tudo', () => {
  // Mesmo um enunciado sem alvo nenhum: se a transcrição é ruim, não dá para
  // afirmar sequer que era conversa.
  assert.equal(resolver('bom dia', 0.1).tipo, 'pedir_repeticao')
})

// --- caminho 2 ---

test('2. duas luzes na sala fazem o agente perguntar em vez de adivinhar', () => {
  const intencao = resolver('acenda a luz da sala')
  assert.equal(intencao.tipo, 'pedir_desambiguacao')
  assert.deepEqual(
    intencao.candidatos.map((d) => d.id),
    ['luz-sala-teto', 'luz-sala-abajur'],
  )
})

test('2. o nome próprio desfaz a ambiguidade', () => {
  const intencao = resolver('acenda o abajur do canto')
  assert.equal(intencao.tipo, 'comando')
  assert.equal(intencao.alvo.id, 'luz-sala-abajur')
})

test('2. sem cômodo, "apague as luzes" continua ambíguo', () => {
  assert.equal(resolver('apague as luzes').tipo, 'pedir_desambiguacao')
})

// --- caminho 3 ---

test('3. dispositivo que não existe dá erro claro', () => {
  const intencao = resolver('acenda a luz da garagem')
  assert.equal(intencao.tipo, 'resposta_de_erro')
  assert.equal(intencao.codigo, 'alvo_desconhecido')
})

test('3. dispositivo sem resposta não vira comando', () => {
  const intencao = resolver('ligue a tomada da varanda')
  assert.equal(intencao.tipo, 'resposta_de_erro')
  assert.equal(intencao.codigo, 'alvo_sem_resposta')
})

test('3. ação que o aparelho não faz dá erro antes de tocar na rede', () => {
  const so_liga = Dispositivo.de({
    id: 'luz-fixa',
    nome: 'luz da escada',
    comodo: 'escada',
    tipo: 'luz',
    capacidades: ['ligar'],
  })
  const intencao = resolver('apague a luz da escada', undefined, [so_liga])
  assert.equal(intencao.tipo, 'resposta_de_erro')
  assert.equal(intencao.codigo, 'acao_nao_suportada')
})

// --- caminho 4 ---

test('4. alvo único vira comando com a ação certa', () => {
  const acender = resolver('acenda a luz da cozinha')
  assert.equal(acender.tipo, 'comando')
  assert.equal(acender.comando.acao, 'ligar')
  assert.equal(acender.comando.dispositivoId, 'luz-cozinha')

  const apagar = resolver('apague a luz da cozinha')
  assert.equal(apagar.tipo, 'comando')
  assert.equal(apagar.comando.acao, 'desligar')
})

test('4. sotaque do STT não impede o comando', () => {
  // O STT troca "acenda" por "acende" o tempo todo, e devolve com maiúscula,
  // acento e ponto final.
  for (const dito of [
    'Acende a luz da cozinha.',
    'ACENDA A LUZ DA COZINHA',
    'acenda a luz da cozinha!',
    'liga a luz da cozinha',
  ]) {
    assert.equal(resolver(dito).tipo, 'comando', dito)
  }
})

// --- caminho 5 ---

test('5. sem verbo de controle, é conversa', () => {
  assert.equal(resolver('bom dia, quem é você?').tipo, 'conversa')
  assert.equal(resolver('como foi seu dia?').tipo, 'conversa')
})

test('5. verbo de controle sem aparelho é conversa, não erro', () => {
  // "ligue para minha mãe" tem verbo mas não fala de dispositivo nenhum.
  assert.equal(resolver('ligue para minha mãe').tipo, 'conversa')
  assert.equal(resolver('me liga daqui a pouco').tipo, 'conversa')
})

test('5. falar de luz sem mandar fazer nada é conversa', () => {
  assert.equal(resolver('a luz da cozinha está bonita').tipo, 'conversa')
})

// --- casamento de texto ---

test('não casa pedaço de palavra', () => {
  // "sala" está dentro de "salada" — casar substring acenderia a luz errada.
  const intencao = resolver('acenda a luz da cozinha para fazer salada')
  assert.equal(intencao.tipo, 'comando')
  assert.equal(intencao.alvo.id, 'luz-cozinha')
})

test('pergunta de hora é resolvida pelo domínio, nunca pelo LLM', () => {
  // O modelo devolveu "três da tarde" para as quinze horas e quatro minutos,
  // mesmo com a hora por extenso no prompt e a instrução de repetir literal.
  // Perguntar as horas a um gerador de texto é pedir paráfrase de um número.
  for (const pedido of [
    'que horas são',
    'que horas são?',
    'jarvis, qual o horário de agora?',
    'me diga as horas',
  ]) {
    assert.equal(resolver(pedido).tipo, 'hora', pedido)
  }

  const comData = resolver('que dia é hoje?')
  // O `assert.equal` acima já estreitou o tipo para o compilador; repetir a
  // comparação viraria condição sempre verdadeira.
  assert.equal(comData.tipo, 'hora')
  assert.equal((comData as { comData: boolean }).comData, true)
})

test('hora só casa como pergunta, não como palavra solta', () => {
  // "na hora certa" e "hora de dormir" são conversa. Responder o relógio ali
  // seria o agente atropelando a frase do usuário.
  for (const frase of [
    'chegou na hora certa',
    'já é hora de dormir',
    'essa hora do dia é boa',
  ]) {
    assert.equal(resolver(frase).tipo, 'conversa', frase)
  }
})
