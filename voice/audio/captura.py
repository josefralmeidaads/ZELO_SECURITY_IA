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
    """Stream de entrada. Use como context manager.

    A taxa e o tamanho do quadro são parâmetros porque a gravação da voz de
    referência captura em 24kHz — o pipeline vive em 16kHz, que é o que o
    openWakeWord e o faster-whisper consomem, mas reamostrar para cima na hora
    de clonar timbre não devolve o que a captura jogou fora. Os padrões são os
    do pipeline; quem não passa nada continua no comportamento de sempre.
    """

    def __init__(
        self,
        dispositivo: int | str | None = None,
        taxa: int = TAXA_DE_AMOSTRAGEM,
        amostras_por_quadro: int = AMOSTRAS_POR_QUADRO,
    ) -> None:
        try:
            import sounddevice
        except ImportError as erro:  # pragma: no cover
            raise MicrofoneIndisponivel(
                "sounddevice não instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        self._sd = sounddevice
        self._dispositivo = dispositivo
        self._taxa = taxa
        self._quadro = amostras_por_quadro
        self._fila: queue.Queue[np.ndarray] = queue.Queue()
        self._stream = None

    def _ao_receber(self, dados, _quadros, _tempo, status) -> None:  # noqa: ANN001
        if status:
            # Overflow costuma significar que alguma etapa abaixo travou.
            print(f"[audio] {status}")
        self._fila.put(dados[:, 0].copy())

    def _abrir(self, dispositivo: int | str | None):  # noqa: ANN202
        stream = self._sd.InputStream(
            samplerate=self._taxa,
            blocksize=self._quadro,
            dtype="int16",
            channels=1,
            device=dispositivo,
            callback=self._ao_receber,
        )
        stream.start()
        return stream

    def __enter__(self) -> Microfone:
        """Abre a entrada — e, se a escolhida recusar, a padrão do Windows.

        Simétrico ao `Falante`: estar na lista não garante que abre, e o
        pipeline inteiro cair porque o microfone de ontem mudou de perfil é
        caro demais para o que é uma troca de aparelho. O erro do PortAudio
        vai no aviso, porque é ele que diz se foi taxa, canal ou host API.
        """
        try:
            self._stream = self._abrir(self._dispositivo)
        except Exception as erro:
            if self._dispositivo is None:
                raise MicrofoneIndisponivel(
                    f"Não consegui abrir o microfone: {erro}\n"
                    "Rode `python -m voice.audio.listar` para ver os "
                    "dispositivos."
                ) from erro

            print(
                f"[audio] O microfone escolhido recusou abrir: {erro}\n"
                "[audio] Usando a entrada padrão do Windows."
            )
            try:
                self._stream = self._abrir(None)
                self._dispositivo = None
            except Exception as recaida:
                raise MicrofoneIndisponivel(
                    f"Não consegui abrir o microfone: {recaida}\n"
                    "Rode `python -m voice.audio.listar` para ver os "
                    "dispositivos."
                ) from recaida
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
        self._fila.put(np.zeros(self._quadro, dtype=np.int16))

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
