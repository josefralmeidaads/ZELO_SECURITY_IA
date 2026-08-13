import assert from 'node:assert/strict'
import { test } from 'node:test'

import { aplicativo } from '../../domain/value-objects/aplicativo.js'
import {
  ControladorDoComputadorPermitido,
  escaparParaTeclado,
  pastaParaBuscar,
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

test('o nome falado vira apelido, e é por ele que se pede depois', () => {
  /*
   * O caso que aconteceu de verdade: aprendeu "Docker Desktop", disse que
   * aprendeu, e não abria com "abra o Docker" — a lista casa a chave inteira
   * contra a frase, e "docker desktop" não está dentro de "abra o docker".
   */
  const controlador = new ControladorDoComputadorPermitido('')

  controlador.aprender('Docker Desktop', 'C:\\Docker\\Docker Desktop.exe', [
    'Docker',
  ])

  const chaves = controlador.permitidos().map((app) => app.chave)
  assert.ok(chaves.includes('docker'))
  assert.ok(chaves.includes('docker desktop'))
  // O nome continua sendo o instalado nas duas entradas: é o que o agente
  // fala de volta, e "Abrindo docker, senhor" soaria como outra coisa.
  assert.deepEqual(
    [...new Set(controlador.permitidos().map((app) => app.nome))],
    ['Docker Desktop'],
  )
})

test('aprender de novo corrige o caminho sem duplicar a entrada', () => {
  // É assim que o usuário conserta um executável errado sem abrir o banco.
  const controlador = new ControladorDoComputadorPermitido('')

  controlador.aprender('Spotify', 'C:\\errado\\Spotify.exe')
  controlador.aprender('Spotify', 'C:\\certo\\Spotify.exe')

  assert.equal(controlador.permitidos().length, 1)
})

test('peça do Windows é recusada, mesmo estando na lista de permissão', async () => {
  /*
   * A última barreira, e ela existe por causa de um estrago real: pedido para
   * fechar o Explorador de Arquivos, o agente matou a árvore do `explorer.exe`
   * e o Edge foi junto — tinha sido aberto pela barra de tarefas, então era
   * processo filho. "O Microsoft Edge foi fechado inesperadamente", numa
   * janela que ninguém mandou fechar.
   *
   * A lista de permissão não protege disto: ela responde "pode?", e aqui a
   * pergunta é "faz sentido?".
   */
  const controlador = new ControladorDoComputadorPermitido(
    'gerenciador de janelas=dwm.exe',
  )
  const alvo = controlador.permitidos()[0]
  assert.ok(alvo)

  await assert.rejects(() => controlador.fechar(alvo), {
    name: 'ProgramaDoSistema',
  })
  await assert.rejects(() => controlador.fecharDescartando(alvo), {
    name: 'ProgramaDoSistema',
  })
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

test('executável sem caminho não vira busca por pasta', () => {
  /*
   * O defeito que fechou a máquina. `PROGRAMAS_PERMITIDOS` traz
   * `bloco de notas=notepad.exe`, sem caminho; a pasta disso é vazia, e
   * `StartsWith("")` é verdadeiro para todo processo do Windows. O pedido
   * "feche o bloco de notas" mandou fechar tudo o que tinha janela — o VS Code
   * foi junto, e o `explorer.exe` abriu a caixa de "Desligar o Windows".
   */
  assert.equal(pastaParaBuscar('notepad.exe'), '')
  assert.equal(pastaParaBuscar('calc.exe'), '')
})

test('raiz de disco e pasta compartilhada também não servem de critério', () => {
  // Cada uma casaria com metade da máquina, que é o mesmo estrago por outro
  // caminho.
  const compartilhadas = ['C:\\Program Files', 'C:\\Windows\\System32']

  assert.equal(pastaParaBuscar('C:\\programa.exe', compartilhadas), '')
  assert.equal(
    pastaParaBuscar('C:\\Program Files\\app.exe', compartilhadas),
    '',
  )
  // A comparação ignora caixa e barra no fim: é a mesma pasta escrita de outro
  // jeito, e tratá-la como diferente devolveria a varredura ampla.
  assert.equal(
    pastaParaBuscar('c:\\program files\\app.exe', ['C:\\Program Files\\']),
    '',
  )
  assert.equal(
    pastaParaBuscar('C:\\WINDOWS\\SYSTEM32\\x.exe', compartilhadas),
    '',
  )
})

test('pasta própria serve, e termina em barra', () => {
  // A barra final é o que impede `...\insomnia` de casar com `...\insomnia2`.
  assert.equal(
    pastaParaBuscar('C:\\Users\\Jose\\AppData\\Local\\insomnia\\Insomnia.exe', [
      'C:\\Program Files',
    ]),
    'C:\\Users\\Jose\\AppData\\Local\\insomnia\\',
  )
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
