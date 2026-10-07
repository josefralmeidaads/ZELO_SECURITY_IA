import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { abrirBanco } from '../../../infrastructure/persistencia/banco.js'
import { RepositorioDePreferenciasSqlite } from '../../../infrastructure/persistencia/repositorio-de-preferencias-sqlite.js'
import { guardarVigilancia, lerVigilancia } from './notificacoes.js'

const pasta = mkdtempSync(join(tmpdir(), 'zelo-vigilancia-'))
after(() => {
  rmSync(pasta, { recursive: true, force: true })
})

/**
 * O banco de verdade, em arquivo: cada `abrir` é o Zelo sendo aberto de
 * novo, e o `fechar` é ele sendo fechado.
 */
function zelo(nome: string): {
  marcar(ligada: boolean, cameras: readonly string[] | null): void
  fecharEAbrir(): void
  guardada(): ReturnType<typeof lerVigilancia>
  fechar(): void
} {
  const caminho = join(pasta, `${nome}.db`)
  let banco = abrirBanco(caminho)
  let preferencias = new RepositorioDePreferenciasSqlite(banco)
  return {
    marcar: (ligada, cameras) => {
      guardarVigilancia(preferencias, ligada, cameras)
    },
    fecharEAbrir: () => {
      banco.close()
      banco = abrirBanco(caminho)
      preferencias = new RepositorioDePreferenciasSqlite(banco)
    },
    guardada: () => lerVigilancia(preferencias),
    fechar: () => {
      banco.close()
    },
  }
}

test('Zelo novo, ninguém marcou nada: a vigilância nasce desligada', () => {
  const novo = zelo('novo')

  assert.deepEqual(novo.guardada(), { ligada: false, cameras: null })
  novo.fechar()
})

test('o cliente deixa ligada em duas câmeras: fechar e abrir o Zelo traz as mesmas duas', () => {
  const doCliente = zelo('duas')
  doCliente.marcar(true, ['canal-1', 'canal-3'])

  doCliente.fecharEAbrir()

  assert.deepEqual(doCliente.guardada(), {
    ligada: true,
    cameras: ['canal-1', 'canal-3'],
  })
  doCliente.fechar()
})

test('ligada em "todas" volta como todas, inclusive as câmeras que entrarem depois', () => {
  const doCliente = zelo('todas')
  doCliente.marcar(true, null)

  doCliente.fecharEAbrir()

  assert.deepEqual(doCliente.guardada(), { ligada: true, cameras: null })
  doCliente.fechar()
})

test('o cliente desliga: fechar e abrir o Zelo não religa nada', () => {
  const doCliente = zelo('desligada')
  doCliente.marcar(true, ['canal-1'])
  doCliente.marcar(false, [])

  doCliente.fecharEAbrir()

  assert.deepEqual(doCliente.guardada(), { ligada: false, cameras: [] })
  doCliente.fechar()
})

test('vale sempre a última marcação, por mais vezes que o Zelo reabra', () => {
  const doCliente = zelo('ultima')
  doCliente.marcar(false, [])
  doCliente.fecharEAbrir()
  doCliente.marcar(true, ['garagem'])
  doCliente.fecharEAbrir()
  doCliente.fecharEAbrir()

  assert.deepEqual(doCliente.guardada(), {
    ligada: true,
    cameras: ['garagem'],
  })
  doCliente.fechar()
})
