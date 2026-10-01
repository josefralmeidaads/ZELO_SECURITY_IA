"""O alto-falante que fica do outro lado do socket.

Quando a pergunta veio do celular, a resposta tem que sair no celular. Um
agente que é perguntado no telefone e responde na caixa da sala é inútil de
outro cômodo — e do lado da máquina é pior, porque a frase sai duas vezes,
defasada pela viagem.

A classe imita `Falante` de propósito: `_responder` em `voice/principal.py` não
sabe qual dos dois recebeu, e não precisa saber. Mesmo `enfileirar`, mesmo
`aguardar_silencio`, mesmo `calar`.
"""

from __future__ import annotations

import base64
from typing import Protocol

import numpy as np


class Reportador(Protocol):
    """O pouco que este módulo precisa do `Cerebro`.

    Escrito como Protocol para o teste poder trocá-lo por uma lista, e para
    este arquivo não depender do cérebro inteiro só para mandar três eventos.
    """

    def reportar_em_ordem(self, **evento: object) -> None: ...


class FalanteRemoto:
    """Manda a fala sintetizada para o navegador em vez de para a placa.

    **Não descarta pedaço nenhum**, e é a diferença que justifica existir um
    segundo caminho de envio. O `reportar` normal joga fora o aviso mais velho
    quando a fila enche, porque nível de áudio e uso de CPU perdem o valor em
    milissegundos. Áudio não: um pedaço perdido no meio não degrada a resposta,
    corta uma sílaba fora e vira outra palavra.
    """

    def __init__(
        self,
        cerebro: Reportador,
        taxa: int,
        destino: str = "",
        aviso: bool = False,
    ) -> None:
        self._cerebro = cerebro
        self._taxa = taxa
        # Em qual satélite esta fala deve sair (fase 9). Vazio = todos, que é
        # o comportamento de quando havia um aparelho só.
        self._destino = destino
        # Aviso da casa (a campainha), tocado também na placa da máquina: o
        # painel aberto nela mesma descarta, senão a frase sairia duas vezes
        # na mesma sala.
        self._aviso = aviso
        self._abriu = False

    def enfileirar(self, audio: np.ndarray) -> None:
        if audio.size == 0:
            return

        if not self._abriu:
            # A taxa depende do sintetizador carregado — 22050 no Piper, 24000
            # no XTTS — e o navegador não tem como adivinhar. Vai uma vez, no
            # primeiro pedaço, para não custar bytes em todos os outros.
            self._cerebro.reportar_em_ordem(
                tipo="fala.inicio", taxa=self._taxa, **self._para_quem()
            )
            self._abriu = True

        pedaco = np.ascontiguousarray(audio, dtype="<i2")
        self._cerebro.reportar_em_ordem(
            tipo="fala.pedaco",
            pcm=base64.b64encode(pedaco.tobytes()).decode("ascii"),
            **self._para_quem(),
        )

    def calar(self) -> int:
        """O botão vermelho, do lado de lá.

        Devolve zero porque quem tem os blocos em espera é o navegador — daqui
        não dá para saber quantos morreram. Mentir um número faria o painel
        exibir uma medida inventada.
        """
        self._encerrar()
        return 0

    def aguardar_silencio(self) -> None:
        """Fecha a fala. **Não espera o navegador terminar de tocar.**

        Esperar exigiria o navegador confirmar de volta, e o valor disso seria
        segurar o laço do microfone da máquina por causa de um alto-falante que
        está noutro aparelho. O que este método protege — o wake word local não
        disputar com a própria resposta — não se aplica: o som está saindo a
        metros de distância, no celular.
        """
        self._encerrar()

    def _encerrar(self) -> None:
        if not self._abriu:
            return
        self._cerebro.reportar_em_ordem(tipo="fala.fim", **self._para_quem())
        self._abriu = False

    def _para_quem(self) -> dict[str, object]:
        """O campo de destino, ou nada.

        Omitido quando vazio, e não mandado como string vazia: o contrato
        trata ausente como "todos", e uma string vazia seria um endereço que
        não existe — a fala não sairia em lugar nenhum.
        """
        campos: dict[str, object] = {"destino": self._destino} if self._destino else {}
        if self._aviso:
            campos["aviso"] = True
        return campos
