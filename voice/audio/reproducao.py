"""Reprodução do áudio sintetizado, numa thread própria.

Por que thread e fila: enquanto a primeira frase toca, a segunda está sendo
sintetizada. Sem isso, cada frase pagaria a síntese da seguinte em silêncio, e
a resposta sairia picotada — o efeito de "agente travado" que
docs/planejamento.md §5 manda evitar.
"""

from __future__ import annotations

import queue
import threading
from types import TracebackType

import numpy as np


class AltoFalanteIndisponivel(RuntimeError):
    """Nenhum dispositivo de saída utilizável."""


class Falante:
    """Fila de reprodução. Use como context manager."""

    def __init__(self, taxa_de_amostragem: int, dispositivo: int | None = None) -> None:
        try:
            import sounddevice
        except ImportError as erro:  # pragma: no cover
            raise AltoFalanteIndisponivel(
                "sounddevice não instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        self._sd = sounddevice
        self._taxa = taxa_de_amostragem
        self._dispositivo = dispositivo
        self._fila: queue.Queue[np.ndarray | None] = queue.Queue()
        self._thread: threading.Thread | None = None
        self._stream = None

    def __enter__(self) -> Falante:
        try:
            self._stream = self._sd.OutputStream(
                samplerate=self._taxa,
                channels=1,
                dtype="int16",
                device=self._dispositivo,
            )
            self._stream.start()
        except Exception as erro:
            raise AltoFalanteIndisponivel(
                "Não consegui abrir a saída de áudio. "
                "Rode `python -m voice.audio.listar` para ver os dispositivos."
            ) from erro

        self._thread = threading.Thread(target=self._reproduzir, daemon=True)
        self._thread.start()
        return self

    def __exit__(
        self,
        _tipo: type[BaseException] | None,
        _valor: BaseException | None,
        _tb: TracebackType | None,
    ) -> None:
        self._fila.put(None)
        if self._thread is not None:
            self._thread.join(timeout=5)
        if self._stream is not None:
            self._stream.stop()
            self._stream.close()

    def enfileirar(self, audio: np.ndarray) -> None:
        if audio.size:
            self._fila.put(audio)

    def aguardar_silencio(self) -> None:
        """Bloqueia até a fila esvaziar. Só para não voltar a escutar falando."""
        self._fila.join()

    def _reproduzir(self) -> None:
        while True:
            item = self._fila.get()
            if item is None:
                self._fila.task_done()
                return
            try:
                if self._stream is not None:
                    self._stream.write(item.reshape(-1, 1))
            finally:
                self._fila.task_done()
