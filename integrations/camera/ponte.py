"""Ponte da câmera: a Entrada do SAFE_HOUSE, ao vivo, com pessoa marcada.

Parada enquanto ninguém assiste. A sessão com a câmera, o NVDEC, o NVENC e o
YOLO só existem entre o painel abrir a câmera e fechá-la — e a VRAM volta
para o Ollama e o Whisper logo depois. A GPU desta máquina é o recurso
disputado, não a acurácia.

**Não rode junto com o SAFE_HOUSE.** Duas sessões para o mesmo `device_id`
colidem (medido lá): a segunda derruba a primeira ou não sobe.

Roda no Python do sistema, e não no `voice/.venv`: é ele que tem o torch
cu128 que a RTX 5070 (sm_120) exige. Levar torch para o venv da voz seria o
mesmo erro que D23 evitou com o XTTS.

    py -V:3.12 -m integrations.camera.ponte
"""

from __future__ import annotations

import json
import logging
import os
import queue
import sys
import threading
from http import HTTPStatus
from pathlib import Path
from typing import Any

from websockets.exceptions import ConnectionClosed
from websockets.http11 import Request, Response
from websockets.sync.server import ServerConnection, serve

# UTF-8 na saída: escrevendo num pipe, o Python cai para a codepage do
# sistema e morre no primeiro acento. Mesmo motivo de voice/principal.py.
for _fluxo in (sys.stdout, sys.stderr):
    if hasattr(_fluxo, "reconfigure"):
        _fluxo.reconfigure(encoding="utf-8", errors="replace")

from . import protocolo  # noqa: E402
from .sessao_yoosee import PTZ, Credencial, entrar  # noqa: E402

RAIZ = Path(__file__).resolve().parents[2]

PORTA = int(os.environ.get("CAMERA_PORTA", "8790"))

# A "Entrada", pelo id que o SAFE_HOUSE achou no log do Yoosee
# (MASTER_PLAN §4n — "5500253166" é o Quintal).
DEVICE_ID = os.environ.get("CAMERA_DEVICE_ID", "4608516604")
NOME = os.environ.get("CAMERA_NOME", "Entrada")

# Quanto tempo a sessão sobrevive sem ninguém assistindo. Fechar e reabrir a
# camada em seguida não deveria custar os ~6s de login e descoberta na LAN.
OCIOSA_S = float(os.environ.get("CAMERA_OCIOSA_S", "20"))


def _ler_env(caminho: Path) -> dict[str, str]:
    valores: dict[str, str] = {}
    for linha in caminho.read_text(encoding="utf-8").splitlines():
        linha = linha.strip()
        if not linha or linha.startswith("#") or "=" not in linha:
            continue
        chave, valor = linha.split("=", 1)
        valores[chave.strip()] = valor.strip().strip('"').strip("'")
    return valores


def credencial() -> Credencial:
    """Login com a conta Yoosee — a mesma que o SAFE_HOUSE usa.

    Procura `YOOSEE_PC_EMAIL`/`YOOSEE_PC_PASSWORD` no ambiente (o `.env` deste
    repositório) e, sem elas, no `.env` do SAFE_HOUSE. Ler de lá em vez de
    copiar mantém a senha num arquivo só.
    """
    email = os.environ.get("YOOSEE_PC_EMAIL", "")
    senha = os.environ.get("YOOSEE_PC_PASSWORD", "")
    if not email or not senha:
        caminho = Path(
            os.environ.get("CAMERA_CREDENCIAIS", str(RAIZ.parent / "SAFE_HOUSE" / ".env"))
        )
        if not caminho.is_file():
            raise RuntimeError(
                "sem credencial da Yoosee: defina YOOSEE_PC_EMAIL e "
                f"YOOSEE_PC_PASSWORD no .env, ou aponte CAMERA_CREDENCIAIS ({caminho} não existe)"
            )
        env = _ler_env(caminho)
        email = env.get("YOOSEE_PC_EMAIL", "")
        senha = env.get("YOOSEE_PC_PASSWORD", "")
        if not email or not senha:
            raise RuntimeError(f"{caminho} não tem YOOSEE_PC_EMAIL e YOOSEE_PC_PASSWORD")
    return entrar(email, senha)


class Gerente:
    """Uma transmissão por vez, criada sob demanda e desligada por ociosidade."""

    def __init__(self) -> None:
        self._trava = threading.Lock()
        self._transmissao = None
        self._desligar: threading.Timer | None = None

    def assistir(self):  # noqa: ANN201 — (Transmissao, Espectador)
        # Importado aqui: puxa o PyAV, e o `/saude` precisa responder mesmo
        # numa máquina em que ele falte.
        from .transmissao import Transmissao

        with self._trava:
            if self._desligar is not None:
                self._desligar.cancel()
                self._desligar = None
            if self._transmissao is None or not self._transmissao.ativa:
                if self._transmissao is not None:
                    velha = self._transmissao
                    threading.Thread(target=velha.parar, daemon=True).start()
                self._transmissao = Transmissao(credencial, DEVICE_ID, NOME)
                self._transmissao.iniciar()
            transmissao = self._transmissao
            return transmissao, transmissao.assinar()

    def sair(self, transmissao, espectador) -> None:  # noqa: ANN001
        with self._trava:
            restantes = transmissao.desassinar(espectador)
            if restantes > 0 or transmissao is not self._transmissao:
                return
            if self._desligar is not None:
                self._desligar.cancel()
            self._desligar = threading.Timer(OCIOSA_S, self._parar_se_ociosa, (transmissao,))
            self._desligar.daemon = True
            self._desligar.start()

    def _parar_se_ociosa(self, transmissao) -> None:  # noqa: ANN001
        with self._trava:
            if transmissao is not self._transmissao:
                return
            self._transmissao = None
            self._desligar = None
        print("[camera] ninguém assistindo — sessão fechada e GPU devolvida")
        transmissao.parar()

    def estado(self) -> dict[str, Any]:
        transmissao = self._transmissao
        if transmissao is None:
            return {"tipo": "estado", "camera": NOME, "fase": "parada"}
        return transmissao.estado()

    def encerrar(self) -> None:
        with self._trava:
            transmissao = self._transmissao
            self._transmissao = None
        if transmissao is not None:
            transmissao.parar()


