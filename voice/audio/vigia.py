"""Vigia dos dispositivos de áudio — percebe fone e USB entrando ou saindo.

O pipeline resolvia o dispositivo uma vez, no boot, e ficava com ele até
morrer. Conectar o fone depois exigia derrubar tudo e subir de novo, que é
fricção diária num aparelho que se pluga e despluga o tempo todo.

**Por que contar pelo `winmm` e não perguntar ao sounddevice.** O PortAudio
fotografa a lista de dispositivos quando inicializa e não olha mais: um
`query_devices()` depois de conectar o fone devolve a lista de quando o
processo subiu, sem o fone. Já `waveInGetNumDevs`/`waveOutGetNumDevs` leem o
estado atual do Windows, custam uma chamada de DLL e existem desde sempre —
dá para consultar de dois em dois segundos sem pesar.

Contar não diz *qual* dispositivo entrou, e não precisa: mudou a contagem,
reabre os streams e reresolve pelo nome configurado. Quem decide o alvo
continua sendo `achar_dispositivo`.
"""

from __future__ import annotations

import sys
import threading
from collections.abc import Callable
from types import TracebackType

INTERVALO_PADRAO_S = 2.0


def contar_dispositivos() -> tuple[int, int] | None:
    """(entradas, saídas) segundo o Windows agora. `None` fora do Windows."""
    if sys.platform != "win32":
        return None

    try:
        import ctypes

        winmm = ctypes.WinDLL("winmm")
        return int(winmm.waveInGetNumDevs()), int(winmm.waveOutGetNumDevs())
    except Exception:  # pragma: no cover
        return None


def reinicializar_portaudio() -> None:
    """Faz o PortAudio reler a lista de dispositivos.

    Sem isto, reabrir o stream não adianta: ele reabriria contra a mesma lista
    velha, e o fone recém-conectado continuaria não existindo.

    **Exige todos os streams fechados.** Reinicializar por baixo de um stream
    aberto invalida o ponteiro dele e o processo morre de um jeito difícil de
    ler.
    """
    import sounddevice

    sounddevice._terminate()  # noqa: SLF001  # é a via oficial; não há pública
    sounddevice._initialize()  # noqa: SLF001


class VigiaDeDispositivos:
    """Thread que avisa quando o Windows ganha ou perde dispositivo de áudio.

    Use como context manager. Fora do Windows fica inerte — o projeto roda no
    PC do Jose (infra/CLAUDE.md), e uma contagem barata não existe em toda
    plataforma.
    """

    def __init__(
        self,
        intervalo_s: float = INTERVALO_PADRAO_S,
        assinatura: Callable[[], object] | None = None,
    ) -> None:
        # A assinatura é injetável porque o pipeline vigia duas coisas no mesmo
        # intervalo: os aparelhos do Windows e a escolha feita no painel. As
        # duas levam à mesma reação — reabrir os streams —, então vigiá-las em
        # duas threads seria duplicar o mecanismo por nada.
        self._assinatura = assinatura or contar_dispositivos
        self.mudou = threading.Event()
        # Chamado quando algo muda, ainda dentro da thread da vigia. Serve para
        # destravar quem estiver parado esperando áudio — ver `Microfone.despertar`.
        self.ao_mudar: Callable[[], None] | None = None

        self._intervalo = intervalo_s
        self._parar = threading.Event()
        self._thread: threading.Thread | None = None
        self._visto = self._ler()

    @property
    def ativa(self) -> bool:
        return self._visto is not None

    def _ler(self) -> object | None:
        """Nunca deixa a vigia morrer: um tropeço aqui só adia a detecção."""
        try:
            return self._assinatura()
        except Exception:  # noqa: BLE001 — ver docstring
            return None

    def __enter__(self) -> VigiaDeDispositivos:
        if self.ativa:
            self._thread = threading.Thread(target=self._vigiar, daemon=True)
            self._thread.start()
        return self

    def __exit__(
        self,
        _tipo: type[BaseException] | None,
        _valor: BaseException | None,
        _tb: TracebackType | None,
    ) -> None:
        self._parar.set()
        if self._thread is not None:
            self._thread.join(timeout=2)

    def reconhecer(self) -> None:
        """Desarma o alarme depois de reabrir os streams."""
        self.mudou.clear()

    def _vigiar(self) -> None:
        while not self._parar.wait(self._intervalo):
            atual = self._ler()
            if atual is None or atual == self._visto:
                continue

            self._visto = atual
            self.mudou.set()
            if self.ao_mudar is not None:
                self.ao_mudar()
