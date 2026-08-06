"""Detecção da palavra de ativação.

O modelo `hey_jarvis` do openWakeWord já vem pré-treinado — ~200 mil clipes
sintéticos da frase contra ~31 mil horas de áudio negativo. Não há treino de
wake word neste projeto.

O que pode ser treinado é o **custom verifier model**: um classificador leve,
treinado com poucas amostras da sua voz, que reduz o disparo por outras
pessoas. É opcional e liga por `WAKE_VERIFICADOR`.

Roda em CPU de propósito (voice/CLAUDE.md): a GPU fica reservada ao STT, que
precisa estar residente para não pagar carregamento a cada ativação.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

import numpy as np


class ModeloDeWakeIndisponivel(RuntimeError):
    """Modelo não encontrado. Rode `python -m voice.wake.baixar_modelos`."""


@dataclass(frozen=True, slots=True)
class Ativacao:
    modelo: str
    confianca: float


class Detector:
    def __init__(
        self,
        modelo: str = "hey_jarvis",
        limiar: float = 0.5,
        verificador: str | None = None,
    ) -> None:
        # O openWakeWord avisa que não achou o runtime do TensorFlow Lite e cai
        # para onnxruntime — que é o que queremos. O aviso só polui o boot.
        logging.getLogger().setLevel(logging.ERROR)

        try:
            from openwakeword.model import Model
        except ImportError as erro:  # pragma: no cover - ambiente sem dependência
            raise ModeloDeWakeIndisponivel(
                "openwakeword não está instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        self._limiar = limiar
        self._modelo_nome = modelo

        argumentos: dict[str, object] = {"wakeword_models": [modelo]}
        if verificador is not None:
            # Verificador de locutor: só dispara se a voz for a sua.
            argumentos["custom_verifier_models"] = {modelo: verificador}
            argumentos["custom_verifier_threshold"] = 0.3

        try:
            self._modelo = Model(**argumentos)  # type: ignore[arg-type]
        except Exception as erro:  # pragma: no cover - depende de download
            raise ModeloDeWakeIndisponivel(
                f"Falha ao carregar o modelo '{modelo}'. "
                "Rode `python -m voice.wake.baixar_modelos` primeiro."
            ) from erro

    def pontuar(self, quadro: np.ndarray) -> float:
        """Pontuação crua, sem limiar e sem reset.

        Serve para calibrar: saber se uma pronúncia chega perto do limiar ou
        nem registra muda completamente o que fazer a respeito.
        """
        pontuacoes = self._modelo.predict(quadro)
        return float(pontuacoes.get(self._modelo_nome, 0.0))

    def alimentar(self, quadro: np.ndarray) -> Ativacao | None:
        """Consome um quadro de áudio (int16, 16kHz, mono) e diz se ativou.

        Devolve `None` na esmagadora maioria das chamadas — é o caminho
        quente do sistema e roda dezenas de vezes por segundo.
        """
        pontuacoes = self._modelo.predict(quadro)
        confianca = float(pontuacoes.get(self._modelo_nome, 0.0))
        if confianca < self._limiar:
            return None

        # Sem isso o mesmo enunciado dispara em vários quadros seguidos.
        self._modelo.reset()
        return Ativacao(modelo=self._modelo_nome, confianca=confianca)
