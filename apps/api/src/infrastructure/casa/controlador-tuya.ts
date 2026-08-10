import { z } from 'zod'

import { Dispositivo } from '../../domain/entities/dispositivo.js'
import { Rotina } from '../../domain/entities/rotina.js'
import type { ControladorDeDispositivos } from '../../domain/ports/controlador-de-dispositivos.js'
import type { RepositorioDeRotinas } from '../../domain/ports/repositorio-de-rotinas.js'
import type { Comando } from '../../domain/value-objects/comando.js'
import { EstadoDoDispositivo } from '../../domain/value-objects/estado-do-dispositivo.js'

const DispositivoDaPonteSchema = z.object({
  id: z.string(),
  nome: z.string(),
  comodo: z.string(),
  tipo: z.enum(['luz', 'tomada']),
  ligado: z.boolean(),
  alcancavel: z.boolean(),
})

const ListaSchema = z.object({
  dispositivos: z.array(DispositivoDaPonteSchema),
})

const ResultadoSchema = z.object({
  ligado: z.boolean(),
  alcancavel: z.boolean(),
})

const RotinaSchema = z.object({
  id: z.string(),
  nome: z.string(),
  frases: z.array(z.string()),
  acoes: z.array(
    z.object({
      dispositivoId: z.string(),
      acao: z.enum(['ligar', 'desligar']),
    }),
  ),
})

const RotinasSchema = z.object({ rotinas: z.array(RotinaSchema) })

/**
 * A casa de verdade — D21 (docs/decisoes.md).
 *
 * Fala com a ponte Python em `integrations/tuya/`, que mantém a conexão viva
 * com cada lâmpada. A ponte existe porque o TuyAPI do Node para no protocolo
 * 3.3 e a lâmpada desta casa é 3.5.
 *
 * **Nada aqui supõe.** `aplicar` devolve o estado que a lâmpada reportou
 * depois da ação, e quando a ponte não responde o estado volta como
 * inalcançável — nunca como sucesso. Hardware real desobedece: a lâmpada cai
 * da rede, o firmware trava, o roteador reinicia.
 */
export class ControladorTuya implements ControladorDeDispositivos {
  constructor(
    private readonly ponte: string,
    private readonly buscar: typeof fetch = fetch,
    /** Curto de propósito: D6 tirou o dispositivo do caminho crítico, mas o
     *  agente ainda espera esta resposta para dizer o que aconteceu. */
    private readonly tempoLimiteMs = 6_000,
  ) {}

  async listar(): Promise<Dispositivo[]> {
    const dados = await this.pedir('/dispositivos', ListaSchema)
    if (dados === undefined) return []

    return dados.dispositivos.map((item) =>
      Dispositivo.de({
        id: item.id,
        nome: item.nome,
        comodo: item.comodo,
        tipo: item.tipo,
        estado: item.alcancavel
          ? item.ligado
            ? EstadoDoDispositivo.ligado()
            : EstadoDoDispositivo.desligado()
          : EstadoDoDispositivo.inalcancavel(item.ligado),
      }),
    )
  }

  async aplicar(comando: Comando): Promise<EstadoDoDispositivo> {
    try {
      const resposta = await this.buscar(`${this.ponte}/comando`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          dispositivoId: comando.dispositivoId,
          ligar: comando.acao === 'ligar',
        }),
        signal: AbortSignal.timeout(this.tempoLimiteMs),
      })

      if (!resposta.ok) return EstadoDoDispositivo.inalcancavel()

      const resultado = ResultadoSchema.parse(await resposta.json())
      if (!resultado.alcancavel) {
        return EstadoDoDispositivo.inalcancavel(resultado.ligado)
      }
      return resultado.ligado
        ? EstadoDoDispositivo.ligado()
        : EstadoDoDispositivo.desligado()
    } catch {
      // Ponte fora do ar é o mesmo que dispositivo sem resposta, do ponto de
      // vista de quem perguntou: o comando não chegou à lâmpada.
      return EstadoDoDispositivo.inalcancavel()
    }
  }

  private async pedir<T>(
    caminho: string,
    esquema: z.ZodType<T>,
  ): Promise<T | undefined> {
    try {
      const resposta = await this.buscar(`${this.ponte}${caminho}`, {
        signal: AbortSignal.timeout(this.tempoLimiteMs),
      })
      if (!resposta.ok) return undefined
      return esquema.parse(await resposta.json())
    } catch {
      // Casa vazia em vez de exceção: sem a ponte, o `ResolvedorDeIntencao`
      // responde "não encontrei esse dispositivo" — que é verdade e é útil.
      // Derrubar a conversa inteira porque uma lâmpada sumiu, não.
      return undefined
    }
  }
}

/**
 * As rotinas, lidas da mesma ponte.
 *
 * Classe separada, e não um segundo método no `ControladorTuya`, porque as
 * duas ports têm um `listar()` que significa coisas diferentes — juntá-las
 * obrigaria a batizar um dos dois de `listarRotinas`, e método com nome
 * torcido para caber numa interface é sinal de que são duas
 * responsabilidades.
 */
export class RotinasDaPonte implements RepositorioDeRotinas {
  constructor(
    private readonly ponte: string,
    private readonly buscar: typeof fetch = fetch,
    private readonly tempoLimiteMs = 6_000,
  ) {}

  async listar(): Promise<readonly Rotina[]> {
    try {
      const resposta = await this.buscar(`${this.ponte}/rotinas`, {
        signal: AbortSignal.timeout(this.tempoLimiteMs),
      })
      if (!resposta.ok) return []

      const dados = RotinasSchema.parse(await resposta.json())
      return dados.rotinas.map((item) =>
        Rotina.de({
          id: item.id,
          nome: item.nome,
          frases: item.frases,
          acoes: item.acoes,
        }),
      )
    } catch {
      // Sem rotinas, "boa noite" volta a ser conversa. Degrada, não quebra.
      return []
    }
  }
}
