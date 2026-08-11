"""Captura de microfone em quadros de 80ms, 16kHz mono int16.

Premissa do projeto: **microfone do fone, no PC**. Isso importa mais do que
parece — fone fechado não devolve a fala do agente para o microfone, então
não existe eco acústico e o agente não dispara o próprio wake word. Com caixa
de som seria preciso cancelamento de eco antes de qualquer coisa aqui.
"""

from __future__ import annotations

import queue
from collections.abc import Iterator
from types import TracebackType

import numpy as np

from ..config import AMOSTRAS_POR_QUADRO, TAXA_DE_AMOSTRAGEM


class MicrofoneIndisponivel(RuntimeError):
    """Nenhum dispositivo de entrada utilizável."""


class Microfone:
    """Stream de entrada. Use como context manager."""

    def __init__(self, dispositivo: int | str | None = None) -> None:
        try:
            import sounddevice
        except ImportError as erro:  # pragma: no cover
            raise MicrofoneIndisponivel(
                "sounddevice não instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        self._sd = sounddevice
        self._dispositivo = dispositivo
        self._fila: queue.Queue[np.ndarray] = queue.Queue()
        self._stream = None

    def _ao_receber(self, dados, _quadros, _tempo, status) -> None:  # noqa: ANN001
        if status:
            # Overflow costuma significar que alguma etapa abaixo travou.
            print(f"[audio] {status}")
        self._fila.put(dados[:, 0].copy())

    def __enter__(self) -> Microfone:
        try:
            self._stream = self._sd.InputStream(
                samplerate=TAXA_DE_AMOSTRAGEM,
                blocksize=AMOSTRAS_POR_QUADRO,
                dtype="int16",
                channels=1,
                device=self._dispositivo,
                callback=self._ao_receber,
            )
            self._stream.start()
        except Exception as erro:
            raise MicrofoneIndisponivel(
                "Não consegui abrir o microfone. "
                "Rode `python -m voice.audio.listar` para ver os dispositivos."
            ) from erro
        return self

    def __exit__(
        self,
        _tipo: type[BaseException] | None,
        _valor: BaseException | None,
        _tb: TracebackType | None,
    ) -> None:
        if self._stream is not None:
            self._stream.stop()
            self._stream.close()

    def quadros(self) -> Iterator[np.ndarray]:
        while True:
            yield self._fila.get()

    def despertar(self) -> None:
        """Destrava quem está parado esperando quadro.

        Quando o dispositivo é desconectado, o stream simplesmente para de
        entregar: `quadros()` fica bloqueado para sempre, justo no momento em
        que reagir é mais urgente. Um quadro de silêncio solta o laço, que
        então percebe a mudança e reabre com o aparelho novo.
        """
        self._fila.put(np.zeros(AMOSTRAS_POR_QUADRO, dtype=np.int16))

    def descartar_acumulado(self) -> int:
        """Joga fora o que entrou enquanto ninguém consumia.

        A captura não para durante a fala do agente, então a fila acumula
        segundos de áudio que, sem isso, seriam processados em rajada logo
        depois — o wake word veria um passado que já não interessa.
        """
        descartados = 0
        while not self._fila.empty():
            self._fila.get_nowait()
            descartados += 1
        return descartados
