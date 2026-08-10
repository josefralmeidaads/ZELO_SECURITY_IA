"""Piper — a voz genérica, e o padrão do projeto.

voice/CLAUDE.md, inegociável 2: `publica` é o padrão. Se `VOICE_PROFILE` não
estiver definida, o sistema usa esta voz. Nunca o contrário.

Os pesos (`.onnx`) vivem em `voice/tts/voices/` e **nunca** entram no Git.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np


class VozIndisponivel(RuntimeError):
    """Modelo de voz ausente ou ilegível."""


class SintetizadorPiper:
    """Texto em português → áudio int16 mono.

    Carrega o modelo uma vez e mantém residente: o mesmo argumento do STT em
    voice/CLAUDE.md — recarregar a cada frase acrescentaria latência bem no
    meio do orçamento de 300ms.
    """

    def __init__(self, caminho: Path) -> None:
        if not caminho.exists():
            raise VozIndisponivel(
                f"Modelo de voz não encontrado em {caminho}.\n"
                "Baixe com:\n"
                "  python -m piper.download_voices pt_BR-faber-medium "
                "--download-dir voice/tts/voices"
            )

        try:
            from piper import PiperVoice
        except ImportError as erro:  # pragma: no cover
            raise VozIndisponivel(
                "piper-tts não instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        try:
            self._voz = PiperVoice.load(str(caminho))
        except Exception as erro:  # pragma: no cover
            raise VozIndisponivel(f"Não consegui carregar {caminho.name}.") from erro

        self._nome = caminho.stem

    @property
    def identificador(self) -> str:
        """Qual voz está ativa. Vai para o console e, na fase 5, para o painel."""
        return f"piper:{self._nome}"

    @property
    def taxa_de_amostragem(self) -> int:
        return int(self._voz.config.sample_rate)

    def sintetizar(self, texto: str) -> np.ndarray:
        pedacos = [
            np.asarray(pedaco.audio_int16_array, dtype=np.int16)
            for pedaco in self._voz.synthesize(texto)
        ]
        if not pedacos:
            return np.zeros(0, dtype=np.int16)
        return np.concatenate(pedacos)
