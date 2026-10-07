import assert from 'node:assert/strict'
import { createServer, type Server, type Socket } from 'node:net'
import { after, test } from 'node:test'

import { ComandarAlarme } from '../../application/use-cases/comandar-alarme.js'
import { CentralRecusouOComando } from '../../domain/errors/central-recusou-o-comando.js'
import { CentralDeAlarmeForaDeAlcance } from '../../domain/ports/central-de-alarme.js'
import {
  CentralIntelbrasPeloCloud,
  centralDoAmbiente,
} from './central-intelbras-pelo-cloud.js'
import { conferencia } from './isecnet.js'

const MAC = 'AA:BB:CC:01:02:03'
const SENHA = '4321'
const BYTE = 0x72

interface Cenario {
  /** O que o servidor responde ao pedido da central, por canal pedido. */
  conexao?: (canal: number) => number[]
  /** A central começa armada? */
  armada?: boolean
  /** A senha que a central aceita. */
  senha?: string
  /** O estado sai em dois pedaços, com um intervalo no meio. */
  aosPedacos?: boolean
  /** A central manda a sobra de outra sessão à frente de cada resposta. */
  comSobra?: boolean
  /** O primeiro byte dos setores abertos: `0x01` é o setor 1. */
  abertos?: number
}

interface Falso {
  readonly porta: number
  readonly comandos: string[]
  readonly conexoes: { abertas: number; fechadas: number }
  armada: boolean
  /** O primeiro byte do mapa de anulados, como a central guardou. */
  anulados: number
}

const servidores: Server[] = []
after(() => {
  for (const servidor of servidores) servidor.close()
})

function comConferencia(bytes: number[]): Buffer {
  return Buffer.from([...bytes, conferencia(bytes)])
}

/** O estado no formato da família 2018: 43 bytes, o da central na posição 22. */
function quadroDeEstado(
  armada: boolean,
  abertos: number,
  anulados: number,
): Buffer {
  const conteudo = new Array<number>(43).fill(0)
  conteudo[0] = abertos
  conteudo[12] = anulados
  conteudo[18] = 0x25
  conteudo[22] = armada ? 0x08 : 0x00
  return comConferencia([conteudo.length + 1, 0xe9, ...conteudo])
}

/**
 * O servidor do Cloud e a central atrás dele, numa porta desta máquina: dá o
 * byte, confere o MAC do pedido embaralhado e responde aos comandos como a
 * central — a senha de cada quadro inclusive.
 */
async function cloudFalso(cenario: Cenario = {}): Promise<Falso> {
  const falso = {
    porta: 0,
    comandos: [] as string[],
    conexoes: { abertas: 0, fechadas: 0 },
    armada: cenario.armada ?? false,
    anulados: 0,
  }
  const abertos = cenario.abertos ?? 0
  const senha = cenario.senha ?? SENHA

  const atender = (socket: Socket): void => {
    falso.conexoes.abertas += 1
    let chegou = Buffer.alloc(0)
    let fase: 'byte' | 'conexao' | 'central' = 'byte'
    socket.on('close', () => {
      falso.conexoes.fechadas += 1
    })
    socket.on('error', () => undefined)
    socket.on('data', (dados: Buffer) => {
      chegou = Buffer.concat([chegou, dados])
      for (;;) {
        if (fase === 'byte') {
          if (chegou.length < 3) return
          assert.deepEqual([...chegou.subarray(0, 3)], [0x01, 0xfb, 0x05])
          chegou = chegou.subarray(3)
          socket.write(comConferencia([0x01, BYTE]))
          fase = 'conexao'
          continue
        }
        if (fase === 'conexao') {
          if (chegou.length < 20) return
          const claro = chegou.subarray(0, 20).map((valor) => valor ^ BYTE)
          chegou = chegou.subarray(20)
          assert.equal(claro[1], 0xe5)
          assert.deepEqual(
            [...claro.subarray(11, 17)],
            [0xaa, 0xbb, 0xcc, 0x01, 0x02, 0x03],
          )
          const resposta = cenario.conexao?.(claro[18] ?? 0) ?? [
            0xe6, 0x31, 0x2e, 0x30,
          ]
          socket.write(Buffer.from(resposta))
          if ([0xfe, 0x45, 0x47, 0xe6].includes(resposta[0] ?? 0)) {
            fase = 'central'
          }
          continue
        }
        const tamanho = chegou[0]
        if (tamanho === undefined || chegou.length < tamanho + 2) return
        const quadro = chegou.subarray(0, tamanho + 2)
        chegou = chegou.subarray(tamanho + 2)
        // [n] [e9] [21] senha… [comando…] [21] [conferência]
        const recebida = quadro.subarray(3, 3 + senha.length).toString('ascii')
        const corpo = quadro.subarray(3 + senha.length, quadro.length - 2)
        const comando = corpo[0] ?? 0
        if (cenario.comSobra === true) {
          socket.write(Buffer.from('06e702954892acff', 'hex'))
        }
        if (recebida !== senha) {
          falso.comandos.push('senha errada')
          socket.write(comConferencia([0x02, 0xe9, 0xe1]))
          continue
        }
        if (comando === 0x5a) {
          falso.comandos.push('estado')
          const estado = quadroDeEstado(falso.armada, abertos, falso.anulados)
          if (cenario.aosPedacos === true) {
            socket.write(estado.subarray(0, 1))
            setTimeout(() => socket.write(estado.subarray(1, 20)), 10)
            setTimeout(() => socket.write(estado.subarray(20)), 20)
          } else {
            socket.write(estado)
          }
          continue
        }
        if (comando === 0x42) {
          falso.comandos.push(`anular ${corpo.subarray(1).toString('hex')}`)
          falso.anulados = corpo[1] ?? 0
          socket.write(comConferencia([0x02, 0xe9, 0xfe]))
          continue
        }
        if (comando === 0x41 && (abertos & ~falso.anulados) !== 0) {
          falso.comandos.push('armar recusado')
          socket.write(comConferencia([0x02, 0xe9, 0xe4]))
          continue
        }
        falso.comandos.push(comando === 0x41 ? 'armar' : 'desarmar')
        falso.armada = comando === 0x41
        if (comando === 0x44) falso.anulados = 0
        socket.write(comConferencia([0x02, 0xe9, 0xfe]))
      }
    })
  }

  const servidor = createServer(atender)
  servidores.push(servidor)
  await new Promise<void>((pronto) => {
    servidor.listen(0, '127.0.0.1', pronto)
  })
  const endereco = servidor.address()
  assert.ok(endereco !== null && typeof endereco === 'object')
  falso.porta = endereco.port
  return falso
}

