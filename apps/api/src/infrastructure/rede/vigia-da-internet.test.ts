import assert from 'node:assert/strict'
import { test } from 'node:test'

import { VigiaDaInternet } from './vigia-da-internet.js'

/** Um vigia cujas respostas da rede o teste dita, uma por olhada. */
function vigiaCom(respostas: boolean[]): {
  vigia: VigiaDaInternet
  mudancas: boolean[]
} {
  const mudancas: boolean[] = []
  const vigia = new VigiaDaInternet(
    (ligada) => {
      mudancas.push(ligada)
    },
    () => Promise.resolve(respostas.shift() ?? true),
  )
  return { vigia, mudancas }
}

test('uma falha só não é queda; duas seguidas são', async () => {
  const { vigia, mudancas } = vigiaCom([true, false, true, false, false])
  await vigia.olhar()
  assert.equal(vigia.ligada, true)
  await vigia.olhar() // o Wi-Fi piscou
  await vigia.olhar()
  assert.deepEqual(mudancas, [true])
  await vigia.olhar()
  await vigia.olhar()
  assert.equal(vigia.ligada, false)
  assert.deepEqual(mudancas, [true, false])
})

test('caída, volta na primeira resposta — e avisa uma vez por mudança', async () => {
  const { vigia, mudancas } = vigiaCom([false, false, false, true, true])
  for (let olhada = 0; olhada < 5; olhada += 1) await vigia.olhar()
  assert.deepEqual(mudancas, [true, false, true])
})

test('na dúvida e sem internet, olha de novo mais cedo', async () => {
  const { vigia } = vigiaCom([true, false])
  const comInternet = await vigia.olhar()
  const naDuvida = await vigia.olhar()
  assert.ok(naDuvida < comInternet)
})
