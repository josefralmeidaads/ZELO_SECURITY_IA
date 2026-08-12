"""Testes da parte pura da gravação de referência.

    .venv\\Scripts\\python.exe -m unittest discover -s voice -p "test_*.py"

Só o que decide sozinho: avaliação, aparo e montagem. Microfone e terminal
ficam de fora — o que este arquivo protege é o critério, não o stream.
"""

from __future__ import annotations

import unittest

import numpy as np

from .gravar_referencia import (
    PAUSA_ENTRE_TOMADAS_S,
    TAXA_ALVO,
    aparar,
    avaliar,
    montar,
)


def tom(segundos: float, amplitude: int, taxa: int = TAXA_ALVO) -> np.ndarray:
    """Uma senoide de 200Hz — grave o bastante para parecer voz ao RMS."""
    t = np.arange(int(taxa * segundos)) / taxa
    return (np.sin(2 * np.pi * 200 * t) * amplitude).astype(np.int16)


def silencio(segundos: float, taxa: int = TAXA_ALVO) -> np.ndarray:
    return np.zeros(int(taxa * segundos), dtype=np.int16)


class TestAvaliar(unittest.TestCase):
    def test_aprova_tomada_limpa(self) -> None:
        self.assertTrue(avaliar(tom(3.0, 12_000), TAXA_ALVO, 25).aprovada)

    def test_reprova_estouro(self) -> None:
        # O defeito irrecuperável: a amostra ceifada não volta na normalização.
        veredito = avaliar(tom(3.0, 32_600), TAXA_ALVO, 25)
        self.assertFalse(veredito.aprovada)
        self.assertIn("estourado", " ".join(veredito.avisos))

    def test_reprova_quando_quase_nada_entrou(self) -> None:
        veredito = avaliar(tom(3.0, 900), TAXA_ALVO, 25)
        self.assertFalse(veredito.aprovada)
        self.assertIn("quase nada", " ".join(veredito.avisos))

    def test_nivel_baixo_avisa_mas_aceita(self) -> None:
        # Microfone USB com ganho conservador é comum. Reprovar aqui deixaria
        # a gravação impossível para quem não pode mexer no ganho.
        veredito = avaliar(tom(3.0, 3_000), TAXA_ALVO, 25)
        self.assertTrue(veredito.aprovada)
        self.assertIn("nível baixo", " ".join(veredito.avisos))

    def test_reprova_tomada_curta(self) -> None:
        self.assertFalse(avaliar(tom(0.3, 12_000), TAXA_ALVO, 25).aprovada)

    def test_sala_barulhenta_aperta_o_criterio(self) -> None:
        # A mesma tomada passa na sala silenciosa e reprova na barulhenta:
        # o que importa é a distância entre voz e ruído, não o volume da voz.
        tomada = tom(3.0, 4_000)
        self.assertTrue(avaliar(tomada, TAXA_ALVO, 25).aprovada)
        self.assertFalse(avaliar(tomada, TAXA_ALVO, 2_000).aprovada)


class TestAparar(unittest.TestCase):
    def test_corta_o_silencio_das_pontas(self) -> None:
        bruto = np.concatenate([silencio(2.0), tom(1.0, 12_000), silencio(2.0)])
        aparado = aparar(bruto, TAXA_ALVO, 250)
        # Sobra a fala mais a folga dos dois lados, não os quatro segundos.
        self.assertLess(aparado.size / TAXA_ALVO, 1.5)
        self.assertGreater(aparado.size / TAXA_ALVO, 1.0)

    def test_guarda_folga_antes_da_primeira_silaba(self) -> None:
        bruto = np.concatenate([silencio(1.0), tom(1.0, 12_000)])
        aparado = aparar(bruto, TAXA_ALVO, 250)
        self.assertGreater(aparado.size, TAXA_ALVO)

    def test_silencio_puro_volta_inteiro(self) -> None:
        # Sem nada acima do limiar não há o que aparar; devolver vazio faria a
        # avaliação reclamar de "curta demais" em vez de "muito baixo".
        bruto = silencio(1.0)
        self.assertEqual(aparar(bruto, TAXA_ALVO, 250).size, bruto.size)


class TestMontar(unittest.TestCase):
    def test_insere_pausa_entre_tomadas(self) -> None:
        tomadas = [tom(1.0, 12_000), tom(1.0, 12_000)]
        inteiro = montar(tomadas, TAXA_ALVO)
        esperado = 2 * TAXA_ALVO + int(TAXA_ALVO * PAUSA_ENTRE_TOMADAS_S)
        self.assertEqual(inteiro.size, esperado)

    def test_normaliza_o_pico_para_menos_tres_dbfs(self) -> None:
        inteiro = montar([tom(1.0, 5_000)], TAXA_ALVO)
        self.assertAlmostEqual(
            int(np.max(np.abs(inteiro))), int(0.708 * 32_767), delta=200
        )

    def test_normaliza_o_conjunto_e_nao_cada_tomada(self) -> None:
        # A diferença de intensidade entre frases faz parte do que se clona;
        # igualar tomada a tomada apagaria justamente isso.
        inteiro = montar([tom(1.0, 12_000), tom(1.0, 6_000)], TAXA_ALVO)
        metade = inteiro.size // 2
        primeira = int(np.max(np.abs(inteiro[:metade])))
        segunda = int(np.max(np.abs(inteiro[metade:])))
        self.assertGreater(primeira, segunda * 1.5)

    def test_sem_tomadas_devolve_vazio(self) -> None:
        self.assertEqual(montar([], TAXA_ALVO).size, 0)


if __name__ == "__main__":
    unittest.main()
