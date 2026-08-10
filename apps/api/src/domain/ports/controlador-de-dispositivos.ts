import type { Dispositivo } from '../entities/dispositivo.js'
import type { Comando } from '../value-objects/comando.js'
import type { EstadoDoDispositivo } from '../value-objects/estado-do-dispositivo.js'

/**
 * A casa, vista pelo domínio.
 *
 * Home Assistant e LocalTuya entram na fase 7 como implementações desta port,
 * sem tocar em caso de uso nenhum (OCP). Até lá o falso ocupa o lugar — e a
 * ordem existe para isso: a fase 7 é folha, nada depende dela.
 */
export interface ControladorDeDispositivos {
  listar(): Promise<Dispositivo[]>

  /** Devolve o estado do alvo depois da ação — não o que se esperava dele. */
  aplicar(comando: Comando): Promise<EstadoDoDispositivo>
}
