"""Piper — a voz genérica, e o padrão do projeto.

voice/CLAUDE.md, inegociável 2: `publica` é o padrão. Se `VOICE_PROFILE` não
estiver definida, o sistema usa esta voz. Nunca o contrário.

Os pesos (`.onnx`) vivem em `voice/tts/voices/` e **nunca** entram no Git.
"""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Iterator
from pathlib import Path

import numpy as np


class VozIndisponivel(RuntimeError):
    """Modelo de voz ausente ou ilegível."""


def _taxa_do_json(caminho: Path) -> int | None:
    """A taxa de amostragem do `.onnx.json` da voz, sem carregar o modelo."""
    try:
        config = json.loads(Path(f"{caminho}.json").read_text(encoding="utf-8"))
        taxa = int(config["audio"]["sample_rate"])
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return taxa if taxa > 0 else None


class SintetizadorPiper:
    """Texto em português → áudio int16 mono.

    Carrega o modelo uma vez e mantém residente: o mesmo argumento do STT em
    voice/CLAUDE.md — recarregar a cada frase acrescentaria latência bem no
    meio do orçamento de 300ms.

    **Preguiçoso** (`VOICE_CARGA_PREGUICOSA`, branch aux de 2026-10-07): no
    perfil `essencial` o Zelo só fala os avisos da câmera, e o Piper (o ONNX
    Runtime por baixo) ficava residente o dia todo — 754 MB medidos no
    notebook de 8 GB. Preguiçoso, o modelo só carrega na primeira fala; a taxa
    de amostragem, que o `Falante` precisa antes, vem do `.onnx.json` da voz.
    Com `descarregar_apos_s`, a memória volta depois de tanto tempo calado. O
    custo é a primeira fala depois disso esperar a carga (segundos, não ms).
    """

    def __init__(
        self,
        caminho: Path,
        *,
        preguicoso: bool = False,
        descarregar_apos_s: float = 0.0,
    ) -> None:
        if not caminho.exists():
            raise VozIndisponivel(
                f"Modelo de voz não encontrado em {caminho}.\n"
                "Baixe com:\n"
                "  python -m piper.download_voices pt_BR-faber-medium "
                "--download-dir voice/tts/voices"
            )
        self._caminho = caminho
        self._nome = caminho.stem
        self._trava = threading.RLock()
        self._voz = None
        self._ultima_fala = time.monotonic()
        self._descarregar_apos_s = descarregar_apos_s
        self._taxa = _taxa_do_json(caminho) if preguicoso else None

        if self._taxa is None:
            # Sem preguiça, ou sem o `.json` para saber a taxa: como sempre.
            self._carregar()
        else:
            print(f"voz: {self._nome} carrega na primeira fala")
            if descarregar_apos_s > 0:
                threading.Thread(
                    target=self._vigiar_ociosa, name="voz-ociosa", daemon=True
                ).start()

    def _carregar(self):  # noqa: ANN202 — PiperVoice, import só aqui
        with self._trava:
            if self._voz is not None:
                return self._voz
            try:
                from piper import PiperVoice
            except ImportError as erro:  # pragma: no cover
                raise VozIndisponivel(
                    "piper-tts não instalado. Rode `pip install -r voice/requirements.txt`."
                ) from erro
            inicio = time.perf_counter()
            try:
                self._voz = PiperVoice.load(str(self._caminho))
            except Exception as erro:  # pragma: no cover
                raise VozIndisponivel(f"Não consegui carregar {self._caminho.name}.") from erro
            if self._taxa is not None:
                print(f"voz: {self._nome} carregada em {(time.perf_counter() - inicio) * 1000:.0f}ms")
            return self._voz

    def _vigiar_ociosa(self) -> None:
        while True:
            time.sleep(min(10.0, max(1.0, self._descarregar_apos_s / 4)))
            with self._trava:
                if (
                    self._voz is not None
                    and time.monotonic() - self._ultima_fala >= self._descarregar_apos_s
                ):
                    self._voz = None
                    print(f"voz: {self._nome} solta — calada há {self._descarregar_apos_s:.0f}s")

    @property
    def carregada(self) -> bool:
        return self._voz is not None

    @property
    def identificador(self) -> str:
        """Qual voz está ativa. Vai para o console e, na fase 5, para o painel."""
        return f"piper:{self._nome}"

    @property
    def taxa_de_amostragem(self) -> int:
        if self._taxa is not None:
            return self._taxa
        return int(self._carregar().config.sample_rate)

    def sintetizar_em_pedacos(self, texto: str) -> Iterator[np.ndarray]:
        """Entrega áudio conforme o Piper gera, sem esperar a frase fechar.

        O `synthesize` já devolve um gerador; juntar tudo antes de tocar era
        desperdício mesmo aqui, e é o que impediria a voz privada de aproveitar
        os 151ms que D22 mediu.
        """
        if self._taxa is None:
            # Sem preguiça: exatamente como sempre foi — sem trava, o modelo
            # já carregado no construtor.
            for pedaco in self._voz.synthesize(texto):
                yield np.asarray(pedaco.audio_int16_array, dtype=np.int16)
            return
        with self._trava:  # quem solta a voz ociosa espera a frase acabar
            voz = self._carregar()
            self._ultima_fala = time.monotonic()
            for pedaco in voz.synthesize(texto):
                yield np.asarray(pedaco.audio_int16_array, dtype=np.int16)
            self._ultima_fala = time.monotonic()

    def sintetizar(self, texto: str) -> np.ndarray:
        pedacos = list(self.sintetizar_em_pedacos(texto))
        if not pedacos:
            return np.zeros(0, dtype=np.int16)
        return np.concatenate(pedacos)
