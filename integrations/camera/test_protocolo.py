"""O que dá para provar sem câmera, sem DLL e sem GPU."""

from __future__ import annotations

import json
import struct

from integrations.camera.protocolo import (
    AUDIO,
    QUADRO_CHAVE,
    Chegada,
    Pessoa,
    Saida,
    VigiaDePessoa,
    evento,
    quadro_de_audio,
    quadro_de_video,
    separar_adts,
)
from integrations.camera.sessao_yoosee import (
    MAGICO,
    PTZ,
    enquadrar_user_data,
    separar_registros,
    tipo_nal_hevc,
)

VIDEO_HEVC = b"\x00\x00\x00\x01\x40\x01" + b"v" * 20


def _registro(byte6: int, tamanho_video: int, corpo: bytes, tamanho_audio: int | None = None) -> bytes:
    cabecalho = bytearray(28)
    cabecalho[0:4] = MAGICO
    cabecalho[6] = byte6
    cabecalho[8:12] = tamanho_video.to_bytes(4, "little")
    if tamanho_audio is not None:
        return bytes(cabecalho) + tamanho_audio.to_bytes(2, "little") + corpo
    return bytes(cabecalho) + corpo


def test_os_tres_formatos_de_registro() -> None:
    audio = b"\xff\xf1" + b"a" * 10
    buf = bytearray(
        _registro(0, len(VIDEO_HEVC), VIDEO_HEVC)
        + _registro(1, 0, audio, len(audio))
        + _registro(1, len(VIDEO_HEVC), audio + VIDEO_HEVC, len(audio))
    )

    registros = separar_registros(buf)

    # O vídeo do registro combinado é o que o SAFE_HOUSE jogava fora (32%).
    assert registros == [VIDEO_HEVC, audio, audio, VIDEO_HEVC]
    assert buf == bytearray()


def test_registro_pela_metade_espera_a_proxima_leitura() -> None:
    inteiro = _registro(0, len(VIDEO_HEVC), VIDEO_HEVC)
    buf = bytearray(inteiro[:-5])

    assert separar_registros(buf) == []
    buf.extend(inteiro[-5:])
    assert separar_registros(buf) == [VIDEO_HEVC]


def test_lixo_antes_do_magico_e_pulado() -> None:
    buf = bytearray(b"\x00lixo" + _registro(0, len(VIDEO_HEVC), VIDEO_HEVC))
    assert separar_registros(buf) == [VIDEO_HEVC]


def test_tipo_nal_do_vps() -> None:
    assert tipo_nal_hevc(VIDEO_HEVC) == 32


def test_quadro_de_video_leva_as_pessoas_junto() -> None:
    pessoa = Pessoa(x=0.1, y=0.2, w=0.3, h=0.4, confianca=0.8766, id=7)
    conteudo = quadro_de_video(b"\x00\x00\x00\x01\x65h264", 1234, True, [pessoa])

    flags, instante, tamanho_json = struct.unpack(">BIH", conteudo[:7])
    assert flags & QUADRO_CHAVE
    assert instante == 1234
    deteccoes = json.loads(conteudo[7 : 7 + tamanho_json])
    assert deteccoes == [{"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4, "c": 0.877, "id": 7}]
    assert conteudo[7 + tamanho_json :] == b"\x00\x00\x00\x01\x65h264"


def test_evento_em_json() -> None:
    assert json.loads(evento({"tipo": "pessoa", "confianca": 0.9})) == {
        "tipo": "pessoa",
        "confianca": 0.9,
    }


def test_vigia_avisa_uma_chegada_por_passagem() -> None:
    vigia = VigiaDePessoa(ausencia_s=10, confirmacao=1)

    assert vigia.observar(True, 0.0) == Chegada(0.0)
    # A mesma pessoa andando pelo quadro: nada de repetir a frase.
    assert [vigia.observar(True, t) for t in (0.1, 1.0, 5.0)] == [None] * 3
    # Sumiu atrás da árvore e voltou em 3s: ainda é a mesma passagem.
    assert vigia.observar(False, 6.0) is None
    assert vigia.observar(True, 8.0) is None


def test_vigia_declara_a_saida_com_o_tempo_ate_a_ultima_vista() -> None:
    vigia = VigiaDePessoa(ausencia_s=10, confirmacao=1)
    vigia.observar(True, 100.0)
    vigia.observar(True, 172.5)

    assert vigia.observar(False, 180.0) is None
    # A espera de 10s não entra na conta: ficou de 100 a 172,5.
    assert vigia.observar(False, 182.5) == Saida(72.5)
    assert vigia.ocupada is False
    assert vigia.observar(True, 190.0) == Chegada(190.0)


def test_caixa_de_um_quadro_so_nao_e_chegada() -> None:
    vigia = VigiaDePessoa(ausencia_s=10, confirmacao=3)

    # O fantasma do print de 2026-09-30: visto uma vez, e sumiu.
    assert vigia.observar(True, 0.0) is None
    assert vigia.observar(False, 0.1) is None
    assert vigia.observar(False, 2.0) is None
    assert vigia.ocupada is False

    # Gente de verdade: três vezes seguidas. Conta desde a primeira.
    assert vigia.observar(True, 5.0) is None
    assert vigia.observar(True, 5.1) is None
    assert vigia.observar(True, 5.2) == Chegada(5.0)


def test_quadro_de_audio_marca_o_bit_de_audio() -> None:
    quadro = quadro_de_audio(b"\xff\xf1adts", 7)
    flags, instante, tamanho_json = struct.unpack(">BIH", quadro[:7])
    assert flags & AUDIO and not flags & QUADRO_CHAVE
    assert (instante, tamanho_json) == (7, 0)
    assert quadro[7:] == b"\xff\xf1adts"


def _adts(corpo: bytes) -> bytes:
    tamanho = 7 + len(corpo)
    return (
        bytes([0xFF, 0xF1, 0x60, 0x40 | (tamanho >> 11), (tamanho >> 3) & 0xFF,
               ((tamanho & 0x07) << 5) | 0x1F, 0xFC])
        + corpo
    )


def test_registro_de_audio_com_dois_quadros_adts() -> None:
    um, dois = _adts(b"a" * 20), _adts(b"b" * 33)
    assert separar_adts(um + dois) == [um, dois]
    assert separar_adts(b"lixo" + um) == []


def test_ptz_enquadrado_como_o_yoosee_manda() -> None:
    quadro = enquadrar_user_data(PTZ["CIMA"])
    # 43 bytes, igual às quatro capturas do Yoosee.exe no SAFE_HOUSE.
    assert len(quadro) == 43
    assert quadro[:12] == MAGICO + b"\x00\x02\x23\x00\x01\xff\x00\x00"
    assert quadro[16:] == PTZ["CIMA"]
