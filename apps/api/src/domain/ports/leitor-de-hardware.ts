import type { Hardware } from '../value-objects/perfil-de-maquina.js'

/**
 * O que a máquina tem: processador, RAM e placas de vídeo.
 *
 * Port porque ler isso é conversar com o sistema operacional (PowerShell,
 * registro, `nvidia-smi`), e a regra que decide o perfil não pode depender de
 * nada disso para ser testada.
 */
export interface LeitorDeHardware {
  ler(): Promise<Hardware>
}
