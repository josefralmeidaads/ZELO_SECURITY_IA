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

import base64
import faulthandler
import json
import logging
import os
import queue
import sys
import threading
import time
from dataclasses import dataclass, field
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

# Entre fechar uma sessão da DLL e abrir outra para o mesmo aparelho. A DLL
# solta o link por threads dela, depois de o `stop_av_link` voltar.
ESPERA_PARA_REABRIR_S = 1.5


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


@dataclass(frozen=True, slots=True)
class Fonte:
    """De onde vem o vídeo: a DLL da Yoosee (`dispositivo`) ou um RTSP (`rtsp`).

    Escolhida no painel "Config. Câmera" e mandada pela API na primeira
    mensagem de cada conexão — uma conexão por câmera. Sem ela, vale o `.env`.
    """

    # A câmera, como a API a chama. Uma transmissão por `id`.
    id: str = "padrao"
    nome: str = NOME
    dispositivo: str = DEVICE_ID
    rtsp: str = ""
    # RTSP por "udp" ou "tcp", o que o dono escolheu para esta câmera; vazio =
    # o do `.env`. Entra na comparação: trocar o transporte reabre a câmera.
    transporte: str = ""
    # A zona da porta desta câmera ("x,y;x,y;…"). Vazia = **nenhuma** (apagada
    # no painel); `None` = a do `.env` — só a fonte do `.env`, sem painel.
    # Antes, vazia caía na do `.env`, e apagar a zona não apagava (2026-10-02).
    zona: str | None = None
    # Abaixar até o fim ao abrir (o Quintal): a zona é desenhada nessa posição.
    abaixar: bool = False
    # A zona de invasão ("x,y;x,y;…"); vazia = nenhuma.
    zona_de_invasao: str = ""
    # A zona de ignorar (spec E3.6), no mesmo formato; vazia = nenhuma.
    zona_de_ignorar: str = ""
    # O que esta câmera vigia (2026-10-02): pessoas, veículos, ou os dois.
    # Fora da comparação: mudar o que se vigia não reabre a câmera — a
    # transmissão aberta troca na hora (`definir_alvos`).
    pessoas: bool = field(default=True, compare=False)
    veiculos: bool = field(default=True, compare=False)

    @staticmethod
    def do_pedido(pedido: dict[str, Any]) -> Fonte:
        nome = str(pedido.get("nome") or NOME)[:40]
        zona = pedido.get("zonaDaPorta")
        invasao = pedido.get("zonaDeInvasao")
        ignorar = pedido.get("zonaDeIgnorar")
        extras = {
            "id": str(pedido.get("id") or "padrao")[:64],
            "zona": zona if isinstance(zona, str) else None,
            "abaixar": pedido.get("abaixar") is True,
            "zona_de_invasao": invasao if isinstance(invasao, str) else "",
            "zona_de_ignorar": ignorar if isinstance(ignorar, str) else "",
            "pessoas": pedido.get("vigiarPessoas") is not False,
            "veiculos": pedido.get("vigiarVeiculos") is not False,
        }
        if pedido.get("camera") == "rtsp" and isinstance(pedido.get("url"), str):
            transporte = pedido.get("transporte")
            return Fonte(
                nome=nome,
                rtsp=pedido["url"],
                transporte=transporte if transporte in ("udp", "tcp") else "",
                **extras,
            )
        return Fonte(
            nome=nome, dispositivo=str(pedido.get("dispositivo") or DEVICE_ID), **extras
        )

    def mesma_camera(self, outra: Fonte) -> bool:
        """O mesmo aparelho pelo mesmo caminho — o que não pode abrir duas vezes."""
        return (self.rtsp, self.dispositivo if not self.rtsp else "") == (
            outra.rtsp,
            outra.dispositivo if not outra.rtsp else "",
        )


# O `.env` de antes do painel: a Yoosee, ou o RTSP de `CAMERA_RTSP_URL`.
FONTE_DO_AMBIENTE = Fonte(rtsp=os.environ.get("CAMERA_RTSP_URL", ""))


class _Vaga:
    """Uma câmera na ponte: a transmissão dela, a fonte e o relógio de ociosa."""

    def __init__(self, fonte: Fonte) -> None:
        self.fonte = fonte
        self.transmissao = None
        self.desligar: threading.Timer | None = None
        # Quando a última sessão desta câmera terminou de fechar — a próxima
        # espera `ESPERA_PARA_REABRIR_S` a partir daqui.
        self.fechada_em = 0.0


