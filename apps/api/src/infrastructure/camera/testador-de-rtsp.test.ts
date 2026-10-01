import assert from 'node:assert/strict'
import { test } from 'node:test'

import { explicarErro, lerFluxos } from './testador-de-rtsp.js'

test('os erros da Entrada viram o que mexer', () => {
  assert.match(
    explicarErro('rtsp://...: Server returned 400 Bad Request'),
    /senha errados/,
  )
  assert.match(
    explicarErro('[rtsp @ 0x1] Nonmatching transport in server reply'),
    /transporte/,
  )
  assert.match(explicarErro('Server returned 404 Not Found'), /Caminho/)
})

test('lê o vídeo do JSON do ffprobe, mesmo sem tamanho', () => {
  assert.deepEqual(
    lerFluxos(
      '{"streams":[{"codec_name":"hevc","codec_type":"video","width":1920,"height":1080},{"codec_name":"pcm_alaw","codec_type":"audio"}]}',
    ),
    { codec: 'hevc', largura: 1920, altura: 1080 },
  )
  assert.deepEqual(
    lerFluxos(
      '{"streams":[{"codec_name":"hevc","codec_type":"video","width":0}]}',
    ),
    { codec: 'hevc' },
  )
  assert.equal(lerFluxos('não é json'), undefined)
})
