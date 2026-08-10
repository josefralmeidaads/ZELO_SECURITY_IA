"""Medição de latência por etapa.

O orçamento de docs/planejamento.md §5 só serve se for medido a cada volta.
Aqui é onde a fase 1 produz os dois números que o roadmap pede: latência
de captura e de transcrição, e a taxa de falso positivo do wake word (D18).
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

# Alvos de docs/planejamento.md §5, em milissegundos.
ALVOS_MS: dict[str, int] = {
    "captura": 200,
    "transcricao": 800,
    "resolucao": 100,
    # "resposta" e não "llm": desde a fase 4 nem toda volta passa pelo modelo —
    # comando de dispositivo é resolvido no domínio. O alvo é o mesmo porque o
    # que o usuário sente é o tempo até o agente começar a falar.
    "resposta": 1_500,
    "sintese": 300,
    # `execucao` fica sem alvo de propósito: D6 tirou o dispositivo do caminho
    # crítico ("o agente fala antes de a luz responder"). Medir continua útil;
    # cobrar, não.
}

VERDE = "\033[32m"
AMARELO = "\033[33m"
VERMELHO = "\033[31m"
CINZA = "\033[90m"
FIM = "\033[0m"


@dataclass(slots=True)
class Etapa:
    nome: str
    inicio: float
    fim: float | None = None

    @property
    def duracao_ms(self) -> float:
        if self.fim is None:
            return 0.0
        return (self.fim - self.inicio) * 1_000


@dataclass(slots=True)
class Cronometro:
    """Acumula as etapas de uma interação.

    Espelha `EtapaDaInteracao` do domínio (docs/decisoes.md D2). Quando a
    fase 4 criar o agregado `Interacao`, este cronômetro passa a alimentá-lo
    em vez de imprimir no console.
    """

    etapas: list[Etapa] = field(default_factory=list)

    def iniciar(self, nome: str) -> None:
        self.etapas.append(Etapa(nome=nome, inicio=time.perf_counter()))

    def registrar(self, nome: str, duracao_ms: float) -> None:
        """Anota uma etapa que outro processo mediu.

        Desde a fase 4, `resolucao` e `execucao` são cronometradas pelo
        agregado `Interacao`, do lado da API (D2). Remedi-las aqui daria
        números diferentes para a mesma coisa — e dois relógios discordando é
        pior que um relógio só.
        """
        inicio = time.perf_counter()
        self.etapas.append(
            Etapa(nome=nome, inicio=inicio, fim=inicio + duracao_ms / 1_000)
        )

    def encerrar(self, nome: str) -> float:
        for etapa in reversed(self.etapas):
            if etapa.nome == nome and etapa.fim is None:
                etapa.fim = time.perf_counter()
                return etapa.duracao_ms
        raise KeyError(f"Etapa '{nome}' não estava aberta.")

    def relatorio(self) -> str:
        linhas = []
        for etapa in self.etapas:
            alvo = ALVOS_MS.get(etapa.nome)
            gasto = etapa.duracao_ms
            if alvo is None:
                cor = CINZA
                sufixo = ""
            elif gasto <= alvo:
                cor, sufixo = VERDE, f" / {alvo}ms"
            elif gasto <= alvo * 2:
                cor, sufixo = AMARELO, f" / {alvo}ms"
            else:
                cor, sufixo = VERMELHO, f" / {alvo}ms"
            linhas.append(f"  {etapa.nome:<14}{cor}{gasto:7.0f}ms{sufixo}{FIM}")
        return "\n".join(linhas)
