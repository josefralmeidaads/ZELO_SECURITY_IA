"""Seleção de voz por variável de ambiente — nunca por edição de código.

voice/CLAUDE.md: "O adapter de voz é plugável por design. (...) Isso não é
preciosismo — é o mecanismo que impede a voz privada de vazar numa demo ou
vídeo."

Trocar de voz é editar `VOICE_PROFILE` no `.env` e subir de novo. Não existe
botão no painel, e isso é decisão, não pendência: o painel **mostra** qual voz
está ativa; trocar exige um ato deliberado fora dele.
"""

from __future__ import annotations

from pathlib import Path

from ..config import Config
from .engines import (
    Sintetizador,
    SintetizadorPiper,
    SintetizadorXtts,
    VozIndisponivel,
)
from .frases import AcumuladorDeFrases

DIRETORIO_DE_VOZES = Path(__file__).parent / "voices"

__all__ = [
    "AcumuladorDeFrases",
    "Sintetizador",
    "SintetizadorPiper",
    "SintetizadorXtts",
    "VozIndisponivel",
    "criar_sintetizador",
]


def criar_sintetizador(config: Config) -> Sintetizador:
    if config.voz_privada_ativa:
        return SintetizadorXtts(config.ponte_voz_url)

    return SintetizadorPiper(
        DIRETORIO_DE_VOZES / f"{config.voz_modelo_publico}.onnx",
        preguicoso=config.voz_preguicosa,
        descarregar_apos_s=config.voz_descarregar_apos_s,
    )
