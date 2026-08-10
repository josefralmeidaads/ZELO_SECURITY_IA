"""Corta o texto do LLM em frases, enquanto ele ainda está escrevendo.

Esta é a peça que faz o orçamento de D6 fechar. O alvo é a **primeira amostra
de áudio em 300ms**; esperar o LLM terminar para só então sintetizar estoura
isso sozinho, porque a resposta inteira leva alguns segundos.

A regra prática: sintetize a primeira frase assim que ela fechar. As demais são
sintetizadas enquanto a anterior toca, e a latência delas deixa de ser
perceptível.
"""

from __future__ import annotations

from collections.abc import Iterator

# `:` e `;` entram: em resposta falada eles marcam pausa tão bem quanto ponto.
TERMINADORES = ".!?…:;"

# Acima disto, corta na primeira vírgula. Frase muito longa atrasa o áudio e,
# pior, faz a primeira frase da resposta demorar — que é a que o usuário sente.
LIMITE_DE_CARACTERES = 180

# Curto demais para ser frase: "3." num número, "Sr." numa abreviação.
MINIMO_DE_CARACTERES = 4


class AcumuladorDeFrases:
    """Recebe pedaços do LLM e devolve frases prontas para sintetizar."""

    def __init__(self) -> None:
        self._buffer = ""

    def alimentar(self, pedaco: str) -> Iterator[str]:
        self._buffer += pedaco
        while True:
            corte = self._encontrar_corte()
            if corte is None:
                return
            frase = self._buffer[:corte].strip()
            self._buffer = self._buffer[corte:].lstrip()
            if frase:
                yield frase

    def esvaziar(self) -> str | None:
        """O que sobrou quando o stream acabou sem pontuação final."""
        resto = self._buffer.strip()
        self._buffer = ""
        return resto or None

    def _encontrar_corte(self) -> int | None:
        for indice, caractere in enumerate(self._buffer):
            if caractere == "\n":
                return indice + 1
            if caractere not in TERMINADORES:
                continue
            if indice + 1 < MINIMO_DE_CARACTERES:
                continue
            # Terminador colado em dígito dos dois lados é número decimal ou
            # data ("3.5", "12:30"), não fim de frase.
            anterior = self._buffer[indice - 1] if indice else ""
            seguinte = self._buffer[indice + 1 : indice + 2]
            if anterior.isdigit() and seguinte.isdigit():
                continue
            # Sem o caractere seguinte não dá para saber se a frase fechou —
            # pode ser reticências chegando token a token.
            if seguinte == "":
                return None
            if seguinte.isspace():
                return indice + 1

        if len(self._buffer) >= LIMITE_DE_CARACTERES:
            virgula = self._buffer.rfind(", ", 0, LIMITE_DE_CARACTERES)
            if virgula > MINIMO_DE_CARACTERES:
                return virgula + 1
        return None