class Gerente:
    """Uma transmissão **por câmera**, criada sob demanda e desligada ociosa.

    Várias ao mesmo tempo (Entrada e Quintal vigiando juntas, 2026-10-01):
    cada uma tem o próprio YOLO, a própria zona e o próprio rastreador — e a
    mesma sessão da DLL, que é do processo (`sessao_yoosee`).
    """

    def __init__(self) -> None:
        self._trava = threading.Lock()
        self._vagas: dict[str, _Vaga] = {}

    def assistir(self, fonte: Fonte | None = None, reiniciar: bool = False):  # noqa: ANN201 — (Transmissao, Espectador)
        # Importado aqui: puxa o PyAV, e o `/saude` precisa responder mesmo
        # numa máquina em que ele falte.
        from .transmissao import Transmissao

        fonte = fonte or FONTE_DO_AMBIENTE
        with self._trava:
            vaga = self._vagas.get(fonte.id)
            if vaga is None:
                vaga = self._vagas[fonte.id] = _Vaga(fonte)
            if vaga.desligar is not None:
                vaga.desligar.cancel()
                vaga.desligar = None
            trocou = fonte != vaga.fonte
            vaga.fonte = fonte
            atual = vaga.transmissao
            # "Reiniciar" (o botão do painel, ou "as câmeras estão com erro"):
            # fecha a sessão desta câmera e abre outra, mesmo que pareça viva.
            if atual is None or not atual.ativa or trocou or reiniciar:
                if atual is not None:
                    print(
                        f"[camera] {fonte.nome}: "
                        + ("reabrindo" if trocou or reiniciar else "sessão caiu, abrindo outra")
                    )
                    # A velha fecha **inteira** antes de a nova abrir. Fechar em
                    # paralelo (como era) cruzava o `stop_av_link` da velha com
                    # o `start_av_link` da nova para o mesmo aparelho, e a DLL
                    # derrubou o processo (0xC0000005, 2026-10-02).
                    atual.parar()
                    vaga.fechada_em = time.monotonic()
                if not fonte.rtsp:
                    falta = ESPERA_PARA_REABRIR_S - (time.monotonic() - vaga.fechada_em)
                    if falta > 0:
                        time.sleep(falta)
                vaga.transmissao = Transmissao(
                    credencial,
                    fonte.dispositivo,
                    fonte.nome,
                    fonte.rtsp,
                    zona=fonte.zona,
                    abaixar=fonte.abaixar,
                    chave=fonte.id,
                    zona_de_invasao=fonte.zona_de_invasao,
                    pessoas=fonte.pessoas,
                    veiculos=fonte.veiculos,
                    rtsp_transporte=fonte.transporte,
                    zona_de_ignorar=fonte.zona_de_ignorar,
                )
                vaga.transmissao.iniciar()
            else:
                atual.definir_alvos(fonte.pessoas, fonte.veiculos)
            transmissao = vaga.transmissao
            return transmissao, transmissao.assinar()

    def sair(self, transmissao, espectador) -> None:  # noqa: ANN001
        with self._trava:
            restantes = transmissao.desassinar(espectador)
            vaga = next(
                (v for v in self._vagas.values() if v.transmissao is transmissao), None
            )
            if restantes > 0 or vaga is None:
                return
            if vaga.desligar is not None:
                vaga.desligar.cancel()
            vaga.desligar = threading.Timer(
                OCIOSA_S, self._parar_se_ociosa, (vaga, transmissao)
            )
            vaga.desligar.daemon = True
            vaga.desligar.start()

    def _parar_se_ociosa(self, vaga: _Vaga, transmissao) -> None:  # noqa: ANN001
        # Fecha **dentro** da trava. Fora dela (como era), voltar à aba desta
        # câmera bem na hora em que ela fechava abria a sessão nova por cima
        # da velha ainda soltando o aparelho na DLL — o "trocar de câmera pelas
        # abas quebra" de 2026-10-02. Quem chega agora espera o fechamento.
        with self._trava:
            if vaga.transmissao is not transmissao:
                return
            vaga.transmissao = None
            vaga.desligar = None
            print(f"[camera] {vaga.fonte.nome}: ninguém assistindo — sessão fechada")
            transmissao.parar()
            vaga.fechada_em = time.monotonic()

    def estado(self) -> dict[str, Any]:
        """O `/estado` do HTTP: todas as câmeras abertas."""
        cameras = []
        for vaga in list(self._vagas.values()):
            transmissao = vaga.transmissao
            cameras.append(
                transmissao.estado()
                if transmissao is not None
                else {"tipo": "estado", "camera": vaga.fonte.nome, "fase": "parada"}
            )
        return {"tipo": "cameras", "cameras": cameras}

    def encerrar(self) -> None:
        with self._trava:
            transmissoes = [v.transmissao for v in self._vagas.values() if v.transmissao]
            self._vagas.clear()
        for transmissao in transmissoes:
            transmissao.parar()


