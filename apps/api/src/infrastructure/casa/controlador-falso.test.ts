import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Comando } from '../../domain/value-objects/comando.js'
import { ControladorFalso } from './controlador-falso.js'

test('a casa falsa tem o caso que obriga a desambiguar', async () => {
  const naSala = (await new ControladorFalso().listar()).filter((d) =>
    d.estaNoComodo('sala'),
  )
  assert.ok(
    naSala.length >= 2,
    'sem duas luzes na sala não há o que desambiguar',
  )
})

test('ligar e desligar mudam o estado devolvido pela listagem', async () => {
  const casa = new ControladorFalso()

  const ligado = await casa.aplicar(Comando.de('ligar', 'luz-cozinha'))
  assert.equal(ligado.ligado, true)
  assert.equal(
    (await casa.listar()).find((d) => d.id === 'luz-cozinha')?.estado.ligado,
    true,
  )

  const desligado = await casa.aplicar(Comando.de('desligar', 'luz-cozinha'))
  assert.equal(desligado.ligado, false)
})

test('dispositivo sem resposta continua sem resposta depois do comando', async () => {
  // O erro clássico do adapter otimista: devolver "ligado" porque o comando
  // foi enviado, sem confirmar que alguém do outro lado ouviu.
  const casa = new ControladorFalso()
  const estado = await casa.aplicar(Comando.de('ligar', 'tomada-varanda'))

  assert.equal(estado.alcancavel, false)
  assert.equal(estado.descricao, 'sem resposta')
})

test('comando para dispositivo inexistente não inventa sucesso', async () => {
  const estado = await new ControladorFalso().aplicar(
    Comando.de('ligar', 'nao-existe'),
  )
  assert.equal(estado.alcancavel, false)
})

test('cada instância tem a própria casa — teste não contamina teste', async () => {
  await new ControladorFalso().aplicar(Comando.de('ligar', 'luz-cozinha'))

  const outra = await new ControladorFalso().listar()
  assert.equal(outra.find((d) => d.id === 'luz-cozinha')?.estado.ligado, false)
})
