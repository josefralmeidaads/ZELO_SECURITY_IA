import type {
  ComandoExecutado,
  EtapaMedida,
  Interacao as InteracaoDTO,
} from '@zelo/contracts'

import type { Interacao } from '../../domain/entities/interacao.js'
import { alvoDaEtapa } from '../../domain/value-objects/orcamento-de-latencia.js'

/**
 * Agregado → DTO do painel.
 *
 * Mora na infraestrutura porque é tradução para transporte. O domínio não
 * conhece o formato do WebSocket, e o painel não conhece o agregado — o que
 * viaja entre eles é este contrato.
 */
export function paraDTO(interacao: Interacao): InteracaoDTO {
  const intencao = interacao.intencao

  // O nome amigável do alvo só existe na intenção resolvida. Sem ela, o id é
  // a única verdade disponível — melhor mostrar o id do que inventar um nome.
  const nomePorId = new Map<string, string>()
  if (intencao?.tipo === 'comando') {
    nomePorId.set(intencao.alvo.id, intencao.alvo.nome)
  }

  const comandos: ComandoExecutado[] = interacao.comandos.map((comando) => ({
    acao: comando.acao,
    dispositivoId: comando.dispositivoId,
    dispositivo: nomePorId.get(comando.dispositivoId) ?? comando.dispositivoId,
  }))

  const etapas: EtapaMedida[] = interacao.etapas
    .filter((etapa) => etapa.duracaoMs !== undefined)
    .map((etapa) => {
      const alvoMs = alvoDaEtapa(etapa.nome)
      return {
        nome: etapa.nome,
        duracaoMs: etapa.duracaoMs ?? 0,
        ...(alvoMs === undefined ? {} : { alvoMs }),
      }
    })

  return {
    id: interacao.id,
    sessaoId: interacao.sessaoId,
    iniciadaEm: interacao.iniciadaEm.toISOString(),
    enunciado: interacao.enunciado.texto,
    ...(interacao.enunciado.confianca === undefined
      ? {}
      : { confianca: interacao.enunciado.confianca }),
    ...(intencao === undefined ? {} : { intencao: intencao.tipo }),
    resposta: interacao.resposta,
    resultado: interacao.resultado ?? 'abandonada',
    comandos,
    etapas,
    origem: intencao?.tipo === 'conversa' ? 'llm' : 'dominio',
    fatosUsados: interacao.fatosUsados,
    ...(interacao.roteamento === undefined
      ? {}
      : {
          roteamento: {
            destino: interacao.roteamento.destino,
            motivo: interacao.roteamento.motivo,
          },
        }),
  }
}
