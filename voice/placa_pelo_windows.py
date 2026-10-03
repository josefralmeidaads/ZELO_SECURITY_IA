"""Uso da GPU e da VRAM em qualquer placa — AMD, Intel ou NVIDIA sem driver.

O `maquina.py` lê a GPU pelo `nvidia-smi`, que só existe com placa NVIDIA. Num
cliente com Radeon ou Intel o painel mostrava "—" para sempre (achado 5 de
`docs/teste-performance.md`). O Windows mede toda placa pelos mesmos
contadores que o Gerenciador de Tarefas usa — `GPU Engine` e `GPU Adapter
Memory` —, e é deles que este módulo lê, pela PDH via `ctypes`, sem pacote novo.

Só entra quando o `nvidia-smi` não responde: numa NVIDIA, os números continuam
sendo os de antes.

Como o Gerenciador de Tarefas: o uso da GPU é o do **motor mais ocupado**
(3D, vídeo, cópia, compute), somando os processos de cada motor.
"""

from __future__ import annotations

import ctypes
import sys
from ctypes import wintypes

_ERROR_SUCCESS = 0
_PDH_MORE_DATA = 0x800007D2
_PDH_FMT_DOUBLE = 0x00000200
_PDH_FMT_NOCAP100 = 0x00008000

_UTILIZACAO = r"\GPU Engine(*)\Utilization Percentage"
_MEMORIA_DEDICADA = r"\GPU Adapter Memory(*)\Dedicated Usage"

# Placas de vídeo no registro, com a memória em 64 bits (o `AdapterRAM` do WMI
# trava em 4 GB). O mesmo lugar que a API lê para avaliar a máquina.
_CLASSE_DAS_PLACAS = (
    r"SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
)


class _Valor(ctypes.Structure):
    _fields_ = [("CStatus", wintypes.DWORD), ("doubleValue", ctypes.c_double)]


class _Item(ctypes.Structure):
    _fields_ = [("szName", wintypes.LPWSTR), ("FmtValue", _Valor)]


def _memoria_total_mb() -> float | None:
    """A maior placa do registro, em MB. `None` se o registro não disser."""
    try:
        import winreg
    except ImportError:
        return None
    maior = 0
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, _CLASSE_DAS_PLACAS) as classe:
            indice = 0
            while True:
                try:
                    nome = winreg.EnumKey(classe, indice)
                except OSError:
                    break
                indice += 1
                try:
                    with winreg.OpenKey(classe, nome) as placa:
                        valor, _ = winreg.QueryValueEx(
                            placa, "HardwareInformation.qwMemorySize"
                        )
                        maior = max(maior, int(valor))
                except (OSError, ValueError, TypeError):
                    continue
    except OSError:
        return None
    return maior / 2**20 if maior > 0 else None


class PlacaPeloWindows:
    """Uma consulta PDH aberta, lida a cada `ler()`.

    Aberta uma vez: a utilização é uma taxa, e o Windows precisa de duas
    coletas para calculá-la — a primeira, no construtor, é o ponto de partida.
    """

    def __init__(self) -> None:
        if sys.platform != "win32":
            raise OSError("contadores de GPU só no Windows")
        self._pdh = ctypes.WinDLL("pdh.dll")
        self._consulta = wintypes.HANDLE()
        self._utilizacao = wintypes.HANDLE()
        self._memoria = wintypes.HANDLE()
        self._verificar(self._pdh.PdhOpenQueryW(None, None, ctypes.byref(self._consulta)))
        self._verificar(
            self._pdh.PdhAddEnglishCounterW(
                self._consulta, _UTILIZACAO, None, ctypes.byref(self._utilizacao)
            )
        )
        self._verificar(
            self._pdh.PdhAddEnglishCounterW(
                self._consulta, _MEMORIA_DEDICADA, None, ctypes.byref(self._memoria)
            )
        )
        self._pdh.PdhCollectQueryData(self._consulta)
        self._total_mb = _memoria_total_mb()

    @staticmethod
    def _verificar(status: int) -> None:
        if status != _ERROR_SUCCESS:
            raise OSError(f"PDH respondeu 0x{status & 0xFFFFFFFF:08x}")

    def _valores(self, contador: wintypes.HANDLE) -> list[tuple[str, float]]:
        tamanho = wintypes.DWORD(0)
        quantos = wintypes.DWORD(0)
        status = self._pdh.PdhGetFormattedCounterArrayW(
            contador,
            _PDH_FMT_DOUBLE | _PDH_FMT_NOCAP100,
            ctypes.byref(tamanho),
            ctypes.byref(quantos),
            None,
        )
        if status & 0xFFFFFFFF != _PDH_MORE_DATA or tamanho.value == 0:
            return []
        memoria = ctypes.create_string_buffer(tamanho.value)
        self._verificar(
            self._pdh.PdhGetFormattedCounterArrayW(
                contador,
                _PDH_FMT_DOUBLE | _PDH_FMT_NOCAP100,
                ctypes.byref(tamanho),
                ctypes.byref(quantos),
                memoria,
            )
        )
        itens = ctypes.cast(memoria, ctypes.POINTER(_Item))
        return [
            (itens[i].szName or "", itens[i].FmtValue.doubleValue)
            for i in range(quantos.value)
            if itens[i].FmtValue.CStatus in (0, 1)  # válido, ou "novo dado"
        ]

    def ler(self) -> dict[str, float]:
        self._verificar(self._pdh.PdhCollectQueryData(self._consulta))
        medidas: dict[str, float] = {}

        # `pid_123_luid_..._phys_0_eng_0_engtype_3D`: soma por motor, e vale
        # o motor mais ocupado.
        por_motor: dict[str, float] = {}
        for nome, valor in self._valores(self._utilizacao):
            motor = nome.split("_engtype_", 1)[-1] if "_engtype_" in nome else nome
            por_motor[motor] = por_motor.get(motor, 0.0) + valor
        if por_motor:
            medidas["gpu"] = round(min(100.0, max(por_motor.values())), 1)

        if self._total_mb:
            usada_mb = sum(valor for _, valor in self._valores(self._memoria)) / 2**20
            medidas["vram"] = round(min(100.0, usada_mb / self._total_mb * 100), 1)
        return medidas
