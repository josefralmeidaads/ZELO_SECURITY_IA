"""Transcrição com faster-whisper.

Duas decisões de latência, ambas de docs/planejamento.md §5:

1. **Idioma fixo em `pt`.** Detecção automática custa uma passada extra no
   encoder. O agente fala português; não há o que detectar.
2. **Modelo residente.** Carregado uma vez no boot e mantido em memória.
   Carregar sob demanda adiciona segundos à primeira ativação — e a primeira
   é justamente a que forma a impressão de "travado".
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..config import TAXA_DE_AMOSTRAGEM
from ..cuda import registrar_dlls


class ModeloDeSttIndisponivel(RuntimeError):
    """faster-whisper ausente ou modelo não carregável."""


@dataclass(frozen=True, slots=True)
class Transcricao:
    """Espelha o value object `Transcricao` do domínio (apps/api/CLAUDE.md)."""

    texto: str
    confianca: float
    idioma: str

    @property
    def vazia(self) -> bool:
        return not self.texto.strip()


class Transcritor:
    def __init__(
        self,
        modelo: str = "small",
        idioma: str = "pt",
        device: str = "cuda",
    ) -> None:
        if device == "cuda":
            registrar_dlls()

        try:
            from faster_whisper import WhisperModel
        except ImportError as erro:  # pragma: no cover
            raise ModeloDeSttIndisponivel(
                "faster-whisper não instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        self._idioma = idioma
        compute_type = "float16" if device == "cuda" else "int8"

        try:
            self._modelo = WhisperModel(modelo, device=device, compute_type=compute_type)
        except Exception as erro:
            if device == "cuda":
                raise ModeloDeSttIndisponivel(
                    f"Falha ao carregar '{modelo}' na GPU. "
                    "Sem CUDA disponível, rode com STT_DEVICE=cpu."
                ) from erro
            raise ModeloDeSttIndisponivel(
                f"Falha ao carregar o modelo '{modelo}'."
            ) from erro

        self._aquecer()

    def _aquecer(self) -> None:
        """Primeira inferência de mentira, para a primeira de verdade ser rápida.

        Sem isso a primeira transcrição paga o JIT dos kernels CUDA: medimos
        ~9s contra ~50ms nas seguintes. O usuário formaria a impressão de
        "travado" justamente na primeira frase que dissesse ao agente.
        """
        silencio = np.zeros(TAXA_DE_AMOSTRAGEM, dtype=np.float32)
        segmentos, _ = self._modelo.transcribe(
            silencio, language=self._idioma, beam_size=1, vad_filter=False
        )
        for _ in segmentos:
            pass

    def transcrever(self, audio: np.ndarray) -> Transcricao:
        """`audio` é int16 mono 16kHz, como sai do microfone."""
        amostras = audio.astype(np.float32) / 32768.0

        segmentos, info = self._modelo.transcribe(
            amostras,
            language=self._idioma,
            beam_size=1,  # ganância: qualidade quase igual, bem mais rápido
            vad_filter=False,  # o VAD já cortou antes de chegar aqui
        )

        partes: list[str] = []
        soma_logprob = 0.0
        total = 0
        for segmento in segmentos:
            partes.append(segmento.text)
            soma_logprob += segmento.avg_logprob
            total += 1

        media_logprob = soma_logprob / total if total else -10.0
        # avg_logprob vai de ~-1 (ruim) a ~0 (ótimo). Mapeia para 0..1.
        confianca = max(0.0, min(1.0, 1.0 + media_logprob))

        return Transcricao(
            texto="".join(partes).strip(),
            confianca=confianca,
            idioma=info.language,
        )


def duracao_segundos(audio: np.ndarray) -> float:
    return len(audio) / TAXA_DE_AMOSTRAGEM
