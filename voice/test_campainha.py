"""Testes do som da campainha."""

from __future__ import annotations

import unittest

import numpy as np

from .audio.reproducao import campainha


class TestCampainha(unittest.TestCase):
    def test_dura_o_dim_dom_e_respeita_a_taxa_do_sintetizador(self) -> None:
        for taxa in (22_050, 24_000):
            som = campainha(taxa)
            self.assertEqual(som.dtype, np.int16)
            self.assertAlmostEqual(len(som) / taxa, 1.9, delta=0.01)

    def test_nao_satura_nem_estala(self) -> None:
        som = campainha(22_050)
        self.assertLess(int(np.abs(som).max()), 32_767 * 0.4)
        # Começa e termina no zero: sem clique nas bordas.
        self.assertEqual(int(som[0]), 0)
        self.assertEqual(int(som[-1]), 0)


if __name__ == "__main__":
    unittest.main()
