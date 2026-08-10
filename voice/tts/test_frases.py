"""Testes do corte de frases.

    .venv\\Scripts\\python.exe -m unittest discover -s voice -p "test_*.py"

Stdlib de propósito: o pipeline de voz não tem pytest e não é hora de trazer
uma dependência de teste só por causa deste módulo.
"""

from __future__ import annotations

import unittest

from .frases import AcumuladorDeFrases


def frases_de(*pedacos: str) -> list[str]:
    """Alimenta o acumulador pedaço a pedaço, como o LLM entrega."""
    acumulador = AcumuladorDeFrases()
    saida: list[str] = []
    for pedaco in pedacos:
        saida.extend(acumulador.alimentar(pedaco))
    resto = acumulador.esvaziar()
    if resto:
        saida.append(resto)
    return saida


class TestAcumuladorDeFrases(unittest.TestCase):
    def test_fecha_a_frase_no_ponto(self) -> None:
        self.assertEqual(
            frases_de("Meio-dia", ", senhor", ". Algo mais?"),
            ["Meio-dia, senhor.", "Algo mais?"],
        )

    def test_a_primeira_frase_sai_antes_do_resto_chegar(self) -> None:
        # O que faz o orçamento de 300ms fechar: não esperar o fim da resposta.
        acumulador = AcumuladorDeFrases()
        self.assertEqual(list(acumulador.alimentar("Está feito. ")), ["Está feito."])

    def test_nao_corta_numero_decimal(self) -> None:
        self.assertEqual(
            frases_de("A temperatura é 21.5 graus agora."),
            ["A temperatura é 21.5 graus agora."],
        )

    def test_nao_corta_hora(self) -> None:
        self.assertEqual(frases_de("São 12:30, senhor."), ["São 12:30, senhor."])

    def test_reticencias_chegando_token_a_token_nao_viram_fragmentos(self) -> None:
        # Reticências chegam um ponto por vez. O que não pode acontecer é
        # cortar entre eles e mandar "." sozinho para o sintetizador.
        # Fechar a frase depois do terceiro ponto é legítimo: reticências são
        # pausa, e cortar ali adianta o áudio em vez de atrasá-lo.
        self.assertEqual(frases_de("Bem", ".", ".", ".", " talvez."),
                         ["Bem...", "talvez."])

    def test_quebra_de_linha_fecha_frase(self) -> None:
        self.assertEqual(frases_de("Primeira\nSegunda"), ["Primeira", "Segunda"])

    def test_frase_longa_demais_corta_na_virgula(self) -> None:
        longa = "sim, " * 60
        primeira = frases_de(longa)[0]
        self.assertLess(len(primeira), 200)
        self.assertTrue(primeira.endswith(","))

    def test_texto_sem_pontuacao_final_nao_se_perde(self) -> None:
        self.assertEqual(frases_de("Pois não"), ["Pois não"])

    def test_stream_vazio_nao_produz_frase(self) -> None:
        self.assertEqual(frases_de(""), [])


if __name__ == "__main__":
    unittest.main()
