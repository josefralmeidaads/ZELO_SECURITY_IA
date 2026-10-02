"""A fila das frases que a API manda dizer sem ninguém ter perguntado.

Campainha, sirene de invasão e os avisos da câmera esperam aqui até o laço do
microfone poder falar — quem é dono do alto-falante é ele.

Regras, todas do ERROS.mp4 de 2026-10-02 (o Jose já fora da zona ouvindo
"está na porta", e a volta dele à zona calada):

- **Aviso velho não é aviso.** Passou de `PRAZO_S` esperando, sai da fila.
- **Campainha nova substitui a que ainda não tocou.** Cada toque toma uns 6s
  (dim-dom + frase); três toques seguidos enfileirados chegavam com a pessoa
  já em outro lugar. Vale o mais recente. O mesmo para a sirene.
- **Fila cheia descarta o mais antigo**, e não o que acabou de chegar.
"""

from __future__ import annotations

import threading
from collections import deque
from dataclasses import dataclass

PRAZO_S = 15.0
MAXIMO = 4

# O som antes da frase: nenhum, a campainha da porta, ou a sirene de invasão.
SONS = ("", "campainha", "sirene")


@dataclass(frozen=True, slots=True)
class Aviso:
    texto: str
    som: str  # um de SONS
    em: float


class FilaDeAvisos:
    def __init__(self, prazo_s: float = PRAZO_S, maximo: int = MAXIMO) -> None:
        self._prazo_s = prazo_s
        self._maximo = maximo
        self._itens: deque[Aviso] = deque()
        self._trava = threading.Lock()

    def por(self, texto: str, som: str, agora: float) -> None:
        aviso = Aviso(texto, som if som in SONS else "", agora)
        with self._trava:
            if aviso.som:
                # O toque novo diz onde a pessoa está agora; o antigo, onde
                # ela estava.
                self._itens = deque(i for i in self._itens if i.som != aviso.som)
            self._itens.append(aviso)
            while len(self._itens) > self._maximo:
                self._itens.popleft()

    def tirar(self, agora: float) -> Aviso | None:
        with self._trava:
            while self._itens:
                aviso = self._itens.popleft()
                if agora - aviso.em <= self._prazo_s:
                    return aviso
            return None
