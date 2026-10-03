"""Quanto da máquina o agente está usando agora.

Existe porque um agente que roda o modelo **na sua máquina** tem uma pergunta
que a nuvem não tem: "ele está pesado?". CPU em 90% ou VRAM cheia explicam uma
resposta lenta melhor que qualquer tabela de latência — e explicam antes de o
usuário perceber a lentidão.

Sai daqui e não da API porque quem divide a máquina com o Ollama e o
faster-whisper é este processo. A API roda no mesmo PC, mas perguntar de dois
lugares daria dois números que discordam.

**Nunca inventa.** Campo que não deu para ler vem ausente, e o painel mostra
"—" em vez de um zero que parece medição. Instrumento com número inventado é
pior que instrumento nenhum.
"""

from __future__ import annotations

import subprocess
import sys
import threading
from collections.abc import Callable
from types import TracebackType

# Uma leitura por segundo basta: nenhum desses números muda de forma útil mais
# rápido que isso, e `nvidia-smi` é um processo novo a cada chamada.
INTERVALO_S = 1.0

# `nvidia-smi` costuma responder em dezenas de milissegundos. Dois segundos é
# folga para o caso de a GPU estar ocupada — e se estourar, o campo some em vez
# de a thread travar.
TEMPO_LIMITE_S = 2.0


def ler() -> dict[str, float]:
    """CPU, RAM e, quando houver, GPU e VRAM. Em porcentagem."""
    medidas: dict[str, float] = {}
    medidas.update(_processador_e_memoria())
    medidas.update(_placa_de_video())
    return medidas


def _processador_e_memoria() -> dict[str, float]:
    try:
        import psutil
    except ImportError:
        return {}

    try:
        # `interval=None` devolve o uso desde a chamada anterior, sem bloquear.
        # Com um intervalo, esta função dormiria — e ela roda numa thread que
        # também entrega os avisos ao painel.
        return {
            "cpu": round(float(psutil.cpu_percent(interval=None)), 1),
            "ram": round(float(psutil.virtual_memory().percent), 1),
        }
    except Exception:  # noqa: BLE001 — ver docstring do módulo
        return {}


# Sem `nvidia-smi` (placa AMD ou Intel, ou NVIDIA sem driver), os contadores
# do Windows — `voice/placa_pelo_windows.py`. Decidido na primeira leitura:
# tentar o `nvidia-smi` a cada segundo numa máquina que não o tem é abrir um
# processo por segundo para ouvir "não existe".
_pelo_windows: object | None = None
_sem_nvidia_smi = False


def _placa_de_video() -> dict[str, float]:
    """Uso da GPU e da VRAM: `nvidia-smi` se houver, contadores do Windows se não."""
    global _pelo_windows, _sem_nvidia_smi
    if not _sem_nvidia_smi:
        medidas = _pelo_nvidia_smi()
        if medidas is not None:
            return medidas
        _sem_nvidia_smi = True
    if _pelo_windows is None:
        try:
            from .placa_pelo_windows import PlacaPeloWindows

            _pelo_windows = PlacaPeloWindows()
        except Exception:  # noqa: BLE001 — fora do Windows, ou PDH sem os contadores
            _pelo_windows = False
    if _pelo_windows is False:
        return {}
    try:
        return _pelo_windows.ler()  # type: ignore[union-attr]
    except Exception:  # noqa: BLE001 — ver docstring do módulo: campo ausente
        return {}


def _pelo_nvidia_smi() -> dict[str, float] | None:
    """Uso da GPU e da VRAM, pelo `nvidia-smi`. `None`: ele não existe aqui.

    Sem biblioteca de CUDA: o `nvidia-smi` vem com o driver, já está no PATH
    desta máquina, e trazer `pynvml` para ler dois números seria dependência
    por elegância.
    """
    try:
        resultado = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=utilization.gpu,memory.used,memory.total",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=TEMPO_LIMITE_S,
            # Sem janela de console piscando a cada segundo no Windows.
            creationflags=(
                subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
            ),
        )
    except FileNotFoundError:
        return None  # máquina sem NVIDIA: os contadores do Windows assumem
    except Exception:  # noqa: BLE001 — driver ausente, timeout
        return {}
    if resultado.returncode != 0 and not resultado.stdout.strip():
        return None  # o `nvidia-smi` existe, mas sem placa ou driver para ler

    partes = resultado.stdout.strip().split(",")
    if len(partes) < 3:
        return {}

    try:
        uso = float(partes[0])
        usada = float(partes[1])
        total = float(partes[2])
    except ValueError:
        return {}

    medidas = {"gpu": round(uso, 1)}
    if total > 0:
        medidas["vram"] = round(usada / total * 100, 1)
    return medidas


class MonitorDaMaquina:
    """Lê a máquina de tempos em tempos e entrega a quem quiser.

    Thread própria porque a leitura custa caro: `nvidia-smi` é um processo
    novo a cada chamada, medido em ~60ms nesta máquina. Isso é mais que o
    orçamento inteiro da primeira amostra de áudio (D6) — no laço de captura ou
    na reprodução, seria audível.

    Use como context manager.
    """

    def __init__(
        self,
        ao_medir: Callable[[dict[str, float]], None],
        intervalo_s: float = INTERVALO_S,
    ) -> None:
        self._ao_medir = ao_medir
        self._intervalo = intervalo_s
        self._parar = threading.Event()
        self._thread: threading.Thread | None = None

    def __enter__(self) -> MonitorDaMaquina:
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
            self._thread.join(timeout=3)

    def _vigiar(self) -> None:
        # A primeira leitura de CPU do psutil sempre volta 0: ela mede desde a
        # chamada anterior, e não existe anterior. Descartada, para o painel
        # não abrir com um mostrador zerado que parece máquina ociosa.
        ler()

        while not self._parar.wait(self._intervalo):
            medidas = ler()
            if medidas:
                self._ao_medir(medidas)
