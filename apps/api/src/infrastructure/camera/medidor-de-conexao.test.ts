import assert from 'node:assert/strict'
import { test } from 'node:test'

import { lerMedida } from './medidor-de-conexao.js'

test('conta quadros, taxa e o maior tranco do que o ffprobe leu', () => {
  // O formato medido no DVR Intelbras em 2026-10-06: o primeiro sem instante.
  const saida = [
    'N/A,82261,',
    '1.000000,1000,',
    '1.040000,1000,',
    '1.080000,1000,',
    '1.580000,1000,',
    '2.000000,1000,',
  ].join('\r\n')
  const medida = lerMedida('tcp', saida, '', 3_500)
  assert.equal(medida.abriu, true)
  assert.equal(medida.quadrosPorSegundo, 4)
  assert.equal(medida.maiorBuracoMs, 500)
  assert.equal(medida.perdas, 0)
  // 3,5 s de relógio para 1 s de vídeo: 2,5 s até o primeiro quadro.
  assert.equal(medida.abreEmMs, 2_500)
  // Só o trecho medido: sem o quadro-chave da abertura nem o primeiro pacote.
  assert.equal(medida.kbps, 32)
})

test('soma os pacotes que o FFmpeg disse ter perdido', () => {
  const saida = '1.0,500,\n1.1,500,\n1.2,500,\n'
  const avisos =
    '[rtsp @ 0x1] RTP: missed 3 packets\n[rtsp @ 0x1] RTP: missed 12 packets\n'
  assert.equal(lerMedida('udp', saida, avisos, 2_000).perdas, 15)
})

test('sem pacotes, não abriu — a recusa do transporte, o prazo estourado', () => {
  assert.deepEqual(lerMedida('tcp', '', '461 Unsupported transport', 800), {
    transporte: 'tcp',
    abriu: false,
  })
  assert.deepEqual(lerMedida('udp', 'N/A,9000,\n', '', 10_000), {
    transporte: 'udp',
    abriu: false,
  })
})
