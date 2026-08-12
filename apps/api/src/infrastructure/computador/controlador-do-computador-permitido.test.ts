import assert from 'node:assert/strict'
import { test } from 'node:test'

import { aplicativo } from '../../domain/value-objects/aplicativo.js'
import {
  ControladorDoComputadorPermitido,
  escaparParaTeclado,
} from './controlador-do-computador-permitido.js'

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

test('a lista cresce com o que foi ensinado por voz', () => {
  // D31, passo 2: a lista deixa de ser fixa no boot, e continua sendo lista.
  const controlador = new ControladorDoComputadorPermitido('')

  controlador.aprender('Spotify', 'C:\\WindowsApps\\Spotify.exe')

  assert.deepEqual(
    controlador.permitidos().map((app) => app.nome),
    ['Spotify'],
  )
})

test('aprender de novo corrige o caminho sem duplicar a entrada', () => {
  // É assim que o usuário conserta um executável errado sem abrir o banco.
  const controlador = new ControladorDoComputadorPermitido('')

  controlador.aprender('Spotify', 'C:\\errado\\Spotify.exe')
  controlador.aprender('Spotify', 'C:\\certo\\Spotify.exe')

  assert.equal(controlador.permitidos().length, 1)
})

test('o que foi ensinado passa pelas mesmas recusas do arquivo', () => {
  // Entrada vinda de voz merece mais desconfiança que entrada escrita à mão,
  // não menos.
  const controlador = new ControladorDoComputadorPermitido('')

  assert.throws(() => controlador.aprender('mal', 'notepad.exe & del tudo'))
  assert.equal(controlador.permitidos().length, 0)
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

test('escapa o que o SendKeys trataria como tecla', () => {
  // `%` cru vira Alt e `~` vira Enter. Sem escapar, ditar "50% de desconto"
  // apertaria Alt no meio do texto — e Alt com letra abre menu. É a diferença
  // entre escrever e acionar.
  assert.equal(escaparParaTeclado('50% de desconto'), '50{%} de desconto')
  assert.equal(escaparParaTeclado('a+b'), 'a{+}b')
  assert.equal(escaparParaTeclado('(um) [dois]'), '{(}um{)} {[}dois{]}')
  assert.equal(escaparParaTeclado('texto normal'), 'texto normal')
})

test('apelidos apontam para o mesmo programa e falam o nome principal', () => {
  const controlador = new ControladorDoComputadorPermitido(
    'bloco de notas|notepad|bloco=notepad.exe',
  )
  const nomes = new Set(controlador.permitidos().map((app) => app.nome))
  const chaves = controlador.permitidos().map((app) => app.chave)

  assert.deepEqual([...nomes], ['bloco de notas'])
  assert.deepEqual(chaves, ['bloco de notas', 'notepad', 'bloco'])
})
