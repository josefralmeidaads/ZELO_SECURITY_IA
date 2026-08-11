"""Cliente do orquestrador — `POST /conversar`, em streaming.

voice/CLAUDE.md: o pipeline de voz fica **fora do Turborepo** e conversa com a
API por HTTP. Toda a decisão (persona, sessão, roteamento de modelo) vive lá;
aqui só entra fala e sai fala.

O corpo da resposta é NDJSON: uma linha JSON por evento, chegando aos poucos.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from dataclasses import dataclass, field


class CerebroIndisponivel(RuntimeError):
    """A API não respondeu."""


@dataclass(frozen=True, slots=True)
class Pedaco:
    texto: str


@dataclass(frozen=True, slots=True)
class Fim:
    sessao_id: str
    resposta: str
    primeira_palavra_ms: float
    total_ms: float
    # Como o orquestrador entendeu o enunciado: `comando`, `conversa`,
    # `pedir_desambiguacao`... É o que diz se a resposta veio da casa ou do
    # LLM — sem isso o cronômetro daqui rotula tudo como "llm" e mente.
    intencao: str = "desconhecida"
    # Duração por etapa, medida pelo domínio (D2).
    etapas_ms: dict[str, float] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class Erro:
    codigo: str
    mensagem: str


Evento = Pedaco | Fim | Erro


class Cerebro:
    def __init__(self, url: str, timeout: float = 120.0) -> None:
        try:
            import httpx
        except ImportError as erro:  # pragma: no cover
            raise CerebroIndisponivel(
                "httpx não instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        self._httpx = httpx
        self._url = url.rstrip("/")
        self._timeout = timeout

    def reportar(self, **evento: object) -> None:
        """Avisa o painel do que está acontecendo agora.

        Melhor esforço, de propósito: painel fechado, API caindo ou rede lenta
        não podem atrasar a escuta. O indicador ao vivo é conveniência; o
        pipeline de voz é a função.
        """
        try:
            self._httpx.post(
                f"{self._url}/pipeline", json=evento, timeout=1.0
            )
        except Exception:  # noqa: BLE001 — ver docstring
            pass

    def escolha_de_audio(self) -> dict[str, str | None] | None:
        """O dispositivo que o painel escolheu, ou `None` se não deu para saber.

        `None` em cada lado significa "o painel nunca escolheu" — vale o
        `.env`. String vazia significa "siga o padrão do Windows", que é uma
        escolha e precisa ser distinguível da ausência.

        Melhor esforço como o `reportar`: API fora do ar não pode travar a
        vigia de áudio, que roda numa thread do pipeline.
        """
        try:
            resposta = self._httpx.get(f"{self._url}/audio/escolha", timeout=1.0)
            if resposta.status_code != 200:
                return None
            dado = resposta.json()
        except Exception:  # noqa: BLE001 — ver docstring
            return None

        if not isinstance(dado, dict):
            return None

        def texto(chave: str) -> str | None:
            valor = dado.get(chave)
            return valor if isinstance(valor, str) else None

        return {"entrada": texto("entrada"), "saida": texto("saida")}

    def conversar(
        self,
        texto: str,
        sessao_id: str | None = None,
        confianca: float | None = None,
    ) -> Iterator[Evento]:
        """Manda o enunciado ao orquestrador.

        `confianca` não é opcional por acaso — é o que alimenta a regra 1 do
        `ResolvedorDeIntencao`: transcrição fraca vira pedido de repetição em
        vez de comando executado no escuro. Sem ela, o campo existe no contrato
        e a regra nunca dispara na prática: medido com voz real, uma
        transcrição de confiança 0.02 chegou ao LLM, que respondeu inventando.
        """
        corpo: dict[str, object] = {"texto": texto}
        if sessao_id:
            corpo["sessaoId"] = sessao_id
        if confianca is not None:
            # O contrato aceita 0..1; o STT pode devolver fora por arredondamento.
            corpo["confianca"] = max(0.0, min(1.0, round(float(confianca), 3)))

        endereco = f"{self._url}/conversar"
        try:
            with self._httpx.stream(
                "POST", endereco, json=corpo, timeout=self._timeout
            ) as resposta:
                if resposta.status_code != 200:
                    resposta.read()
                    raise CerebroIndisponivel(
                        f"{endereco} respondeu {resposta.status_code}: {resposta.text.strip()}"
                    )
                for linha in resposta.iter_lines():
                    evento = _interpretar(linha)
                    if evento is not None:
                        yield evento
        except self._httpx.HTTPError as erro:
            raise CerebroIndisponivel(
                f"Não consegui falar com o orquestrador em {endereco}.\n"
                "Suba a API com:  pnpm --filter @iron/api dev"
            ) from erro


def _interpretar(linha: str) -> Evento | None:
    linha = linha.strip()
    if not linha:
        return None
    try:
        dado = json.loads(linha)
    except json.JSONDecodeError:
        # Ruído de versão nova não derruba a conversa.
        return None

    tipo = dado.get("tipo")
    if tipo == "pedaco":
        return Pedaco(texto=dado["texto"])
    if tipo == "fim":
        # `.get` nos campos novos: versão antiga da API não os manda, e isso
        # não é motivo para derrubar a conversa.
        return Fim(
            sessao_id=dado["sessaoId"],
            resposta=dado["resposta"],
            primeira_palavra_ms=float(dado["primeiraPalavraMs"]),
            total_ms=float(dado["totalMs"]),
            intencao=dado.get("intencao", "desconhecida"),
            etapas_ms={
                nome: float(valor)
                for nome, valor in dado.get("etapasMs", {}).items()
            },
        )
    if tipo == "erro":
        return Erro(codigo=dado.get("codigo", "desconhecido"), mensagem=dado["mensagem"])
    return None
