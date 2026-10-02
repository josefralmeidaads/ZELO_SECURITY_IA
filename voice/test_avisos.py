"""Testes da fila de avisos falados."""

from __future__ import annotations

import unittest

import numpy as np

from .audio.reproducao import sirene
from .avisos import FilaDeAvisos


class TestFilaDeAvisos(unittest.TestCase):
    def test_campainha_nova_substitui_a_que_nao_tocou(self) -> None:
        fila = FilaDeAvisos()
        fila.por("alguém está na porta", "campainha", 0.0)
        fila.por("pessoa identificada", "", 1.0)
        fila.por("José está na porta", "campainha", 2.0)
        self.assertEqual(fila.tirar(3.0).texto, "pessoa identificada")
        self.assertEqual(fila.tirar(3.0).texto, "José está na porta")
        self.assertIsNone(fila.tirar(3.0))

    def test_aviso_velho_sai_da_fila(self) -> None:
        fila = FilaDeAvisos(prazo_s=15.0)
        fila.por("velho", "", 0.0)
        fila.por("novo", "", 10.0)
        self.assertEqual(fila.tirar(20.0).texto, "novo")

    def test_fila_cheia_descarta_o_mais_antigo(self) -> None:
        fila = FilaDeAvisos(maximo=2)
        for i in range(3):
            fila.por(f"aviso {i}", "", float(i))
        self.assertEqual(fila.tirar(3.0).texto, "aviso 1")

    def test_campainha_e_sirene_nao_se_substituem(self) -> None:
        fila = FilaDeAvisos()
        fila.por("na porta", "campainha", 0.0)
        fila.por("invasão", "sirene", 0.5)
        self.assertEqual([fila.tirar(1.0).som, fila.tirar(1.0).som], ["campainha", "sirene"])


class TestSirene(unittest.TestCase):
    def test_dura_o_pedido_e_nao_estala(self) -> None:
        som = sirene(22_050, segundos=3.0)
        self.assertEqual(som.dtype, np.int16)
        self.assertAlmostEqual(len(som) / 22_050, 3.25, delta=0.01)
        self.assertLess(int(np.abs(som).max()), 32_767 * 0.45)
        self.assertEqual(int(som[0]), 0)
        self.assertEqual(int(som[-1]), 0)


if __name__ == "__main__":
    unittest.main()
