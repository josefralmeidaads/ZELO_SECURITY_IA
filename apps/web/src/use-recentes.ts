import type { PassagemDaCamera } from '@zelo/contracts'
import { useState } from 'react'

import { useNotificacoes, type Enviar } from './use-notificacoes.js'

/**
 * As passagens recentes de gente ou de veículo — **as mesmas que o push e o
 * WhatsApp avisaram**, nomeadas ou não. Pedido do Jose em 2026-10-05: o
 * celular recebia todos os carros e o painel do PC só mostrava as placas
 * lidas com certeza; e a Chamada só quem ainda não tinha nome.
 *
 * Abre só quando alguém quer ver (`ligado`): a lista pede as fotos de dezenas
 * de passagens. Depois de aberta, cada passagem nova ou mudada chega pelo
 * mesmo socket (o evento `passagem`) e entra no topo. O socket volta sozinho
 * (`useNotificacoes`), e cada volta pede a lista de novo.
 */
export function useRecentes(
  de: 'pessoa' | 'veiculo',
  ligado: boolean,
): {
  passagens: PassagemDaCamera[] | undefined
  enviar: Enviar
} {
  const [passagens, setPassagens] = useState<PassagemDaCamera[] | undefined>()

  const { enviar } = useNotificacoes({
    ligado,
    aoAbrir: (pedir) => {
      pedir({ tipo: 'passagens.recentes', de })
    },
    aoEvento: (evento) => {
      if (evento.tipo === 'recentes' && evento.de === de) {
        setPassagens(evento.passagens)
      } else if (evento.tipo === 'passagem') {
        if ((evento.veiculo !== undefined) !== (de === 'veiculo')) return
        if (!evento.temFoto) return
        setPassagens((antes) => {
          if (antes === undefined) return antes
          const ja = antes.some((outra) => outra.id === evento.id)
          return ja
            ? antes.map((outra) => (outra.id === evento.id ? evento : outra))
            : [evento, ...antes]
        })
      }
    },
  })

  return { passagens, enviar }
}
