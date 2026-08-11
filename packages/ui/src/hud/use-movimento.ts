import { useCallback, useSyncExternalStore } from 'react'

/**
 * `matchMedia` como fonte externa, e não como estado copiado.
 *
 * `useSyncExternalStore` em vez de `useState` + `useEffect`: a preferência do
 * sistema **é** um armazenamento externo, e copiá-la para dentro do React
 * significa um render a mais na montagem e uma janela em que o valor está
 * errado. O `react-hooks/set-state-in-effect` reprova o outro caminho, com
 * razão.
 *
 * Ouve a mudança em vez de ler uma vez: a preferência pode ser trocada com a
 * aba aberta, e um HUD que só respeita a escolha depois de um F5 não respeita.
 */
function useMedia(consulta: string, padraoNoServidor: boolean): boolean {
  const assinar = useCallback(
    (aoMudar: () => void) => {
      const media = window.matchMedia(consulta)
      media.addEventListener('change', aoMudar)
      return () => {
        media.removeEventListener('change', aoMudar)
      }
    },
    [consulta],
  )

  const ler = useCallback(() => window.matchMedia(consulta).matches, [consulta])

  return useSyncExternalStore(assinar, ler, () => padraoNoServidor)
}

/**
 * `prefers-reduced-motion`, como estado do React.
 *
 * O CSS já corta transição e animação (`tokens.css`), mas o HUD tem duas
 * coisas que o CSS não alcança: um `<canvas>` desenhando quadro a quadro e um
 * ouvinte de mouse para o parallax. Nenhum dos dois para por media query — é
 * preciso não iniciá-los.
 */
export function useMovimentoReduzido(): boolean {
  return useMedia('(prefers-reduced-motion: reduce)', false)
}

/**
 * Se o ponteiro é fino e preciso — mouse, não dedo.
 *
 * O parallax segue o cursor. Em toque não existe cursor, e o efeito vira um
 * salto no primeiro toque; melhor não existir.
 */
export function usePonteiroPreciso(): boolean {
  return useMedia('(pointer: fine)', false)
}

/**
 * Se a aba está visível.
 *
 * Canvas em aba escondida continua consumindo GPU e bateria sem ninguém ver.
 * O laço de animação lê isto para se suspender.
 */
export function useAbaVisivel(): boolean {
  const assinar = useCallback((aoMudar: () => void) => {
    document.addEventListener('visibilitychange', aoMudar)
    return () => {
      document.removeEventListener('visibilitychange', aoMudar)
    }
  }, [])

  return useSyncExternalStore(
    assinar,
    () => document.visibilityState === 'visible',
    () => true,
  )
}
