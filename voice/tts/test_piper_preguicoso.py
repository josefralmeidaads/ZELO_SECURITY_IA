"""O Piper que só carrega na primeira fala (branch aux, 2026-10-07)."""

from __future__ import annotations

import json
import sys
import tempfile
import time
import types
import unittest
from pathlib import Path

from .engines.piper import SintetizadorPiper


class _VozFalsa:
    cargas = 0

    def __init__(self) -> None:
        self.config = types.SimpleNamespace(sample_rate=22050)

    @classmethod
    def load(cls, caminho: str) -> _VozFalsa:
        cls.cargas += 1
        return cls()

    def synthesize(self, texto: str):  # noqa: ANN201
        for _ in texto.split():
            yield types.SimpleNamespace(audio_int16_array=[1, 2, 3])


class TestPiperPreguicoso(unittest.TestCase):
    def setUp(self) -> None:
        _VozFalsa.cargas = 0
        self._antes = sys.modules.get("piper")
        sys.modules["piper"] = types.SimpleNamespace(PiperVoice=_VozFalsa)
        self._pasta = tempfile.TemporaryDirectory()
        self.modelo = Path(self._pasta.name) / "pt_BR-faber-medium.onnx"
        self.modelo.write_bytes(b"")
        Path(f"{self.modelo}.json").write_text(
            json.dumps({"audio": {"sample_rate": 22050}}), encoding="utf-8"
        )

    def tearDown(self) -> None:
        if self._antes is None:
            sys.modules.pop("piper", None)
        else:
            sys.modules["piper"] = self._antes
        self._pasta.cleanup()

    def test_sem_preguica_carrega_ja_como_sempre(self) -> None:
        voz = SintetizadorPiper(self.modelo)
        self.assertEqual(_VozFalsa.cargas, 1)
        self.assertEqual(voz.taxa_de_amostragem, 22050)

    def test_preguicoso_so_carrega_na_primeira_fala(self) -> None:
        voz = SintetizadorPiper(self.modelo, preguicoso=True)
        self.assertEqual(_VozFalsa.cargas, 0)
        self.assertEqual(voz.taxa_de_amostragem, 22050)
        self.assertEqual(voz.identificador, "piper:pt_BR-faber-medium")
        self.assertEqual(_VozFalsa.cargas, 0)
        self.assertEqual(len(voz.sintetizar("bom dia senhor")), 9)
        voz.sintetizar("de novo")
        self.assertEqual(_VozFalsa.cargas, 1)

    def test_sem_o_json_nao_arrisca_a_taxa_e_carrega_ja(self) -> None:
        Path(f"{self.modelo}.json").unlink()
        voz = SintetizadorPiper(self.modelo, preguicoso=True)
        self.assertEqual(_VozFalsa.cargas, 1)
        self.assertEqual(voz.taxa_de_amostragem, 22050)

    def test_solta_a_memoria_depois_de_calada(self) -> None:
        voz = SintetizadorPiper(self.modelo, preguicoso=True, descarregar_apos_s=1.0)
        voz.sintetizar("aviso")
        self.assertTrue(voz.carregada)
        prazo = time.monotonic() + 5
        while voz.carregada and time.monotonic() < prazo:
            time.sleep(0.1)
        self.assertFalse(voz.carregada)
        voz.sintetizar("outro aviso")
        self.assertEqual(_VozFalsa.cargas, 2)


if __name__ == "__main__":
    unittest.main()
