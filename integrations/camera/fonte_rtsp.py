"""A câmera por RTSP — o caminho universal, sem a DLL da Yoosee.

Quase toda câmera IP fala RTSP (Intelbras, Hikvision, Tapo, Reolink, e a
própria Yoosee na porta 554, provado em 2026-10-01 com a Entrada). Este canal
tem a mesma cara do `CanalDeVideo` da DLL — `abrir`, `ler`, `mover`, `fechar` —
para a `Transmissao` não saber de qual dos dois o vídeo vem.

Duas regras medidas na Yoosee:

- **Só UDP.** Pedido por TCP (o padrão de quase todo cliente), ela responde
  "Nonmatching transport". Por isso o UDP é o padrão (`CAMERA_RTSP_TRANSPORTE`)
  de quem não escolheu.
- **O transporte é de cada câmera**, o do "Config. Câmera". O DVR Intelbras
  por UDP, atrás de outro roteador, perdia pacote e o vídeo pixelava: em 15 s,
  54 erros de decode e 394 quadros; por TCP, 0 erros e 451 (2026-10-05). Antes
  a escolha do painel só valia no teste, e a ponte abria tudo em UDP.
- **Os parâmetros do HEVC podem vir só no SDP.** O decode da ponte não começa
  antes de um VPS (regra do SAFE_HOUSE); se a câmera não o manda no fluxo, o
  `extradata` vai na frente do primeiro pacote.

Ainda sem PTZ (vem pelo ONVIF) e sem som (a Yoosee manda G.711, e o painel
toca AAC).
"""

from __future__ import annotations

import os

import av

TRANSPORTE = os.environ.get("CAMERA_RTSP_TRANSPORTE", "udp")

# Abrir espera até 10s; uma leitura parada desiste em 3s. Os 3s cabem no
# `join(timeout=5)` do `parar`: a thread de leitura sai sozinha antes de o
# contêiner ser fechado por baixo dela.
PRAZO_PARA_ABRIR_S = 10.0
PRAZO_DE_LEITURA_S = 3.0


class CanalRtsp:
    """Um fluxo RTSP aberto pelo FFmpeg do PyAV, lido pacote a pacote."""

    def __init__(
        self, url: str, transporte: str = "", codecs: tuple[str, ...] = ("hevc",)
    ) -> None:
        self._url = url
        self._transporte = transporte if transporte in ("udp", "tcp") else TRANSPORTE
        # O principal da ponte é só HEVC. O secundário do DVR (branch aux,
        # `CAMERA_DETECCAO_SUBSTREAM`) é H.264 e só alimenta a detecção.
        self._codecs = codecs
        self.codec = ""
        self._conteiner: av.container.InputContainer | None = None
        self._pacotes = None
        self._cabecalho = b""
        self._avisou_ptz = False

    def abrir(self) -> None:
        conteiner = av.open(
            self._url,
            options={
                "rtsp_transport": self._transporte,
                # UDP pelo Wi-Fi perde pacote em rajada; buffer maior segura o
                # IDR inteiro, que passa de 100KB a 1080p.
                "buffer_size": str(4 * 1024 * 1024),
                "max_delay": "500000",
            },
            timeout=(PRAZO_PARA_ABRIR_S, PRAZO_DE_LEITURA_S),
        )
        if not conteiner.streams.video:
            conteiner.close()
            raise RuntimeError("o fluxo RTSP não tem vídeo")
        video = conteiner.streams.video[0]
        codec = video.codec_context.name
        if codec not in self._codecs:
            conteiner.close()
            raise RuntimeError(
                f"a câmera manda {codec}; a ponte ainda só decodifica HEVC"
                if self._codecs == ("hevc",)
                else f"a câmera manda {codec}; aqui só {', '.join(self._codecs)}"
            )
        self.codec = codec
        extradata = video.codec_context.extradata or b""
        # Só serve se já vier em Annex-B (com start code), que é o formato que
        # o decode da ponte recebe.
        if extradata.startswith((b"\x00\x00\x00\x01", b"\x00\x00\x01")):
            self._cabecalho = bytes(extradata)
        self._conteiner = conteiner
        self._pacotes = conteiner.demux(video)

    def ler(self) -> tuple[int, list[bytes]]:
        """Um pacote de vídeo em Annex-B — o mesmo formato da DLL.

        H.264 e HEVC por RTSP já chegam em Annex-B pelo FFmpeg (o `rtsp` não
        usa o formato do MP4), e o SPS/VPS que só vem no SDP vai na frente.
        """
        pacotes = self._pacotes
        if pacotes is None:
            return 0, []
        try:
            pacote = next(pacotes)
        except StopIteration:
            raise RuntimeError("a câmera encerrou o fluxo RTSP") from None
        if pacote.size == 0:
            return 0, []
        dado = bytes(pacote)
        if self._cabecalho:
            dado = self._cabecalho + dado
            self._cabecalho = b""
        return len(dado), [dado]

    def mover(self, direcao: str) -> int:
        """PTZ ainda não: por RTSP não há canal de controle. Vem pelo ONVIF."""
        if not self._avisou_ptz:
            self._avisou_ptz = True
            print(f"[camera] PTZ ({direcao}) indisponível pelo RTSP — falta o ONVIF")
        return -1

    def fechar(self) -> None:
        conteiner = self._conteiner
        self._conteiner = None
        self._pacotes = None
        if conteiner is not None:
            conteiner.close()
