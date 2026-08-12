import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import {
  SERVICOS_CONHECIDOS,
  type LocalizadorDeVideo,
  type Navegador,
  type ServicoWeb,
} from '../../domain/ports/navegador.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import { ResolvedorDeIntencao } from '../../domain/services/resolvedor-de-intencao.js'
import { Enunciado } from '../../domain/value-objects/enunciado.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'
import { ProcessarEnunciado, type Desfecho } from './processar-enunciado.js'

/**
 * Tocar o primeiro resultado, e o recuo quando não dá.
 *
 * Os dois desfechos são legítimos; o que não pode existir é o agente dizer
 * "tocando" com a página de resultados na tela. Quem pede música espera
 * música e não confere — é onde a mentira de D20 sairia mais barata.
 */

class RelogioFalso implements Relogio {
  agora(): Date {
    return new Date('2026-08-12T12:00:00.000Z')
  }
}

class CasaVazia implements ControladorDeDispositivos {
  listar(): Promise<never[]> {
    return Promise.resolve([])
  }

  aplicar(): Promise<EstadoDoDispositivo> {
    return Promise.resolve(EstadoDoDispositivo.desligado())
  }
}

class NavegadorDeTeste implements Navegador {
  readonly abertos: string[] = []

  servicos(): readonly ServicoWeb[] {
    return SERVICOS_CONHECIDOS
  }

  buscar(servico: ServicoWeb, termo: string): Promise<void> {
    this.abertos.push(`busca:${servico.nome}:${termo}`)
    return Promise.resolve()
  }

  assistir(servico: ServicoWeb, id: string): Promise<void> {
    this.abertos.push(`video:${servico.nome}:${id}`)
    return Promise.resolve()
  }
}

function falado(desfecho: Desfecho): string {
  assert.equal(desfecho.tipo, 'responder')
  return desfecho.texto
}

function montar(localizador?: LocalizadorDeVideo) {
  const navegador = new NavegadorDeTeste()
  let contador = 0

  const processar = new ProcessarEnunciado({
    resolvedor: new ResolvedorDeIntencao(0.5),
    controlador: new CasaVazia(),
    rotinas: {
      listar: () => Promise.resolve([]),
      guardar: () => Promise.resolve(),
      esquecer: () => Promise.resolve(false),
    },
    registrarFato: {
      executar: () => {
        throw new Error('não deveria guardar fato aqui')
      },
    },
    navegador,
    ...(localizador === undefined ? {} : { localizador }),
    relogio: new RelogioFalso(),
    novoId: () => `id-${String(++contador)}`,
  })

  const dizer = (texto: string) =>
    processar.executar('sessao-1', Enunciado.de(texto))

  return { dizer, navegador }
}

const ACHOU: LocalizadorDeVideo = {
  primeiro: () => Promise.resolve('4_rv9Jmgc78'),
}

const NAO_ACHOU: LocalizadorDeVideo = {
  primeiro: () => Promise.resolve(undefined),
}

test('achando o vídeo, abre o vídeo e diz que está tocando', async () => {
  const { dizer, navegador } = montar(ACHOU)

  const desfecho = await dizer('toque no youtube grande é o senhor')

  assert.deepEqual(navegador.abertos, ['video:YouTube:4_rv9Jmgc78'])
  assert.match(falado(desfecho), /tocando/i)
})

test('sem achar o vídeo, abre a busca e admite que não escolheu', async () => {
  const { dizer, navegador } = montar(NAO_ACHOU)

  const desfecho = await dizer('toque no youtube grande é o senhor')

  assert.deepEqual(navegador.abertos, ['busca:YouTube:grande é o senhor'])
  // A frase é outra, e precisa ser: "tocando" aqui seria mentira.
  assert.doesNotMatch(falado(desfecho), /tocando/i)
  assert.match(falado(desfecho), /não escolhi/i)
})

test('sem localizador nenhum, o comportamento é o mesmo do recuo', async () => {
  const { dizer, navegador } = montar()

  const desfecho = await dizer('procure no youtube grande é o senhor')

  assert.deepEqual(navegador.abertos, ['busca:YouTube:grande é o senhor'])
  assert.match(falado(desfecho), /não escolhi/i)
})

test('sem termo, abre a página inicial sem procurar vídeo', async () => {
  const { dizer, navegador } = montar(ACHOU)

  const desfecho = await dizer('abra o youtube')

  assert.deepEqual(navegador.abertos, ['busca:YouTube:'])
  assert.match(falado(desfecho), /abrindo/i)
})

test('vídeo que não abre não derruba o pedido — cai na busca', async () => {
  const { dizer, navegador } = montar(ACHOU)
  navegador.assistir = () => Promise.reject(new Error('sem navegador'))

  const desfecho = await dizer('toque no youtube grande é o senhor')

  assert.deepEqual(navegador.abertos, ['busca:YouTube:grande é o senhor'])
  assert.match(falado(desfecho), /não escolhi/i)
})
