"""XTTS-v2 — a voz privada. Cliente da ponte, não o modelo.

voice/CLAUDE.md, inegociável 2: `publica` é o padrão. Esta voz só entra com
`VOICE_PROFILE=privada` explícito no ambiente, e nunca por edição de código.

O modelo em si vive noutro processo e noutro venv (`voice/ponte_xtts.py`).
Este arquivo só fala HTTP com ele. Duas consequências que importam:

1. O venv principal continua sem torch. A voz pública não pode quebrar porque
   alguém instalou a privada.
2. A ponte pode estar fora do ar. Quando estiver, o erro diz o comando que a
   sobe — em vez de o agente emudecer sem explicação.

D22: com `stream_chunk_size=10` a primeira amostra sai em 151ms de mediana,
dentro do alvo de 300ms. Quem sintetiza frase inteira antes de tocar joga isso
fora, por isso `sintetizar_em_pedacos` é o caminho normal e `sintetizar` é a
conveniência.
"""

from __future__ import annotations

from collections.abc import Iterator

import numpy as np

from .piper import VozIndisponivel

# Nada aqui sabe onde o áudio de referência está — inegociável 3 do
# voice/CLAUDE.md. Quem sabe é a ponte, que recebe o caminho do `.env`. Este
# processo só conhece uma URL em 127.0.0.1 e o identificador `xtts:privada`.
TEMPO_LIMITE_S = 30.0


class SintetizadorXtts:
    """Texto em português → áudio int16 mono, pedaço a pedaço.

    A taxa de amostragem vem da ponte, não de constante daqui: se um dia ela
    trocar de modelo, o `Falante` precisa abrir a saída na taxa certa, e uma
    constante desatualizada renderia voz de esquilo em vez de erro.
    """

    def __init__(self, url: str) -> None:
        try:
            import httpx
        except ImportError as erro:  # pragma: no cover
            raise VozIndisponivel(
                "httpx não instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        self._url = url.rstrip("/")
        self._cliente = httpx.Client(timeout=TEMPO_LIMITE_S)

        try:
            saude = self._cliente.get(f"{self._url}/saude", timeout=5.0).json()
        except Exception as erro:
            raise VozIndisponivel(
                f"A ponte da voz privada não responde em {self._url}.\n"
                "Suba com:\n"
                "  $env:COQUI_TOS_AGREED='1'\n"
                "  .\\voice\\.venv-xtts\\Scripts\\python.exe voice\\ponte_xtts.py "
                "--referencia <seu.wav>\n"
                "Ou volte para VOICE_PROFILE=publica."
            ) from erro

        self._identificador = str(saude.get("voz", "xtts:privada"))
        self._taxa = int(saude["taxa"])

    @property
    def identificador(self) -> str:
        """Qual voz está ativa — o perfil, nunca o arquivo de referência."""
        return self._identificador

    @property
    def taxa_de_amostragem(self) -> int:
        return self._taxa

    def sintetizar_em_pedacos(self, texto: str) -> Iterator[np.ndarray]:
        """Entrega áudio conforme a ponte gera, sem esperar a frase fechar."""
        resto = b""
        with self._cliente.stream(
            "POST", f"{self._url}/falar", json={"texto": texto}
        ) as resposta:
            resposta.raise_for_status()
            for bloco in resposta.iter_bytes():
                dados = resto + bloco
                # Um pedaço HTTP pode partir uma amostra ao meio; o byte órfão
                # espera o próximo. Sem isto, cada emenda vira um estalo.
                util = len(dados) - len(dados) % 2
                resto = dados[util:]
                if util:
                    yield np.frombuffer(dados[:util], dtype="<i2")

    def sintetizar(self, texto: str) -> np.ndarray:
        pedacos = list(self.sintetizar_em_pedacos(texto))
        if not pedacos:
            return np.zeros(0, dtype=np.int16)
        return np.concatenate(pedacos)

    def fechar(self) -> None:
        self._cliente.close()
