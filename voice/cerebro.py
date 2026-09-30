"""Cliente do orquestrador — `POST /conversar`, em streaming.

voice/CLAUDE.md: o pipeline de voz fica **fora do Turborepo** e conversa com a
API por HTTP. Toda a decisão (persona, sessão, roteamento de modelo) vive lá;
aqui só entra fala e sai fala.

O corpo da resposta é NDJSON: uma linha JSON por evento, chegando aos poucos.
"""

from __future__ import annotations

import json
import queue
import threading
import time
from collections.abc import Callable, Iterator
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


# Quantos avisos podem esperar para sair. Pequeno de propósito: se a fila
# encheu, o painel está mais lento que o pipeline, e aviso velho de estado ao
# vivo não vale nada — o mais novo já o substituiu.
# Vinte e quatro bastavam quando tudo aqui era aviso de estado. A fala
# sintetizada indo para o celular passa pela mesma fila, e uma resposta longa
# do Piper enche isso antes de o carteiro dar a primeira volta.
FILA_DE_AVISOS = 256


class Cerebro:
    def __init__(
        self, url: str, timeout: float = 120.0, token: str = ""
    ) -> None:
        try:
            import httpx
        except ImportError as erro:  # pragma: no cover
            raise CerebroIndisponivel(
                "httpx não instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        self._httpx = httpx
        self._url = url.rstrip("/")
        self._timeout = timeout

        # Conexão viva para os avisos. `httpx.post` no nível do módulo abre e
        # fecha um TCP a cada chamada; com o nível de áudio saindo sete vezes
        # por segundo, isso é um aperto de mão por aviso.
        self._token = token
        cabecalhos = {} if token == "" else {"authorization": f"Bearer {token}"}
        self._cliente = httpx.Client(timeout=1.0, headers=cabecalhos)

        self._socket: object | None = None
        self._proxima_tentativa = 0.0

        # Quem atende as ordens vindas da API. Definido depois da construção
        # porque quem sabe calar é o laço de voz, não este cliente.
        self.ao_comando: Callable[[dict[str, object]], None] | None = None
        self._ouvindo = threading.Thread(target=self._ouvir, daemon=True)
        self._ouvindo.start()

        self._avisos: queue.Queue[dict[str, object]] = queue.Queue(
            maxsize=FILA_DE_AVISOS
        )
        self._carteiro = threading.Thread(target=self._entregar, daemon=True)
        self._carteiro.start()

    def reportar(self, **evento: object) -> None:
        """Avisa o painel do que está acontecendo agora. **Não bloqueia.**

        Enfileira e volta na hora. É o ponto que mais importa deste arquivo: os
        três lugares que chamam isto são quentes — o laço que lê o microfone, a
        thread que escreve no alto-falante, e o `enfileirar` que fica dentro do
        caminho crítico de D6. Um POST síncrono ali soma latência ao orçamento
        de 300ms da primeira amostra e engasga o áudio na reprodução.

        Descarta o mais velho quando a fila enche, em vez de esperar por uma
        vaga: aviso de estado ao vivo perde o valor em milissegundos, e travar
        a captura para entregar um nível de áudio de meio segundo atrás seria o
        pior dos dois mundos.

        Melhor esforço, de propósito: painel fechado, API caindo ou rede lenta
        não podem atrasar a escuta. O indicador ao vivo é conveniência; o
        pipeline de voz é a função.
        """
        try:
            self._avisos.put_nowait(evento)
        except queue.Full:
            try:
                self._avisos.get_nowait()
                self._avisos.put_nowait(evento)
            except (queue.Empty, queue.Full):  # pragma: no cover
                pass

    def reportar_em_ordem(self, **evento: object) -> None:
        """Como `reportar`, mas **espera vaga em vez de descartar**.

        Existe para o áudio da fala e para mais nada. Aviso de estado perde o
        valor em milissegundos e descartar o mais velho é o certo; um pedaço de
        PCM perdido no meio de uma frase não degrada a resposta, corta uma
        sílaba fora e vira outra palavra.

        Espera com teto: se o painel fechou e a fila parou de escoar, dois
        segundos por pedaço travariam a volta inteira. Passou disso, desiste —
        o som já não tem para onde ir.
        """
        try:
            self._avisos.put(evento, timeout=2.0)
        except queue.Full:  # pragma: no cover
            pass

    def _entregar(self) -> None:
        while True:
            evento = self._avisos.get()
            if self._enviar_pelo_socket(evento):
                continue
            try:
                self._cliente.post(f"{self._url}/pipeline", json=evento)
            except Exception:  # noqa: BLE001 — ver docstring de `reportar`
                pass

    def _ouvir(self) -> None:
        """Escuta as ordens da API, numa conexão só dela.

        Separada da que envia, e não a mesma nos dois sentidos: a thread que
        entrega avisos já usa aquele socket, e o `websocket-client` não promete
        que enviar e receber ao mesmo tempo na mesma conexão seja seguro. Duas
        conexões custam nada e removem a dúvida.

        Sem a biblioteca, ou com a API fora do ar, este laço só dorme — e o
        pipeline de voz continua funcionando inteiro. Ordem do painel é
        conveniência; escutar e responder é a função.
        """
        while True:
            try:
                from websocket import create_connection
            except ImportError:
                return

            endereco = self._endereco_do_socket("/pipeline/comandos")
            try:
                socket = create_connection(endereco, timeout=5)
            except Exception:  # noqa: BLE001 — ver docstring
                time.sleep(3.0)
                continue
            # O prazo de 5s é para conectar. Deixado no socket, vale também
            # para o `recv` — e ordem do painel é rara: a conexão caía por
            # silêncio e reabria a cada 6s, para sempre.
            socket.settimeout(None)

            try:
                while True:
                    bruto = socket.recv()
                    if not bruto:
                        break
                    try:
                        ordem = json.loads(bruto)
                    except json.JSONDecodeError:
                        continue
                    if isinstance(ordem, dict) and self.ao_comando is not None:
                        self.ao_comando(ordem)
            except Exception:  # noqa: BLE001 — ver docstring
                pass
            finally:
                try:
                    socket.close()
                except Exception:  # noqa: BLE001
                    pass
            time.sleep(1.0)

    def _enviar_pelo_socket(self, evento: dict[str, object]) -> bool:
        """Tenta pelo WebSocket. Devolve se conseguiu.

        **Por que WebSocket.** O nível de áudio sai daqui sete a oito vezes por
        segundo; por POST, cada um custa um aperto de mão TCP para mover alguns
        pixels. Um socket aberto troca isso por um quadro com dois bytes de
        cabeçalho.

        **Por que o HTTP continua.** Este método devolve `False` e quem chamou
        cai no POST — na partida (antes de o socket abrir), na queda (se ele
        morrer) e quando o `websocket-client` não estiver instalado. O relato ao
        painel é conveniência; nada aqui pode depender de uma conexão a mais
        para o pipeline de voz funcionar.
        """
        socket = self._socket
        if socket is None:
            socket = self._abrir_socket()
            if socket is None:
                return False

        try:
            socket.send(json.dumps(evento, ensure_ascii=False))  # type: ignore[attr-defined]
            return True
        except Exception:  # noqa: BLE001 — ver docstring
            self._fechar_socket()
            return False

    def _abrir_socket(self) -> object | None:
        """Abre a conexão, com espera entre tentativas.

        A espera importa: sem ela, com a API fora do ar, cada aviso tentaria um
        `connect` — e o pior caso vira sete tentativas de conexão por segundo
        numa thread que deveria estar quieta.
        """
        agora = time.monotonic()
        if agora < self._proxima_tentativa:
            return None
        self._proxima_tentativa = agora + 3.0

        try:
            from websocket import create_connection
        except ImportError:
            # Sem a biblioteca, o caminho é o HTTP e ponto. Não é erro: o
            # `requirements.txt` a traz, mas um ambiente antigo continua
            # funcionando.
            self._proxima_tentativa = agora + 3600.0
            return None

        try:
            socket = create_connection(
                self._endereco_do_socket("/pipeline/eventos"), timeout=2
            )
            socket.settimeout(2)
        except Exception:  # noqa: BLE001 — ver docstring de `reportar`
            return None

        self._socket = socket
        return socket

    def _endereco_do_socket(self, caminho: str) -> str:
        """O endereço do socket, com o token quando houver.

        O `websocket-client` até aceita cabeçalho, mas a URL é o canal que o
        navegador também usa — manter os dois iguais evita dois caminhos de
        autenticação para depurar quando um deles falhar.
        """
        base = self._url.replace("http://", "ws://").replace("https://", "wss://")
        if self._token == "":
            return f"{base}{caminho}"
        from urllib.parse import quote

        return f"{base}{caminho}?token={quote(self._token)}"

    def _fechar_socket(self) -> None:
        socket = self._socket
        self._socket = None
        if socket is None:
            return
        try:
            socket.close()  # type: ignore[attr-defined]
        except Exception:  # noqa: BLE001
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
            resposta = self._cliente.get(f"{self._url}/audio/escolha")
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
