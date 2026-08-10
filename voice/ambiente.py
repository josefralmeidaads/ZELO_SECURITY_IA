"""Carrega o `.env` da raiz para dentro de `os.environ`.

Sem isto, `.env.example` documenta variáveis que ninguém lê: tanto a API
quanto este pipeline consultam o ambiente do processo direto, e um `.env` na
raiz não chega lá sozinho. O sintoma prático era o wake word rodar no limiar
padrão 0.5 mesmo com 0.33 escrito no arquivo.

Sem dependência nova de propósito — `python-dotenv` resolveria isto, mas são
vinte linhas e o pipeline de voz não tem por que ganhar um pacote por causa
delas.

**Variável já definida no shell vence o arquivo.** É o que permite medir uma
coisa (`$env:WAKE_LIMIAR='0.4'`) sem editar a configuração de verdade.
"""

from __future__ import annotations

import os
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent


def carregar_dotenv(caminho: Path | None = None) -> int:
    """Devolve quantas variáveis foram definidas a partir do arquivo."""
    arquivo = caminho if caminho is not None else RAIZ / ".env"
    if not arquivo.is_file():
        return 0

    definidas = 0
    for linha in arquivo.read_text(encoding="utf-8").splitlines():
        chave, valor = _interpretar(linha)
        if chave is None or valor is None:
            continue
        if chave in os.environ:
            continue
        os.environ[chave] = valor
        definidas += 1
    return definidas


def _interpretar(linha: str) -> tuple[str | None, str | None]:
    linha = linha.strip()
    if not linha or linha.startswith("#") or "=" not in linha:
        return None, None

    chave, _, valor = linha.partition("=")
    chave = chave.strip()
    if chave.startswith("export "):
        chave = chave[len("export ") :].strip()
    if not chave:
        return None, None

    valor = valor.strip()
    if len(valor) >= 2 and valor[0] == valor[-1] and valor[0] in "\"'":
        valor = valor[1:-1]
    return chave, valor
