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
    _primeiro_quadro_de_fala: int | None = None

    def reiniciar(self) -> None:
        self._quadros_em_silencio = 0
        self._quadros_totais = 0
        self._houve_fala = False
        self._primeiro_quadro_de_fala = None

    def alimentar(self, quadro: np.ndarray) -> bool:
        """Devolve True quando a fala terminou."""
        self._quadros_totais += 1

        rms = float(np.sqrt(np.mean(quadro.astype(np.float32) ** 2)))
        if rms >= self.limiar_rms:
            if self._primeiro_quadro_de_fala is None:
                self._primeiro_quadro_de_fala = self._quadros_totais - 1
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

    @property
    def espera_ate_falar_s(self) -> float:
        """Silêncio entre o wake word e o começo da fala."""
        if self._primeiro_quadro_de_fala is None:
            return 0.0
        return self._primeiro_quadro_de_fala / _QUADROS_POR_SEGUNDO

    def recortar(self, quadros: list[np.ndarray], preroll: int = 2) -> np.ndarray:
        """Descarta o silêncio das pontas, guardando uma folga.

        Sem isso o Whisper recebe o intervalo entre "hey jarvis" e a frase,
        mais os 800ms de silêncio que encerraram a captura. Áudio mais curto
        transcreve mais rápido e com confiança melhor — silêncio longo empurra
        o modelo para alucinar pontuação e repetição.

        `preroll` de 2 quadros = 160ms, o bastante para não cortar a consoante
        inicial, que é o erro clássico de corte agressivo.
        """
        if self._primeiro_quadro_de_fala is None:
            return np.concatenate(quadros)

        comeco = max(0, self._primeiro_quadro_de_fala - preroll)
        fim = max(comeco + 1, len(quadros) - self._quadros_em_silencio + preroll)
        return np.concatenate(quadros[comeco:fim])
