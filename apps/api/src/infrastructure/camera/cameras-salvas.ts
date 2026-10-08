import { randomUUID } from 'node:crypto'

import type { CameraConfigurada } from '@zelo/contracts'

import {
  urlRtsp,
  type CameraSalva,
} from '../../domain/services/reconhecer-camera.js'
import type { Guardado } from '../notificacao/aviso-por-push.js'

const LISTA = 'camera.lista'
const ATIVA = 'camera.ativa'

/**
 * A Entrada de sempre, pela DLL da Yoosee: é a câmera de quem nunca abriu o
 * "Config. Câmera", e o `dispositivo` vazio deixa a ponte usar o do `.env`.
 */
const ENTRADA: CameraSalva = { id: 'entrada', nome: 'Entrada', tipo: 'yoosee' }

/** O que a ponte precisa para abrir a câmera — a mensagem `fonte`. */
export type FonteDaCamera = (
  | { camera: 'yoosee'; nome: string; dispositivo?: string }
  | {
      camera: 'rtsp'
      nome: string
      url: string
      /** Ausente: o da ponte (UDP, o único que a Yoosee aceita). */
      transporte?: 'udp' | 'tcp'
    }
) & {
  id: string
  zonaDaPorta?: string
  zonaDeInvasao?: string
  /** Vazia ou ausente: a ponte não ignora nada. */
  zonaDeIgnorar?: string
  abaixar?: boolean
  /** Só quando `false`: ausente, a ponte vigia. */
  vigiarPessoas?: boolean
  vigiarVeiculos?: boolean
}

/**
 * As câmeras do "Config. Câmera", nas preferências do banco local.
 *
 * **A senha fica aqui, no SQLite desta máquina** (`dados/`, fora do Git),
 * como a sessão do WhatsApp e a da Alexa. Ela nunca volta ao painel — só
 * `temSenha`.
 */
export class CamerasSalvas {
  readonly #guardado: Guardado

  constructor(guardado: Guardado) {
    this.#guardado = guardado
  }

  listar(): CameraSalva[] {
    const salvas = this.#guardado.ler(LISTA)
    if (salvas === null) return [ENTRADA]
    const lista = JSON.parse(salvas) as CameraSalva[]
    return lista.length === 0 ? [ENTRADA] : lista
  }

  ativa(): CameraSalva {
    const lista = this.listar()
    const id = this.#guardado.ler(ATIVA)
    return lista.find((camera) => camera.id === id) ?? lista[0] ?? ENTRADA
  }

  /** Nova (sem `id`) ou editada. Senha vazia na edição mantém a salva. */
  salvar(camera: Omit<CameraSalva, 'id'> & { id?: string }): CameraSalva {
    const lista = this.listar()
    const antiga = lista.find((salva) => salva.id === camera.id)
    const senha =
      camera.senha === undefined || camera.senha === ''
        ? antiga?.senha
        : camera.senha
    const nova: CameraSalva = {
      ...antiga,
      ...camera,
      id: camera.id ?? randomUUID(),
      ...(senha === undefined ? {} : { senha }),
    }
    this.#gravar(
      antiga === undefined
        ? [...lista, nova]
        : lista.map((salva) => (salva.id === nova.id ? nova : salva)),
    )
    return nova
  }

  /** Troca a salva por esta, inteira — o que a edição não tira, isto tira. */
  trocar(camera: CameraSalva): void {
    this.#gravar(
      this.listar().map((salva) => (salva.id === camera.id ? camera : salva)),
    )
  }

  ativar(id: string): CameraSalva | undefined {
    const camera = this.listar().find((salva) => salva.id === id)
    if (camera !== undefined) this.#guardado.gravar(ATIVA, id)
    return camera
  }

  /** Remover a ativa não: a ponte ficaria sem saber o que abrir. */
  remover(id: string): boolean {
    if (this.ativa().id === id) return false
    this.#gravar(this.listar().filter((salva) => salva.id !== id))
    return true
  }

  paraPainel(): CameraConfigurada[] {
    const ativa = this.ativa().id
    return this.listar().map(({ senha, ...camera }) => ({
      ...camera,
      ativa: camera.id === ativa,
      temSenha: senha !== undefined && senha !== '',
    }))
  }

  fonte(camera: CameraSalva = this.ativa()): FonteDaCamera {
    // Sempre explícitas: vazia é "sem zona" na ponte. Ausente, ela usaria a
    // do `.env` — e apagar a zona no painel não apagava (2026-10-02).
    const extras = {
      id: camera.id,
      // A Entrada sem desenho segue com a zona do `.env`, que foi medida
      // nela (ausente, a ponte usa a do `.env`). Nas outras, sem desenho é sem
      // zona — a do `.env` caía no chão errado.
      ...(camera.zonaDaPortaDesligada === true
        ? { zonaDaPorta: '' }
        : camera.zonaDaPorta !== undefined
          ? { zonaDaPorta: camera.zonaDaPorta }
          : camera.id === ENTRADA.id
            ? {}
            : { zonaDaPorta: '' }),
      zonaDeInvasao:
        camera.zonaDeInvasaoDesligada === true
          ? ''
          : (camera.zonaDeInvasao ?? ''),
      // Sempre presente, como a de invasão: o `definirZona` da ponte troca o
      // campo no lugar, e a fonte seguinte compara igual (spec E3.6).
      zonaDeIgnorar:
        camera.zonaDeIgnorarDesligada === true
          ? ''
          : (camera.zonaDeIgnorar ?? ''),
      ...(camera.abaixar === true ? { abaixar: true } : {}),
      ...(camera.vigiarPessoas === false ? { vigiarPessoas: false } : {}),
      ...(camera.vigiarVeiculos === false ? { vigiarVeiculos: false } : {}),
    }
    const url = urlRtsp(camera)
    if (url !== undefined) {
      return {
        camera: 'rtsp',
        nome: camera.nome,
        url,
        // O transporte escolhido no painel só valia no teste: a ponte abria
        // tudo em UDP, e o DVR Intelbras pixelava (2026-10-05).
        ...(camera.transporte === undefined
          ? {}
          : { transporte: camera.transporte }),
        ...extras,
      }
    }
    return {
      camera: 'yoosee',
      nome: camera.nome,
      ...(camera.dispositivo === undefined
        ? {}
        : { dispositivo: camera.dispositivo }),
      ...extras,
    }
  }

  /** Todas, cada uma com a fonte que a ponte precisa para abri-la. */
  fontes(): FonteDaCamera[] {
    return this.listar().map((camera) => this.fonte(camera))
  }

  #gravar(lista: CameraSalva[]): void {
    this.#guardado.gravar(LISTA, JSON.stringify(lista))
  }
}
