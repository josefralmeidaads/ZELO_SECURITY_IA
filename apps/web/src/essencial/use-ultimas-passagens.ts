import type { PassagemDaCamera } from '@zelo/contracts'
import { useState } from 'react'

import { useNotificacoes } from '../use-notificacoes.js'

/** Quantas passagens a tela inicial do console mostra. */
const QUANTAS = 8

/** A mais nova primeira; empate pelo id, para a ordem não pular. */
function maisNovaPrimeiro(a: PassagemDaCamera, b: PassagemDaCamera): number {
  return b.em.localeCompare(a.em) || b.id.localeCompare(a.id)
}

/**
 * As últimas passagens com foto — gente e veículo juntos, as mesmas que o push
 * e o WhatsApp avisaram — para a tela inicial do console (spec E5).
 *
 * Um socket `/notificacoes` só (o `useRecentes` abre um por tipo): pede as
 * duas listas a cada abertura, e cada passagem nova entra no topo pelo
 * evento `passagem`. Só existe com a tela inicial aberta.
 */
export function useUltimasPassagens(): PassagemDaCamera[] | undefined {
  const [porTipo, setPorTipo] = useState<{
    pessoa?: PassagemDaCamera[]
    veiculo?: PassagemDaCamera[]
  }>({})

  useNotificacoes({
    aoAbrir: (pedir) => {
      pedir({ tipo: 'passagens.recentes', de: 'pessoa' })
      pedir({ tipo: 'passagens.recentes', de: 'veiculo' })
    },
    aoEvento: (evento) => {
      if (evento.tipo === 'recentes') {
        setPorTipo((antes) => ({ ...antes, [evento.de]: evento.passagens }))
      } else if (evento.tipo === 'passagem' && evento.temFoto) {
        const de = evento.veiculo === undefined ? 'pessoa' : 'veiculo'
        setPorTipo((antes) => {
          const lista = antes[de]
          if (lista === undefined) return antes
          const ja = lista.some((outra) => outra.id === evento.id)
          return {
            ...antes,
            [de]: ja
              ? lista.map((outra) => (outra.id === evento.id ? evento : outra))
              : [evento, ...lista],
          }
        })
      }
    },
  })

  if (porTipo.pessoa === undefined && porTipo.veiculo === undefined) {
    return undefined
  }
  return [...(porTipo.pessoa ?? []), ...(porTipo.veiculo ?? [])]
    .filter((passagem) => passagem.temFoto)
    .sort(maisNovaPrimeiro)
    .slice(0, QUANTAS)
}
