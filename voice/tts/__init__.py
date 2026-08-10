"""Seleção de voz por variável de ambiente — nunca por edição de código.

voice/CLAUDE.md: "O adapter de voz é plugável por design. (...) Isso não é
preciosismo — é o mecanismo que impede a voz privada de vazar numa demo ou
vídeo."

A voz `privada` é a fase 8. Até lá ela não existe, e pedir por ela dá erro
claro em vez de cair silenciosamente na genérica — cair no padrão esconderia
um erro de configuração que importa.
"""

from __future__ import annotations

from pathlib import Path

from ..config import Config
from .engines import SintetizadorPiper, VozIndisponivel
from .frases import AcumuladorDeFrases

DIRETORIO_DE_VOZES = Path(__file__).parent / "voices"

__all__ = [
    "AcumuladorDeFrases",
    "SintetizadorPiper",
    "VozIndisponivel",
    "criar_sintetizador",
]


def criar_sintetizador(config: Config) -> SintetizadorPiper:
    if config.voz_privada_ativa:
        raise VozIndisponivel(
            "VOICE_PROFILE=privada, mas a voz privada é a fase 8 e ainda não existe.\n"
            "Deixe VOICE_PROFILE vazio ou em `publica`."
        )

    return SintetizadorPiper(
        DIRETORIO_DE_VOZES / f"{config.voz_modelo_publico}.onnx"
    )
