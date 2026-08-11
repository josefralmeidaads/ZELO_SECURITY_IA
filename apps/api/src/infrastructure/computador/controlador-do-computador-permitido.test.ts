import assert from 'node:assert/strict'
import { test } from 'node:test'

import { aplicativo } from '../../domain/value-objects/aplicativo.js'
import { ControladorDoComputadorPermitido } from './controlador-do-computador-permitido.js'

test('a lista sai da configuração, e só dela', () => {
  const controlador = new ControladorDoComputadorPermitido(
    'bloco de notas=notepad.exe, calculadora=calc.exe',
  )

  assert.deepEqual(
    controlador.permitidos().map((app) => app.nome),
    ['bloco de notas', 'calculadora'],
  )
})

test('configuração vazia não permite nada', () => {
  assert.equal(new ControladorDoComputadorPermitido('').permitidos().length, 0)
})

test('recusa executável com metacaractere de shell', () => {
  // O `.env` já é confiável — guarda o `API_TOKEN`. Mas confiável não é o
  // mesmo que sem armadilha: `notepad & algo` seriam dois comandos no dia em
  // que alguém religasse o shell adiante.
  const controlador = new ControladorDoComputadorPermitido(
    'ruim=notepad.exe & calc.exe, pior=cmd|whoami, bom=notepad.exe',
  )

  assert.deepEqual(
    controlador.permitidos().map((app) => app.nome),
    ['bom'],
  )
})

test('linha torta some, e não derruba o boot', () => {
  const controlador = new ControladorDoComputadorPermitido(
    'sem igual, =sem nome, bloco=, bom=notepad.exe',
  )

  assert.deepEqual(
    controlador.permitidos().map((app) => app.nome),
    ['bom'],
  )
})

test('não abre o que não está na lista, nem forçado', async () => {
  // D20, restrição 1: "nada fora da lista roda: nem com o nome certo, nem com
  // o LLM insistindo, nem com o usuário mandando". Aqui alguém constrói o
  // `Aplicativo` à mão e passa direto ao adapter, pulando o resolvedor.
  const controlador = new ControladorDoComputadorPermitido('bom=notepad.exe')

  await assert.rejects(
    () => controlador.abrir(aplicativo('gerenciador de tarefas')),
    /Não consegui abrir/,
  )
})
