"""Detecção de fim de fala.

`planejamento.md` §5: VAD corta silêncio antes do STT. Sem isso o Whisper
transcreve segundos de nada e o orçamento de 800ms evapora.

Esta é a versão por energia RMS — burra, mas sem dependência e sem custo.
Silero VAD entra quando o falso corte incomodar; a interface não muda.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..config import AMOSTRAS_POR_QUADRO, TAXA_DE_AMOSTRAGEM

_QUADROS_POR_SEGUNDO = TAXA_DE_AMOSTRAGEM / AMOSTRAS_POR_QUADRO


@dataclass(slots=True)
class DetectorDeFim:
    """Encerra a captura após um silêncio contínuo.

    `limiar_rms` em amplitude int16. Fala normal em mic de proximidade fica
    bem acima de 500; ruído de sala fica abaixo de 200.
    """

    silencio_para_encerrar_s: float = 0.8
    limiar_rms: float = 350.0
    duracao_maxima_s: float = 15.0

    _quadros_em_silencio: int = 0
    _quadros_totais: int = 0
    _houve_fala: bool = False

    def reiniciar(self) -> None:
        self._quadros_em_silencio = 0
        self._quadros_totais = 0
        self._houve_fala = False

    def alimentar(self, quadro: np.ndarray) -> bool:
        """Devolve True quando a fala terminou."""
        self._quadros_totais += 1

        rms = float(np.sqrt(np.mean(quadro.astype(np.float32) ** 2)))
        if rms >= self.limiar_rms:
            self._houve_fala = True
            self._quadros_em_silencio = 0
        else:
            self._quadros_em_silencio += 1

        if self._quadros_totais / _QUADROS_POR_SEGUNDO >= self.duracao_maxima_s:
            return True

        if not self._houve_fala:
            # Ainda não falou nada — não encerra por silêncio inicial.
            return False

        silencio_s = self._quadros_em_silencio / _QUADROS_POR_SEGUNDO
        return silencio_s >= self.silencio_para_encerrar_s

    @property
    def houve_fala(self) -> bool:
        return self._houve_fala
