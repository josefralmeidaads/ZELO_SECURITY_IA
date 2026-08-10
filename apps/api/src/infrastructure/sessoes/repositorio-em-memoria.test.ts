import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Relogio } from '../../domain/ports/relogio.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { RepositorioDeSessoesEmMemoria } from './repositorio-em-memoria.js'

class RelogioFalso implements Relogio {
  constructor(private instante = new Date('2026-08-10T12:00:00.000Z')) {}

  agora(): Date {
    return new Date(this.instante)
  }

  avancarMinutos(minutos: number): void {
    this.instante = new Date(this.instante.getTime() + minutos * 60_000)
  }
}

const POLITICA = { janela: 20, inatividadeMs: 15 * 60_000 }

function novoRepositorio(relogio: Relogio): RepositorioDeSessoesEmMemoria {
  let contador = 0
  return new RepositorioDeSessoesEmMemoria(POLITICA, relogio, () => {
    contador += 1
    return `sessao-${String(contador)}`
  })
}

test('sem id, abre uma sessão nova', () => {
  const repositorio = novoRepositorio(new RelogioFalso())
  assert.notEqual(repositorio.obterOuAbrir().id, repositorio.obterOuAbrir().id)
})

test('com id conhecido, devolve a mesma sessão e o contexto sobrevive', () => {
  const repositorio = novoRepositorio(new RelogioFalso())
  const primeira = repositorio.obterOuAbrir()
  primeira.ouvir(Enunciado.de('oi'))
  primeira.responder('Senhor.')

  const retomada = repositorio.obterOuAbrir(primeira.id)
  assert.equal(retomada.id, primeira.id)
  assert.equal(retomada.turnos.length, 2)
})

test('id desconhecido não estoura — abre sessão nova', () => {
  const repositorio = novoRepositorio(new RelogioFalso())
  assert.equal(repositorio.obterOuAbrir('nao-existe').turnos.length, 0)
})

test('sessão vencida some, e a retomada nasce limpa com id novo', () => {
  const relogio = new RelogioFalso()
  const repositorio = novoRepositorio(relogio)

  const primeira = repositorio.obterOuAbrir()
  primeira.ouvir(Enunciado.de('oi'))
  primeira.responder('Senhor.')

  relogio.avancarMinutos(16)

  const depois = repositorio.obterOuAbrir(primeira.id)
  assert.notEqual(depois.id, primeira.id)
  assert.equal(depois.turnos.length, 0)
})
