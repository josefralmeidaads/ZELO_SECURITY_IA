import { Dispositivo } from '../../domain/entities/dispositivo.js'
import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { Comando } from '../../domain/value-objects/comando.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'

/**
 * Uma casa de mentira, com as armadilhas da casa de verdade.
 *
 * Duas luzes na sala existem de propósito: é o caso que obriga o
 * `ResolvedorDeIntencao` a perguntar em vez de adivinhar. E a tomada da
 * varanda nasce sem resposta porque "dispositivo offline" é o estado que mais
 * aparece na prática e o que menos costuma ser testado.
 *
 * Fase 7 troca isto por Home Assistant + LocalTuya. Nenhum caso de uso muda.
 */
const CASA: readonly Dispositivo[] = [
  Dispositivo.de({
    id: 'luz-sala-teto',
    nome: 'luz do teto',
    comodo: 'sala',
    tipo: 'luz',
  }),
  Dispositivo.de({
    id: 'luz-sala-abajur',
    nome: 'abajur do canto',
    comodo: 'sala',
    tipo: 'luz',
  }),
  Dispositivo.de({
    id: 'luz-cozinha',
    nome: 'luz da cozinha',
    comodo: 'cozinha',
    tipo: 'luz',
  }),
  Dispositivo.de({
    id: 'luz-quarto',
    nome: 'luz do quarto',
    comodo: 'quarto',
    tipo: 'luz',
  }),
  Dispositivo.de({
    id: 'tomada-varanda',
    nome: 'tomada da varanda',
    comodo: 'varanda',
    tipo: 'tomada',
    estado: EstadoDoDispositivo.inalcancavel(),
  }),
]

export class ControladorFalso implements ControladorDeDispositivos {
  private readonly estados = new Map<string, EstadoDoDispositivo>(
    CASA.map((dispositivo) => [dispositivo.id, dispositivo.estado]),
  )

  /** Latência simulada. A casa real não responde de graça; o teste também não deveria achar que sim. */
  constructor(private readonly atrasoMs = 0) {}

  async listar(): Promise<Dispositivo[]> {
    await this.esperar()
    return CASA.map((dispositivo) =>
      dispositivo.comEstado(
        this.estados.get(dispositivo.id) ?? dispositivo.estado,
      ),
    )
  }

  async aplicar(comando: Comando): Promise<EstadoDoDispositivo> {
    await this.esperar()

    const atual = this.estados.get(comando.dispositivoId)
    if (atual === undefined || !atual.alcancavel) {
      return EstadoDoDispositivo.inalcancavel(atual?.ligado ?? false)
    }

    const novo =
      comando.acao === 'ligar'
        ? EstadoDoDispositivo.ligado()
        : EstadoDoDispositivo.desligado()
    this.estados.set(comando.dispositivoId, novo)
    return novo
  }

  private async esperar(): Promise<void> {
    if (this.atrasoMs > 0) {
      await new Promise((pronto) => setTimeout(pronto, this.atrasoMs))
    }
  }
}
