"""Registra as DLLs do CUDA no Windows antes de carregar o CTranslate2.

O CTranslate2 precisa de `cublas64_12.dll` e `cudnn64_9.dll`. Quando o CUDA
Toolkit não está instalado no sistema, os pacotes `nvidia-cublas-cu12` e
`nvidia-cudnn-cu12` trazem essas DLLs para dentro do venv — mas o Windows não
procura lá sozinho. Sem `os.add_dll_directory`, a carga do modelo passa e a
primeira inferência morre com "Library cublas64_12.dll is not found".

No Linux/WSL o `.so` é achado pelo rpath dos wheels e isto vira no-op.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

_SUBPASTAS = ("cublas", "cudnn", "cuda_runtime")
_registrado = False


def registrar_dlls() -> list[Path]:
    """Idempotente. Devolve os diretórios efetivamente registrados."""
    global _registrado
    if _registrado or sys.platform != "win32":
        return []

    raiz = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    registrados: list[Path] = []

    if raiz.is_dir():
        for subpasta in _SUBPASTAS:
            caminho = raiz / subpasta / "bin"
            if caminho.is_dir():
                os.add_dll_directory(str(caminho))
                registrados.append(caminho)

    if registrados:
        # `add_dll_directory` sozinho não basta: ele só vale para LoadLibraryEx
        # com flag de busca, e o CTranslate2 carrega a cuBLAS pelo nome puro.
        # O PATH é lido a cada LoadLibrary, então prefixar aqui funciona.
        os.environ["PATH"] = os.pathsep.join(
            [*(str(c) for c in registrados), os.environ.get("PATH", "")]
        )

    _registrado = True
    return registrados