def atender(gerente: Gerente, conexao: ServerConnection) -> None:
    """Uma conexão em `/fluxo`: quadros descendo, pedidos subindo.

    Enviar e receber rodam em threads diferentes na mesma conexão — o servidor
    síncrono do `websockets` garante que isso é seguro.
    """
    if conexao.request is None or conexao.request.path != "/fluxo":
        conexao.close(code=1008, reason="rota desconhecida")
        return

    transmissao, espectador = gerente.assistir()

    def ouvir() -> None:
        try:
            for bruto in conexao:
                try:
                    pedido = json.loads(bruto)
                except (TypeError, ValueError):
                    continue
                if not isinstance(pedido, dict):
                    continue
                if pedido.get("tipo") == "quadro-chave":
                    transmissao.pedir_quadro_chave()
                elif pedido.get("tipo") == "ptz" and pedido.get("direcao") in PTZ:
                    passos = pedido.get("passos")
                    if isinstance(passos, int) and passos > 1:
                        transmissao.girar(str(pedido["direcao"]), passos)
                    else:
                        transmissao.mover(str(pedido["direcao"]))
                elif pedido.get("tipo") == "seguir":
                    transmissao.seguir(pedido.get("ligar") is True)
                elif (
                    pedido.get("tipo") == "identidade"
                    and isinstance(pedido.get("trilha"), int)
                    and isinstance(pedido.get("nome"), str)
                    and isinstance(pedido.get("semelhanca"), int | float)
                ):
                    transmissao.rotular(
                        pedido["trilha"], pedido["nome"][:60], float(pedido["semelhanca"])
                    )
        except ConnectionClosed:
            pass
        finally:
            # Quem estava enviando acorda e vê que acabou.
            espectador.encerrar()

    threading.Thread(target=ouvir, name="camera-pedidos", daemon=True).start()

    try:
        while True:
            try:
                mensagem = espectador.fila.get(timeout=2.0)
            except queue.Empty:
                # Batimento: mantém o painel informado enquanto a câmera ainda
                # conecta, e revela um cliente que sumiu antes do 1º quadro.
                mensagem = protocolo.evento(transmissao.estado())
            if mensagem is None:
                return
            conexao.send(mensagem)
    except ConnectionClosed:
        pass
    finally:
        gerente.sair(transmissao, espectador)
        conexao.close()


def responder_http(gerente: Gerente):  # noqa: ANN201
    """`/saude` e `/estado` em HTTP comum, na mesma porta do socket.

    O `dev.mjs` confere a saúde com `fetch`, e um `curl` para depurar não
    deveria exigir cliente de WebSocket.
    """

    def processar(conexao: ServerConnection, pedido: Request) -> Response | None:
        if pedido.path == "/saude":
            return conexao.respond(HTTPStatus.OK, "ok")
        if pedido.path == "/estado":
            resposta = conexao.respond(
                HTTPStatus.OK, json.dumps(gerente.estado(), ensure_ascii=False)
            )
            resposta.headers["Content-Type"] = "application/json; charset=utf-8"
            return resposta
        return None  # segue o aperto de mão do WebSocket

    return processar


# O `websockets` registra cada resposta HTTP comum (o `/saude` que o `dev.mjs`
# consulta) como "opening handshake failed", com traceback. Não é falha, e o
# que é falha de verdade esta ponte já imprime com o prefixo dela.
_LOG_DO_SOCKET = logging.getLogger("camera.socket")
_LOG_DO_SOCKET.addHandler(logging.NullHandler())
_LOG_DO_SOCKET.propagate = False


def main() -> None:
    gerente = Gerente()
    # Sem compressão: H.264 já é comprimido, e o deflate por mensagem só
    # gastaria CPU a cada quadro para não ganhar nada.
    with serve(
        lambda conexao: atender(gerente, conexao),
        "127.0.0.1",
        PORTA,
        process_request=responder_http(gerente),
        compression=None,
        logger=_LOG_DO_SOCKET,
    ) as servidor:
        print(
            f"[camera] ponte no ar em ws://127.0.0.1:{PORTA}/fluxo · "
            f"câmera {NOME} ({DEVICE_ID})"
        )
        try:
            servidor.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            gerente.encerrar()


if __name__ == "__main__":
    main()