function central(
  falso: Falso,
  opcoes: { senha?: string; registro?: string[] } = {},
): CentralIntelbrasPeloCloud {
  return new CentralIntelbrasPeloCloud({
    mac: MAC,
    senha: opcoes.senha ?? SENHA,
    host: '127.0.0.1',
    porta: falso.porta,
    prazoMs: 1_000,
    registrar: (mensagem) => opcoes.registro?.push(mensagem),
  })
}

/** O servidor vê o fechamento um instante depois de quem fechou. */
async function fechou(falso: Falso): Promise<void> {
  for (let volta = 0; volta < 100; volta += 1) {
    if (falso.conexoes.fechadas === falso.conexoes.abertas) return
    await new Promise((pronto) => setTimeout(pronto, 5))
  }
}

test('lê o estado pelo Cloud e fecha a conexão', async () => {
  const falso = await cloudFalso({ armada: true })

  const estado = await central(falso).conversar((aberta) => aberta.ler())

  assert.deepEqual(estado, {
    armada: true,
    setoresAbertos: [],
    setoresAnulados: [],
  })
  assert.deepEqual(falso.comandos, ['estado'])
  await fechou(falso)
  assert.deepEqual(falso.conexoes, { abertas: 1, fechadas: 1 })
})

test('armar e desarmar de ponta a ponta, numa conexão por pedido', async () => {
  const falso = await cloudFalso()
  const alarme = new ComandarAlarme({ central: central(falso) })

  assert.equal((await alarme.executar('armar')).armada, true)
  assert.equal((await alarme.executar('desarmar')).armada, false)

  assert.deepEqual(falso.comandos, [
    'estado',
    'armar',
    'estado',
    'estado',
    'desarmar',
    'estado',
  ])
  await fechou(falso)
  assert.deepEqual(falso.conexoes, { abertas: 2, fechadas: 2 })
})

test('armar forçado de ponta a ponta: anula o setor aberto com o mapa da ANM 24 e arma', async () => {
  const falso = await cloudFalso({ abertos: 0x01 })
  const registro: string[] = []
  const alarme = new ComandarAlarme({ central: central(falso, { registro }) })

  const estado = await alarme.executar('armar')

  assert.equal(estado.armada, true)
  assert.deepEqual(estado.setoresAbertos, [1])
  assert.deepEqual(estado.setoresAnulados, [1])
  assert.deepEqual(falso.comandos, [
    'estado',
    'anular 010000',
    'armar',
    'estado',
  ])
  // O registro leva os comandos, e nunca a senha.
  assert.ok(registro.some((linha) => linha.includes('comando 42 01 00 00')))
  assert.ok(registro.every((linha) => !linha.includes(SENHA)))
})

test('o estado que chega aos pedaços é lido inteiro', async () => {
  const falso = await cloudFalso({ armada: true, aosPedacos: true })

  const estado = await central(falso).conversar((aberta) => aberta.ler())

  assert.equal(estado.armada, true)
})

