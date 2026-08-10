"""Testes do carregamento do `.env`."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

from .ambiente import carregar_dotenv


class TestCarregarDotenv(unittest.TestCase):
    def setUp(self) -> None:
        self._diretorio = tempfile.TemporaryDirectory()
        self.arquivo = Path(self._diretorio.name) / ".env"
        self._sujeira: list[str] = []

    def tearDown(self) -> None:
        for chave in self._sujeira:
            os.environ.pop(chave, None)
        self._diretorio.cleanup()

    def escrever(self, conteudo: str, *chaves: str) -> None:
        self.arquivo.write_text(conteudo, encoding="utf-8")
        self._sujeira.extend(chaves)

    def test_le_pares_simples(self) -> None:
        self.escrever("TESTE_LIMIAR=0.33\n", "TESTE_LIMIAR")
        self.assertEqual(carregar_dotenv(self.arquivo), 1)
        self.assertEqual(os.environ["TESTE_LIMIAR"], "0.33")

    def test_ignora_comentario_e_linha_vazia(self) -> None:
        self.escrever("# comentário\n\nTESTE_A=1\n", "TESTE_A")
        self.assertEqual(carregar_dotenv(self.arquivo), 1)

    def test_tira_aspas_do_valor(self) -> None:
        self.escrever('TESTE_URL="http://127.0.0.1:3333"\n', "TESTE_URL")
        carregar_dotenv(self.arquivo)
        self.assertEqual(os.environ["TESTE_URL"], "http://127.0.0.1:3333")

    def test_valor_com_igual_dentro_sobrevive(self) -> None:
        self.escrever("TESTE_TOKEN=abc=def=ghi\n", "TESTE_TOKEN")
        carregar_dotenv(self.arquivo)
        self.assertEqual(os.environ["TESTE_TOKEN"], "abc=def=ghi")

    def test_o_shell_vence_o_arquivo(self) -> None:
        # É o que permite medir uma coisa sem editar a configuração de verdade.
        os.environ["TESTE_PRIORIDADE"] = "do-shell"
        self.escrever("TESTE_PRIORIDADE=do-arquivo\n", "TESTE_PRIORIDADE")
        self.assertEqual(carregar_dotenv(self.arquivo), 0)
        self.assertEqual(os.environ["TESTE_PRIORIDADE"], "do-shell")

    def test_arquivo_ausente_nao_estoura(self) -> None:
        self.assertEqual(carregar_dotenv(self.arquivo.parent / "nao-existe"), 0)


if __name__ == "__main__":
    unittest.main()
