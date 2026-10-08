import type {
  AudioDoPipeline,
  Diagnostico,
  EscolhaDeAudio,
  VozAtiva,
} from '@zelo/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'

import { AltoFalante } from '../alto-falante.js'
import { ligar, type Ligacao } from '../api.js'

/** O painel está aberto de outro aparelho (o celular), e não do notebook? */
function ehOutroAparelho(): boolean {
  const local = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
  return !local.has(window.location.hostname)
}

export interface EstadoDoConsole {
  readonly conectado: boolean
  readonly diagnostico: Diagnostico | undefined
  readonly voz: VozAtiva | undefined
  /** A internet **da máquina do Zelo**; `undefined` até a API dizer. */
  readonly internet: boolean | undefined
  readonly audio: AudioDoPipeline | undefined
  readonly escolhaDeAudio: EscolhaDeAudio | undefined
  /** Chegou um aviso falado e o navegador ainda não liberou o som. */
  readonly somBloqueado: boolean
  readonly escolherDispositivo: (escolha: EscolhaDeAudio) => void
}

/**
 * O `/eventos` do console do `essencial` (spec E5): o `usePainel` sem o que o
 * perfil não tem — microfone, escuta, conversa, memória, frases, autorização
 * da nuvem, forma de onda. Fica o diagnóstico (alarme, voz ativa), a
 * internet, a escolha da saída de áudio e **os avisos falados** neste
 * aparelho: no celular, a frase da campainha sai como sempre saiu; no
 * notebook, ela já saiu nas caixas, e não toca de novo.
 *
 * Nada aqui roda em repouso: estado só muda quando a API manda.
 */
export function useConsole(): EstadoDoConsole {
  const [conectado, setConectado] = useState(false)
  const [diagnostico, setDiagnostico] = useState<Diagnostico | undefined>()
  const [voz, setVoz] = useState<VozAtiva | undefined>()
  const [internet, setInternet] = useState<boolean | undefined>()
  const [audio, setAudio] = useState<AudioDoPipeline | undefined>()
  const [escolhaDeAudio, setEscolhaDeAudio] = useState<
    EscolhaDeAudio | undefined
  >()
  const [somBloqueado, setSomBloqueado] = useState(false)
  const altoFalante = useRef<AltoFalante>(new AltoFalante())
  const identidade = useRef<string | undefined>(undefined)
  const ligacao = useRef<Ligacao | undefined>(undefined)

  // Qualquer toque libera o som (o iPhone só deixa sair depois de um gesto),
  // e a volta da Tela de Início também — o iOS suspende o áudio em fundo.
  useEffect(() => {
    const liberar = (): void => {
      altoFalante.current.preparar()
      setSomBloqueado(false)
    }
    const aoVoltar = (): void => {
      if (document.visibilityState === 'visible') liberar()
    }
    const opcoes = { capture: true, passive: true } as const
    document.addEventListener('pointerdown', liberar, opcoes)
    document.addEventListener('touchend', liberar, opcoes)
    document.addEventListener('keydown', liberar, opcoes)
    document.addEventListener('visibilitychange', aoVoltar)
    return () => {
      document.removeEventListener('pointerdown', liberar, opcoes)
      document.removeEventListener('touchend', liberar, opcoes)
      document.removeEventListener('keydown', liberar, opcoes)
      document.removeEventListener('visibilitychange', aoVoltar)
    }
  }, [])

  useEffect(() => {
    const atual = ligar(
      (evento) => {
        switch (evento.tipo) {
          case 'inicial':
            setDiagnostico(evento.diagnostico)
            setVoz(evento.diagnostico.voz)
            setAudio(evento.audio)
            setEscolhaDeAudio(evento.escolha)
            return
          case 'diagnostico':
            setDiagnostico(evento.diagnostico)
            return
          case 'voz':
            setVoz(evento.voz)
            return
          case 'audio':
            setAudio(evento.audio)
            setEscolhaDeAudio(evento.escolha)
            return
          case 'identidade':
            identidade.current = evento.id
            return
          case 'internet':
            setInternet(evento.ligada)
            return
          case 'pipeline':
            break
          default:
            // Conversa, memória, frases, autorização: não existem aqui.
            return
        }

        const pipeline = evento.evento
        // Fala endereçada a outro aparelho não toca aqui.
        if (
          pipeline.tipo.startsWith('fala.') &&
          'destino' in pipeline &&
          pipeline.destino !== undefined &&
          pipeline.destino !== identidade.current
        ) {
          return
        }
        // O aviso já saiu nas caixas desta máquina: no console aberto nela,
        // seria a frase duas vezes na sala.
        if (
          pipeline.tipo.startsWith('fala.') &&
          'aviso' in pipeline &&
          pipeline.aviso === true &&
          !ehOutroAparelho()
        ) {
          return
        }
        if (pipeline.tipo === 'fala.inicio') {
          altoFalante.current.abrir(pipeline.taxa)
        } else if (pipeline.tipo === 'fala.pedaco') {
          altoFalante.current.tocar(pipeline.pcm)
          if (!altoFalante.current.liberado) setSomBloqueado(true)
        }
      },
      (ligado) => {
        setConectado(ligado)
      },
    )
    ligacao.current = atual
    return () => {
      atual.encerrar()
      ligacao.current = undefined
    }
  }, [])

  const escolherDispositivo = useCallback((escolha: EscolhaDeAudio) => {
    setEscolhaDeAudio((atual) => ({
      entrada: escolha.entrada ?? atual?.entrada ?? null,
      saida: escolha.saida ?? atual?.saida ?? null,
    }))
    ligacao.current?.enviar({ tipo: 'audio.escolher', escolha })
  }, [])

  return {
    conectado,
    diagnostico,
    voz,
    internet,
    audio,
    escolhaDeAudio,
    somBloqueado,
    escolherDispositivo,
  }
}