test('a sobra de outra sessão à frente da resposta não atrapalha', async () => {
  const falso = await cloudFalso({ comSobra: true })
  const alarme = new ComandarAlarme({ central: central(falso) })

  assert.equal((await alarme.ler()).armada, false)
  assert.equal((await alarme.executar('armar')).armada, true)
  assert.deepEqual(falso.comandos, ['estado', 'estado', 'armar', 'estado'])
})

test('senha recusada pela central: erro de domínio, e a senha fora do registro', async () => {
  const falso = await cloudFalso({ senha: '9999' })
  const registro: string[] = []

  await assert.rejects(
    central(falso, { registro }).conversar((aberta) => aberta.ler()),
    (erro: unknown) =>
      erro instanceof CentralRecusouOComando &&
      erro.motivo === 'senha_incorreta',
  )
  assert.ok(registro.length > 0)
  assert.ok(registro.every((linha) => !linha.includes(SENHA)))
})

test('central ocupada com outro aparelho: diz isso, sem tentar outro canal', async () => {
  const canais: number[] = []
  const falso = await cloudFalso({
    conexao: (canal) => {
      canais.push(canal)
      return [0xe8]
    },
  })

  await assert.rejects(
    central(falso).conversar((aberta) => aberta.ler()),
    (erro: unknown) =>
      erro instanceof CentralDeAlarmeForaDeAlcance &&
      erro.motivo === 'central_ocupada',
  )
  assert.deepEqual(canais, [0x45])
})

test('desconectada pela rede: tenta pelo chip antes de desistir', async () => {
  const canais: number[] = []
  const falso = await cloudFalso({
    conexao: (canal) => {
      canais.push(canal)
      return [0xe4]
    },
  })

  await assert.rejects(
    central(falso).conversar((aberta) => aberta.ler()),
    (erro: unknown) =>
      erro instanceof CentralDeAlarmeForaDeAlcance &&
      erro.motivo === 'central_desconectada',
  )
  assert.deepEqual(canais, [0x45, 0x47])
})

test('pelo chip do celular a central atende', async () => {
  const falso = await cloudFalso({
    armada: true,
    conexao: (canal) => (canal === 0x47 ? [0x47] : [0xe4]),
  })

  const estado = await central(falso).conversar((aberta) => aberta.ler())

  assert.equal(estado.armada, true)
})

test('sem ninguém do outro lado: fora de alcance, sem resposta', async () => {
  const falso = await cloudFalso()
  const fechada = new CentralIntelbrasPeloCloud({
    mac: MAC,
    senha: SENHA,
    host: '127.0.0.1',
    // Uma porta onde ninguém escuta.
    porta: 1,
    prazoMs: 500,
  })

  await assert.rejects(
    fechada.conversar((aberta) => aberta.ler()),
    (erro: unknown) =>
      erro instanceof CentralDeAlarmeForaDeAlcance &&
      erro.motivo === 'sem_resposta',
  )
  // E a que existe continua atendendo: a fila não trava com a falha.
  const depois = await central(falso).conversar((aberta) => aberta.ler())
  assert.equal(depois.armada, false)
})

test('duas conversas ao mesmo tempo entram em fila, uma conexão por vez', async () => {
  const falso = await cloudFalso()
  const unica = central(falso)
  let abertasJuntas = 0
  let maximo = 0
  const conversa = (): Promise<void> =>
    unica.conversar(async (aberta) => {
      abertasJuntas += 1
      maximo = Math.max(maximo, abertasJuntas)
      await aberta.ler()
      abertasJuntas -= 1
    })

  await Promise.all([conversa(), conversa(), conversa()])

  assert.equal(maximo, 1)
  assert.equal(falso.conexoes.abertas, 3)
})

test('sem MAC ou sem senha no .env, não há central', () => {
  const avisos: string[] = []
  const registrar = (mensagem: string): void => {
    avisos.push(mensagem)
  }

  assert.equal(centralDoAmbiente({}, registrar), undefined)
  assert.equal(centralDoAmbiente({ ALARME_MAC: MAC }, registrar), undefined)
  assert.equal(
    centralDoAmbiente({ ALARME_MAC: '', ALARME_SENHA: SENHA }, registrar),
    undefined,
  )
  assert.deepEqual(avisos, [])
})

test('MAC ou senha tortos: avisa e segue sem alarme, sem derrubar o boot', () => {
  const avisos: string[] = []
  const registrar = (mensagem: string): void => {
    avisos.push(mensagem)
  }

  assert.equal(
    centralDoAmbiente({ ALARME_MAC: 'AA:BB', ALARME_SENHA: SENHA }, registrar),
    undefined,
  )
  assert.equal(
    centralDoAmbiente({ ALARME_MAC: MAC, ALARME_SENHA: 'abcd' }, registrar),
    undefined,
  )
  assert.equal(avisos.length, 2)
  assert.ok(avisos.every((aviso) => aviso.startsWith('alarme desligado')))
  assert.ok(
    centralDoAmbiente({ ALARME_MAC: MAC, ALARME_SENHA: SENHA }, registrar),
  )
})
