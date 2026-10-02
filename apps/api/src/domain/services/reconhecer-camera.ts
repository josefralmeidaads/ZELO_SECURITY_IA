/**
 * Uma câmera salva, com a senha — só a API a vê assim. O painel recebe a
 * mesma câmera sem a senha (`temSenha`).
 */
export interface CameraSalva {
  readonly id: string
  readonly nome: string
  readonly tipo: 'yoosee' | 'rtsp'
  /** Yoosee: o id do aparelho na conta. Ausente: o padrão da ponte. */
  readonly dispositivo?: string
  readonly ip?: string
  readonly porta?: number
  readonly caminho?: string
  readonly usuario?: string
  readonly senha?: string
  readonly transporte?: 'udp' | 'tcp'
  readonly mac?: string
  readonly fabricante?: string
  readonly modelo?: string
  readonly zonaDaPorta?: string
  /** A zona de invasão: quem pisa nela dispara a sirene (2026-10-02). */
  readonly zonaDeInvasao?: string
  /**
   * Zona desenhada, mas desligada (2026-10-02): fica salva e some da ponte —
   * vigiar só com a da porta, só com a de invasão, ou com as duas.
   */
  readonly zonaDaPortaDesligada?: boolean
  readonly zonaDeInvasaoDesligada?: boolean
  readonly abaixar?: boolean
  /**
   * O que a câmera vigia (2026-10-02): pessoas, veículos ou os dois.
   * Ausente: vigia.
   */
  readonly vigiarPessoas?: boolean
  readonly vigiarVeiculos?: boolean
}

/** O que a busca viu de uma câmera na rede. */
export interface CameraVista {
  readonly ip: string
  readonly mac?: string
}

/**
 * O endereço RTSP, com usuário e senha escapados.
 *
 * Escapar é o que faz `Semana@1` funcionar: sem isso o `@` da senha vira o
 * separador do endereço, e a câmera recebe outro usuário. Medido na Entrada.
 */
export function urlRtsp(camera: CameraSalva): string | undefined {
  if (camera.tipo !== 'rtsp' || camera.ip === undefined) return undefined
  const usuario = camera.usuario ?? ''
  const credencial =
    usuario === ''
      ? ''
      : `${encodeURIComponent(usuario)}:${encodeURIComponent(camera.senha ?? '')}@`
  const caminho = camera.caminho ?? '/onvif1'
  return `rtsp://${credencial}${camera.ip}:${String(camera.porta ?? 554)}${caminho.startsWith('/') ? caminho : `/${caminho}`}`
}

/**
 * O prefixo de MAC da Gwell, que fabrica as Yoosee — as duas da casa (Entrada
 * `1c:4e:a2:d1:26:08`, Quintal `1c:4e:a2:b2:20:e1`) começam por ele.
 */
const PREFIXO_DA_YOOSEE = '1c:4e:a2'

export function ehYoosee(mac: string | undefined): boolean {
  return mac !== undefined && normalizarMac(mac).startsWith(PREFIXO_DA_YOOSEE)
}

/** `1C-4E-A2-D1-26-08` e `1c:4e:a2:d1:26:08` são o mesmo aparelho. */
export function normalizarMac(mac: string): string {
  return mac.trim().toLowerCase().replace(/-/g, ':')
}

/**
 * A câmera salva que é esta vista na rede — pelo MAC, que não muda; ou pelo
 * IP, quando a salva não tem MAC.
 *
 * O MAC manda porque o IP muda: o roteador dá outro endereço depois de uma
 * queda de luz, e é aí que a câmera "some". O número de série do ONVIF não
 * serve — a Yoosee da Entrada responde `0000000`.
 */
export function cameraSalvaDe(
  vista: CameraVista,
  salvas: readonly CameraSalva[],
): CameraSalva | undefined {
  const mac = vista.mac === undefined ? undefined : normalizarMac(vista.mac)
  if (mac !== undefined) {
    const pelaMac = salvas.find(
      (salva) => salva.mac !== undefined && normalizarMac(salva.mac) === mac,
    )
    if (pelaMac !== undefined) return pelaMac
  }
  return salvas.find(
    (salva) =>
      salva.tipo === 'rtsp' && salva.mac === undefined && salva.ip === vista.ip,
  )
}

/**
 * As câmeras salvas que mudaram de IP: a busca as achou pelo MAC noutro
 * endereço. Devolve só as que mudaram, já com o IP novo.
 */
export function reenderecar(
  vistas: readonly CameraVista[],
  salvas: readonly CameraSalva[],
): CameraSalva[] {
  const mudadas: CameraSalva[] = []
  for (const vista of vistas) {
    const salva = cameraSalvaDe(vista, salvas)
    if (salva !== undefined && salva.tipo === 'rtsp' && salva.ip !== vista.ip) {
      mudadas.push({ ...salva, ip: vista.ip })
    }
  }
  return mudadas
}
