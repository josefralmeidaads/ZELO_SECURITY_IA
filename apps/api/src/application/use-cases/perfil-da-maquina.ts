import { PerfilDesconhecido } from '../../domain/errors/perfil-desconhecido.js'
import type { LeitorDeHardware } from '../../domain/ports/leitor-de-hardware.js'
import type { Relogio } from '../../domain/ports/relogio.js'
import type { RepositorioDePerfil } from '../../domain/ports/repositorio-de-perfil.js'
import { avaliarMaquina } from '../../domain/services/avaliar-maquina.js'
import type {
  AvaliacaoDaMaquina,
  Hardware,
  MaquinaEmulada,
  PerfilDeMaquina,
  PerfilGravado,
  VideoNa,
} from '../../domain/value-objects/perfil-de-maquina.js'

export interface DependenciasDoPerfil {
  readonly leitor: LeitorDeHardware
  readonly repositorio: RepositorioDePerfil
  readonly relogio: Relogio
}

export interface OpcoesDoPerfil {
  readonly emulada: MaquinaEmulada | null
  readonly video: VideoNa
}

/**
 * O botão "avaliar esta máquina", a emulação e a escolha do perfil.
 *
 * Gravar o perfil é o que o aplica: o `infra/dev.mjs` vigia o arquivo e
 * reinicia a câmera, a voz e a API com as peças e os tetos novos. Por isso
 * aqui só se grava — trocar peça de dentro da API seria descarregar modelo da
 * GPU no meio de uma resposta.
 */
export class PerfilDaMaquina {
  #real: Hardware | undefined
  #ultima: AvaliacaoDaMaquina | undefined

  constructor(private readonly deps: DependenciasDoPerfil) {}

  /** A última avaliação desta execução, sem ler o sistema de novo. */
  get ultima(): AvaliacaoDaMaquina | undefined {
    return this.#ultima
  }

  gravado(): PerfilGravado | null {
    return this.deps.repositorio.ler()
  }

  /**
   * Lê o hardware (só na primeira vez, ou quando `relerHardware`) e avalia —
   * esta máquina ou a de cliente que ela emula.
   */
  async avaliar(
    emulada: MaquinaEmulada | null = null,
    relerHardware = false,
  ): Promise<AvaliacaoDaMaquina> {
    if (this.#real === undefined || relerHardware) {
      this.#real = await this.deps.leitor.ler()
    }
    this.#ultima = avaliarMaquina(this.#real, emulada)
    return this.#ultima
  }

  /**
   * Grava o perfil com os limites da máquina avaliada (a real ou a emulada).
   * Escolher um perfil que não cabe é permitido — quem escolhe viu o motivo
   * na tela —, e os limites gravados são os que a avaliação deu para ele.
   */
  async escolher(
    perfil: PerfilDeMaquina,
    opcoes: OpcoesDoPerfil,
  ): Promise<PerfilGravado> {
    const ultima = this.#ultima
    const avaliacao =
      ultima !== undefined && ultima.emulada === opcoes.emulada
        ? ultima
        : await this.avaliar(opcoes.emulada)
    const limites = avaliacao.perfis.find((item) => item.perfil === perfil)
    if (limites === undefined) throw new PerfilDesconhecido(perfil)

    const gravado: PerfilGravado = {
      perfil,
      escolhidoEm: this.deps.relogio.agora().toISOString(),
      recomendado: avaliacao.recomendado,
      componentes: limites.componentes,
      modeloDeConversa: limites.modeloDeConversa,
      ondeOuve: limites.ondeOuve,
      cameras: limites.cameras,
      camerasComDeteccao: limites.camerasComDeteccao,
      deteccoesTotais: limites.deteccoesTotais,
      threadsDoYolo: limites.threadsDoYolo,
      rastreador: limites.rastreador,
      // Emulando sem placa, a GPU some do processo da câmera: o vídeo só tem o
      // processador. Numa máquina real sem NVIDIA vale a escolha — a placa AMD
      // ou Intel ainda pode decodificar o vídeo.
      video:
        opcoes.emulada !== null && avaliacao.placa === null
          ? 'cpu'
          : opcoes.video,
      emulada: opcoes.emulada,
      nucleosEmulados:
        opcoes.emulada === null ? null : avaliacao.hardware.threads,
      semPlaca: opcoes.emulada !== null && avaliacao.placa === null,
    }
    this.deps.repositorio.gravar(gravado)
    return gravado
  }
}
