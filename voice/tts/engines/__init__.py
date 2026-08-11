"""Implementações da port de síntese. Uma pública, uma privada.

O contrato é `Sintetizador`: o resto do pipeline nunca sabe qual das duas está
carregada. É esse desconhecimento que faz a troca ser configuração, e não
refatoração — e o que impede a voz privada de vazar numa demo.
"""

from collections.abc import Iterator
from typing import Protocol

import numpy as np

from .piper import SintetizadorPiper, VozIndisponivel
from .xtts import SintetizadorXtts


class Sintetizador(Protocol):
    @property
    def identificador(self) -> str: ...

    @property
    def taxa_de_amostragem(self) -> int: ...

    def sintetizar_em_pedacos(self, texto: str) -> Iterator[np.ndarray]: ...

    def sintetizar(self, texto: str) -> np.ndarray: ...


__all__ = [
    "Sintetizador",
    "SintetizadorPiper",
    "SintetizadorXtts",
    "VozIndisponivel",
]