def _miniatura_em_base64(transmissao: Any) -> str | None:  # noqa: ANN401
    """A foto do mosaico, pronta para o JSON — ou nada, sem derrubar ninguém."""
    try:
        jpeg = transmissao.miniatura()
    except Exception as erro:  # noqa: BLE001 — a foto do mosaico não vale a conexão
        print(f"[camera] a foto do mosaico falhou: {erro}")
        return None
    return base64.b64encode(jpeg).decode("ascii") if jpeg else None


def atender(gerente: Gerente, conexao: ServerConnection) -> None:
    """Uma conexão em `/fluxo`: quadros descendo, pedidos subindo.

    Enviar e receber rodam em threads diferentes na mesma conexão — o servidor
    síncrono do `websockets` garante que isso é seguro.
    """
    if conexao.request is None or conexao.request.path != "/fluxo":
        conexao.close(code=1008, reason="rota desconhecida")
        return

    # A API diz qual câmera na primeira mensagem. Sem ela (uma API antiga, um
    # teste com `websockets` na mão), vale a que já estava.
    fonte: Fonte | None = None
    reiniciar = False
    primeiro: dict[str, Any] | None = None
    try:
        bruto = conexao.recv(timeout=1.5)
        pedido = json.loads(bruto)
        if isinstance(pedido, dict):
            if pedido.get("tipo") == "fonte":
                fonte = Fonte.do_pedido(pedido)
                reiniciar = pedido.get("reiniciar") is True
            else:
                primeiro = pedido
    except (TimeoutError, TypeError, ValueError):
        pass
    except ConnectionClosed:
        return

    transmissao, espectador = gerente.assistir(fonte, reiniciar)

    def mensagens():  # noqa: ANN202
        if primeiro is not None:
            yield primeiro
        for bruto in conexao:
            try:
                pedido = json.loads(bruto)
            except (TypeError, ValueError):
                continue
            if isinstance(pedido, dict):
                yield pedido

    def ouvir() -> None:
        try:
            for pedido in mensagens():
                if pedido.get("tipo") == "quadro-chave":
                    transmissao.pedir_quadro_chave()
                elif pedido.get("tipo") == "video":
                    # A API diz se há alguém assistindo por esta conexão ou só
                    # a vigilância. Sem a mensagem, vale o de sempre: vídeo.
                    transmissao.querer_video(espectador, pedido.get("ligar") is not False)
                elif pedido.get("tipo") == "fps_do_video":
                    # Branch aux: o FPS do vídeo escolhido no painel (0 = todos).
                    from .desempenho import fps_valido

                    fps = fps_valido(pedido.get("fps"))
                    if fps is not None:
                        transmissao.definir_fps_do_video(fps)
                elif pedido.get("tipo") == "ptz" and pedido.get("direcao") in PTZ:
                    passos = pedido.get("passos")
                    if isinstance(passos, int) and passos > 1:
                        transmissao.girar(str(pedido["direcao"]), passos)
                    else:
                        transmissao.mover(str(pedido["direcao"]))
                elif pedido.get("tipo") == "zona" and isinstance(pedido.get("zona"), str):
                    qual = pedido.get("qual")
                    qual = qual if qual in ("invasao", "ignorar") else "porta"
                    transmissao.definir_zona(pedido["zona"], qual)
                elif pedido.get("tipo") == "alvos":
                    transmissao.definir_alvos(
                        pedido.get("pessoas") is not False, pedido.get("veiculos") is not False
                    )
                elif (
                    pedido.get("tipo") == "identidade_veiculo"
                    and isinstance(pedido.get("passagem"), int)
                ):
                    campos = {
                        "n": ("nome", 60),
                        "p": ("placa", 8),
                        "m": ("modelo", 40),
                        "a": ("ano", 12),
                        "o": ("cor", 20),
                        "r": ("situacao", 10),
                    }
                    transmissao.rotular_veiculo(
                        pedido["passagem"],
                        {
                            curta: pedido[longa][:limite]
                            for curta, (longa, limite) in campos.items()
                            if isinstance(pedido.get(longa), str)
                        },
                    )
                elif pedido.get("tipo") == "seguir":
                    transmissao.seguir(pedido.get("ligar") is True)
                elif pedido.get("tipo") == "coletar" and isinstance(
                    pedido.get("segundos"), int | float
                ):
                    transmissao.coletar(float(pedido["segundos"]))
                elif (
                    pedido.get("tipo") == "analisar"
                    and isinstance(pedido.get("id"), str)
                    and isinstance(pedido.get("jpeg"), str)
                ):
                    try:
                        jpeg = base64.b64decode(pedido["jpeg"], validate=True)
                    except ValueError:
                        continue
                    transmissao.analisar_foto(pedido["id"][:40], jpeg)
                elif pedido.get("tipo") == "miniatura" and isinstance(pedido.get("pedido"), int):
                    # A foto do mosaico do console (spec E5): só para quem
                    # pediu, e nunca derruba a conexão.
                    espectador.entregar(
                        protocolo.evento(
                            {
                                "tipo": "miniatura",
                                "pedido": pedido["pedido"],
                                "jpeg": _miniatura_em_base64(transmissao),
                            }
                        )
                    )
                elif (
                    pedido.get("tipo") == "identidade"
                    and isinstance(pedido.get("trilha"), int)
                    and isinstance(pedido.get("nome"), str)
                    and isinstance(pedido.get("semelhanca"), int | float)
                ):
                    por = pedido.get("por")
                    transmissao.rotular(
                        pedido["trilha"],
                        pedido["nome"][:60],
                        float(pedido["semelhanca"]),
                        por if isinstance(por, str) else "",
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
                mensagem = espectador.pegar(timeout=2.0)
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


def _registrar_crash_nativo() -> None:
    """Crash dentro da DLL, do PyAV ou do OpenCV não deixa traceback do Python.

    O `faulthandler` escreve a pilha de **todas** as threads no instante do
    crash — é o que diz qual chamada derrubou a ponte. Arquivo ao lado das
    fotos, fora do Git.
    """
    pasta = RAIZ / "apps" / "api" / "dados" / "camera"
    try:
        pasta.mkdir(parents=True, exist_ok=True)
        arquivo = open(pasta / "ponte-crash.log", "a", encoding="utf-8")  # noqa: SIM115 — aberto até o fim do processo
        arquivo.write(f"\n--- ponte iniciada em {time.strftime('%Y-%m-%d %H:%M:%S')}\n")
        arquivo.flush()
        faulthandler.enable(file=arquivo, all_threads=True)
    except OSError:
        faulthandler.enable(all_threads=True)


def _aplicar_emulacao() -> None:
    """A máquina de cliente que o painel mandou emular (`docs/teste-performance.md`).

    `CAMERA_SEM_PLACA=1` esconde a GPU **antes** de o torch carregar: o YOLO
    cai na CPU, e o NVDEC e o NVENC somem com ela — o vídeo vai para o
    software, como num cliente sem placa. `CAMERA_NUCLEOS=8` prende a ponte
    aos 8 primeiros processadores lógicos, o formato de um i3-10100.
    """
    if os.environ.get("CAMERA_SEM_PLACA") == "1":
        os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
        print("[camera] emulando máquina sem placa: YOLO e vídeo na CPU")
    nucleos = int(os.environ.get("CAMERA_NUCLEOS", "0") or 0)
    if nucleos > 0:
        try:
            import psutil

            psutil.Process().cpu_affinity(list(range(nucleos)))
            print(f"[camera] presa a {nucleos} processadores lógicos (emulação)")
        except Exception as erro:  # noqa: BLE001 — sem psutil, sem emulação de núcleos
            print(f"[camera] não consegui limitar os núcleos: {erro}")


def main() -> None:
    _registrar_crash_nativo()
    _aplicar_emulacao()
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
