import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Enunciado } from '../value-objects/enunciado.js'
import { aplicativo } from '../value-objects/aplicativo.js'
import { ResolvedorDeIntencao } from './resolvedor-de-intencao.js'

const PERMITIDOS = [aplicativo('bloco de notas'), aplicativo('calculadora')]

function resolver(texto: string, permitidos = PERMITIDOS) {
  return new ResolvedorDeIntencao(0.4).resolver(
    Enunciado.de(texto),
    [],
    [],
    permitidos,
  )
}

test('abre o que está na lista', () => {
  for (const pedido of [
    'abra o bloco de notas',
    'abre a calculadora',
    'jarvis, abra o bloco de notas por favor',
  ]) {
    const intencao = resolver(pedido)
    assert.equal(intencao.tipo, 'abrir_programa', pedido)
  }
})

test('recusa o que não está na lista — e nunca deixa virar conversa', () => {
  // D20, restrição 3. Sem isto o pedido cairia no LLM, e o LLM responderia
  // "pronto, abri" — a mentira exata que originou a decisão.
  for (const pedido of [
    'abra o navegador',
    'abra o terminal',
    'abre o gerenciador de tarefas',
    'abra o prompt de comando',
  ]) {
    const intencao = resolver(pedido)
    assert.equal(intencao.tipo, 'resposta_de_erro', pedido)
    // O `assert.equal` acima já estreitou o tipo para o compilador.
    assert.equal(
      (intencao as { codigo: string }).codigo,
      'programa_nao_permitido',
      pedido,
    )
  }
})

test('lista vazia não abre nada', () => {
  // O padrão do sistema. Sem `PROGRAMAS_PERMITIDOS`, todo pedido é recusado.
  for (const pedido of ['abra o bloco de notas', 'abra a calculadora']) {
    const intencao = resolver(pedido, [])
    assert.notEqual(intencao.tipo, 'abrir_programa', pedido)
  }
})

test('falar de programa sem pedir para abrir continua sendo conversa', () => {
  // O outro lado do risco: um resolvedor ansioso demais executaria coisas
  // durante uma conversa comum sobre o computador.
  for (const frase of [
    'o bloco de notas é bem simples',
    'gosto da calculadora do windows',
    'que programa você recomenda',
  ]) {
    assert.equal(resolver(frase).tipo, 'conversa', frase)
  }
})

test('"sem salvar" resolve como descarte, e nunca como conversa', () => {
  // O buraco que travou o uso real: o agente relatava a caixa de diálogo e não
  // havia frase nenhuma que a resolvesse. "Fechar sem salvar" caía em conversa
  // — era digitado dentro do próprio diálogo, e depois o modelo dizia que o
  // programa tinha sido fechado.
  for (const pedido of [
    'sem salvar',
    'não salve',
    'pode descartar',
    'feche sem salvar',
    'feche o bloco de notas sem salvar',
    'não precisa salvar',
  ]) {
    const intencao = resolver(pedido)
    assert.equal(intencao.tipo, 'descartar', pedido)
    assert.equal((intencao as { decisao: string }).decisao, 'descartar', pedido)
  }
})

test('"deixe aberto" desiste de fechar em vez de descartar', () => {
  for (const pedido of ['deixe aberto', 'não feche', 'deixa assim']) {
    const intencao = resolver(pedido)
    assert.equal(intencao.tipo, 'descartar', pedido)
    assert.equal((intencao as { decisao: string }).decisao, 'desistir', pedido)
  }
})

test('"salve e feche" é a terceira saída, e a que mais gente escolhe', () => {
  // Ate a segunda versao havia so duas saidas, e faltava justamente esta.
  for (const pedido of [
    'salve e feche',
    'pode salvar',
    'quero salvar',
    'salve',
  ]) {
    const intencao = resolver(pedido)
    assert.equal(intencao.tipo, 'descartar', pedido)
    assert.equal((intencao as { decisao: string }).decisao, 'salvar', pedido)
  }
})

test('descartar ganha de fechar quando os dois aparecem', () => {
  // Sem esta ordem, "feche o bloco de notas sem salvar" viraria mais uma
  // tentativa de fechar educadamente — a mesma que já esbarrou no diálogo.
  const intencao = resolver('fecha o bloco de notas sem salvar')
  assert.equal(intencao.tipo, 'descartar')
})

test('o nome sozinho não abre — abrir exige verbo', () => {
  // Diferente do painel, onde "jarvis, histórico" abre: lá o custo de errar é
  // uma camada aparecendo na tela; aqui é um processo nascendo. O wake word
  // tem falso positivo medido, e o STT confunde palavras.
  assert.equal(resolver('bloco de notas').tipo, 'conversa')
  assert.equal(resolver('calculadora').tipo, 'conversa')
})
