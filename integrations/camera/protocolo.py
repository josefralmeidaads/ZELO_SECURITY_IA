"""O que sai da ponte da câmera, e quando o Jarvis avisa que viu alguém.

Sem dependência pesada de propósito: nada aqui importa PyAV, torch ou a DLL,
para poder ser testado em qualquer máquina.

**Formato do fluxo** (WebSocket em `/fluxo`), uma mensagem por quadro:

- **binária** — vídeo ou áudio, que a API repassa **como está** ao navegador:

      flags (1) | instante em ms (u32) | tamanho do JSON (u16) | JSON | dado

  `flags` bit 0 = quadro-chave; bit 1 = **áudio**. No vídeo, o JSON é a lista
  de pessoas vistas naquele quadro (coordenadas normalizadas) e o dado é
  H.264 Annex-B, uma unidade de acesso por mensagem, com SPS/PPS em todo IDR.
  No áudio o JSON vem vazio e o dado é **um** quadro AAC-LC com cabeçalho
  ADTS, 16 kHz mono — o que a câmera manda, sem transcodificar.

- **texto** — evento em JSON: `estado` (fase da conexão), `pessoa` (alguém
  chegou, com a foto) ou `pessoa_saiu` (com quanto tempo ficou).

No sentido contrário, a API manda `{"tipo": "quadro-chave"}` quando alguém
novo começa a assistir, e `{"tipo": "ptz", "direcao": "CIMA"}` para mover.

WebSocket e não HTTP em fluxo: no loopback a vazão é a mesma, mas o socket
separa as mensagens sozinho e leva os pedidos de volta pelo mesmo canal.

As caixas viajam **no mesmo quadro** do vídeo, e não num canal ao lado: o
navegador desenha a caixa em cima da imagem em que ela foi calculada, e não
na imagem de meio segundo depois.
"""

from __future__ import annotations

import json
import struct
from dataclasses import dataclass

QUADRO_CHAVE = 0x01
AUDIO = 0x02


@dataclass(frozen=True, slots=True)
class Pessoa:
    """Uma pessoa num quadro. Coordenadas de 0 a 1, canto superior esquerdo."""

    x: float
    y: float
    w: float
    h: float
    confianca: float
    id: int | None = None

    def para_json(self) -> dict[str, float | int | None]:
        return {
            "x": round(self.x, 4),
            "y": round(self.y, 4),
            "w": round(self.w, 4),
            "h": round(self.h, 4),
            "c": round(self.confianca, 3),
            "id": self.id,
        }


def quadro_de_video(
    h264: bytes, instante_ms: int, chave: bool, pessoas: list[Pessoa]
) -> bytes:
    deteccoes = json.dumps(
        [p.para_json() for p in pessoas], separators=(",", ":")
    ).encode("utf-8")
    cabecalho = struct.pack(
        ">BIH",
        QUADRO_CHAVE if chave else 0,
        instante_ms & 0xFFFFFFFF,
        len(deteccoes),
    )
    return cabecalho + deteccoes + h264


def quadro_de_audio(adts: bytes, instante_ms: int) -> bytes:
    return struct.pack(">BIH", AUDIO, instante_ms & 0xFFFFFFFF, 0) + adts


def separar_adts(payload: bytes) -> list[bytes]:
    """Quebra um registro de áudio em quadros ADTS inteiros.

    Um registro pode trazer mais de um quadro, e o decodificador do navegador
    quer um por pedaço. O tamanho vem do próprio cabeçalho (13 bits em 30–43).
    Lixo que não começa com a palavra de sincronismo é descartado.
    """
    quadros: list[bytes] = []
    cursor = 0
    while cursor + 7 <= len(payload):
        if payload[cursor] != 0xFF or payload[cursor + 1] & 0xF0 != 0xF0:
            break
        tamanho = (
            ((payload[cursor + 3] & 0x03) << 11)
            | (payload[cursor + 4] << 3)
            | (payload[cursor + 5] >> 5)
        )
        if tamanho < 7 or cursor + tamanho > len(payload):
            break
        quadros.append(payload[cursor : cursor + tamanho])
        cursor += tamanho
    return quadros


def evento(dado: dict[str, object]) -> str:
    return json.dumps(dado, ensure_ascii=False)


@dataclass(frozen=True, slots=True)
class Chegada:
    """Alguém apareceu. É o quadro em que o aviso sai e a foto é tirada."""

    instante: float


@dataclass(frozen=True, slots=True)
class Saida:
    """A passagem terminou. `duracao_s` vai da primeira à última vez visto."""

    duracao_s: float


class VigiaDePessoa:
    """Decide quando avisar — uma chegada e uma saída por passagem.

    Avisar a cada quadro com gente seria o Jarvis repetindo a frase sem parar
    enquanto alguém atravessa o quintal; avisar por track id seria repetir a
    cada vez que o rastreador perde e reencontra a mesma pessoa atrás de uma
    árvore. O que o dono quer saber é **que alguém apareceu**, e depois
    **quanto tempo ficou**.

    A saída só é declarada depois de `ausencia_s` sem ninguém: quem some atrás
    do muro e volta em dois segundos continua na mesma passagem. O tempo de
    permanência não conta essa espera — vai até a última vez que foi visto.
    """

    def __init__(self, ausencia_s: float = 10.0, confirmacao: int = 3) -> None:
        self._ausencia_s = ausencia_s
        self._confirmacao = confirmacao
        self._chegada: float | None = None
        self._ultima_vista: float | None = None
        # Antes da chegada: quantas vezes seguidas foi visto, e desde quando.
        self._vistas = 0
        self._primeira_vista: float | None = None

    @property
    def ocupada(self) -> bool:
        return self._chegada is not None

    def observar(self, ha_pessoa: bool, agora: float) -> Chegada | Saida | None:
        """**A chegada exige `confirmacao` detecções seguidas** (1s entre elas).

        Medido no uso de 2026-09-30: passagens de "1 segundo" chegaram ao
        WhatsApp — uma caixa num quadro só, que uma pessoa de verdade, vista a
        15 fps, nunca produz. Três seguidas matam o fantasma e atrasam o aviso
        real em ~200ms. A permanência conta desde a primeira das três.
        """
        if ha_pessoa:
            if self._chegada is not None:
                self._ultima_vista = agora
                return None
            if self._primeira_vista is None or (
                self._ultima_vista is not None and agora - self._ultima_vista > 1.0
            ):
                self._primeira_vista = agora
                self._vistas = 0
            self._vistas += 1
            self._ultima_vista = agora
            if self._vistas >= self._confirmacao:
                self._chegada = self._primeira_vista
                return Chegada(self._primeira_vista)
            return None

        if self._chegada is None:
            # Candidato que sumiu antes de confirmar: era fantasma.
            if self._ultima_vista is not None and agora - self._ultima_vista > 1.0:
                self._primeira_vista = None
                self._vistas = 0
            return None

        if (
            self._ultima_vista is not None
            and agora - self._ultima_vista >= self._ausencia_s
        ):
            duracao = self._ultima_vista - self._chegada
            self._chegada = None
            self._ultima_vista = None
            self._primeira_vista = None
            self._vistas = 0
            return Saida(duracao)
        return None
