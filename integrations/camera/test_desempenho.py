"""As otimizações da branch aux: teto adaptativo, ritmo do vídeo e substream."""

from __future__ import annotations

from .desempenho import (
    AgendaDeDeteccao,
    RitmoDoVideo,
    decodificadores_para,
    eh_partida,
    fps_valido,
    ligado,
    tamanho_da_deteccao,
    tipo_nal,
    url_do_substream,
)

# --- ligado ---------------------------------------------------------------


def test_desligado_por_padrao() -> None:
    assert ligado("X", {}) is False
    assert ligado("X", {"X": ""}) is False
    assert ligado("X", {"X": "desligado"}) is False
    assert ligado("X", {"X": "ligado"}) is True
    assert ligado("X", {"X": " 1 "}) is True


# --- AgendaDeDeteccao -----------------------------------------------------


def test_sem_ninguem_em_cena_todas_ficam_no_repouso() -> None:
    agenda = AgendaDeDeteccao(total=12)
    taxas = agenda.taxas(["c1", "c3"], agora=100.0)
    assert taxas == {"c1": 3.0, "c3": 3.0}


def test_a_camera_com_alguem_ganha_o_que_sobra_ate_o_teto() -> None:
    agenda = AgendaDeDeteccao(total=12)
    agenda.observar("c1", True, agora=100.0)
    taxas = agenda.taxas(["c1", "c3"], agora=100.5)
    # 12 - 2x3 = 6 de sobra; 3 + 6 = 9, limitado a 8.
    assert taxas == {"c1": 8.0, "c3": 3.0}


def test_duas_ativas_dividem_a_sobra() -> None:
    agenda = AgendaDeDeteccao(total=12)
    agenda.observar("c1", True, agora=100.0)
    agenda.observar("c3", True, agora=100.0)
    assert agenda.taxas(["c1", "c3"], agora=100.0) == {"c1": 6.0, "c3": 6.0}


def test_a_folga_segura_a_camera_ativa_e_depois_solta() -> None:
    agenda = AgendaDeDeteccao(total=12, folga_s=5.0)
    agenda.observar("c1", True, agora=100.0)
    agenda.observar("c1", False, agora=103.0)  # sem alvo não apaga a última vista
    assert agenda.taxas(["c1"], agora=104.9)["c1"] == 8.0
    assert agenda.taxas(["c1"], agora=105.1)["c1"] == 3.0


def test_teto_pequeno_divide_por_igual_como_antes() -> None:
    agenda = AgendaDeDeteccao(total=12)
    agenda.observar("c1", True, agora=0.0)
    cameras = [f"c{i}" for i in range(6)]
    taxas = agenda.taxas(cameras, agora=0.0)
    # 12/6 = 2 < repouso: ninguém recebe menos que a divisão antiga.
    assert all(taxa == 2.0 for taxa in taxas.values())


def test_nunca_passa_do_total() -> None:
    for ativas in range(0, 5):
        agenda = AgendaDeDeteccao(total=12)
        cameras = [f"c{i}" for i in range(4)]
        for camera in cameras[:ativas]:
            agenda.observar(camera, True, agora=0.0)
        assert sum(agenda.taxas(cameras, agora=0.0).values()) <= 12 + 1e-9


def test_sem_teto_nao_limita() -> None:
    agenda = AgendaDeDeteccao(total=0)
    assert agenda.intervalo("c1", ["c1"], agora=0.0) == 0.0


def test_intervalo_inclui_a_propria_camera() -> None:
    agenda = AgendaDeDeteccao(total=12)
    assert abs(agenda.intervalo("c1", [], agora=0.0) - 1 / 3) < 1e-9


def test_esquecer_tira_a_atividade() -> None:
    agenda = AgendaDeDeteccao(total=12)
    agenda.observar("c1", True, agora=0.0)
    agenda.esquecer("c1")
    assert agenda.taxas(["c1"], agora=0.0)["c1"] == 3.0


def test_do_ambiente() -> None:
    agenda = AgendaDeDeteccao.do_ambiente(
        10,
        {
            "CAMERA_DETECCAO_REPOUSO": "2",
            "CAMERA_DETECCAO_ATIVA": "6",
            "CAMERA_DETECCAO_FOLGA_S": "abc",
        },
    )
    assert (agenda.total, agenda.repouso, agenda.ativa, agenda.folga_s) == (10, 2, 6, 5.0)


# --- RitmoDoVideo ---------------------------------------------------------


def _passam(ritmo: RitmoDoVideo, fps_da_camera: float, segundos: float) -> int:
    passos = int(fps_da_camera * segundos)
    return sum(ritmo.deixa_passar(i / fps_da_camera) for i in range(passos))


def test_todos_os_quadros_por_padrao() -> None:
    assert _passam(RitmoDoVideo(), 20, 10) == 200


def test_dez_por_segundo_numa_camera_de_vinte() -> None:
    assert _passam(RitmoDoVideo(10), 20, 10) == 100


def test_quinze_por_segundo_numa_camera_de_vinte() -> None:
    assert abs(_passam(RitmoDoVideo(15), 20, 10) - 150) <= 2


def test_camera_mais_lenta_que_o_pedido_passa_tudo() -> None:
    assert _passam(RitmoDoVideo(15), 12, 10) == 120


def test_quadro_chave_pedido_sempre_passa() -> None:
    ritmo = RitmoDoVideo(10)
    assert ritmo.deixa_passar(0.0)
    assert not ritmo.deixa_passar(0.01)
    assert ritmo.deixa_passar(0.02, forcar=True)


def test_fps_valido() -> None:
    assert fps_valido(10) == 10
    assert fps_valido(0) == 0
    assert fps_valido(15.0) == 15
    assert fps_valido(7) is None
    assert fps_valido("10") is None
    assert fps_valido(True) is None


# --- Substream ------------------------------------------------------------


def test_intelbras_troca_o_subtipo() -> None:
    url = "rtsp://admin:x@10.0.0.30:554/cam/realmonitor?channel=3&subtype=0"
    assert url_do_substream(url) == (
        "rtsp://admin:x@10.0.0.30:554/cam/realmonitor?channel=3&subtype=1"
    )


def test_intelbras_com_subtipo_primeiro() -> None:
    url = "rtsp://a@ip/cam/realmonitor?subtype=0&channel=1"
    assert url_do_substream(url) == "rtsp://a@ip/cam/realmonitor?subtype=1&channel=1"


def test_hikvision() -> None:
    assert url_do_substream("rtsp://a@ip/Streaming/Channels/101") == (
        "rtsp://a@ip/Streaming/Channels/102"
    )


def test_outras_marcas_ficam_no_principal() -> None:
    assert url_do_substream("rtsp://a@ip:554/onvif1") is None
    assert url_do_substream("rtsp://a@ip/stream1") is None
    # O secundário já: não há o que trocar.
    assert url_do_substream("rtsp://a@ip/cam/realmonitor?channel=1&subtype=1") is None
    # `subtype=01`, `subtype=10`: não é o principal.
    assert url_do_substream("rtsp://a@ip/cam/realmonitor?channel=1&subtype=10") is None


def test_tipo_nal() -> None:
    vps = b"\x00\x00\x00\x01\x40\x01\x0c"
    sps_h264 = b"\x00\x00\x00\x01\x67\x42"
    assert tipo_nal(vps, "hevc") == 32
    assert tipo_nal(sps_h264, "h264") == 7
    assert tipo_nal(b"\x00\x00\x01\x65", "h264") == 5
    assert tipo_nal(b"sem start code", "h264") is None
    assert eh_partida(sps_h264, "h264")
    assert not eh_partida(sps_h264, "hevc")
    assert eh_partida(vps, "hevc")


def test_decodificadores_do_h264_seguem_a_placa() -> None:
    ordem = ("hevc_d3d11va", "hevc_qsv", "hevc")
    assert decodificadores_para("hevc", ordem) == ordem
    assert decodificadores_para("h264", ordem) == ("h264_d3d11va", "h264_qsv", "h264")
    assert decodificadores_para("h264", ("hevc",)) == ("h264",)


# --- tamanho_da_deteccao ----------------------------------------------------


def test_tamanho_da_deteccao() -> None:
    assert tamanho_da_deteccao(1280, 720, 640) == (640, 360)
    assert tamanho_da_deteccao(1280, 720, 960) == (960, 540)
    assert tamanho_da_deteccao(704, 480, 640) == (640, 436)
    assert tamanho_da_deteccao(2304, 2592, 640) == (568, 640)
    # Já do tamanho do modelo, ou menor: o próprio quadro.
    assert tamanho_da_deteccao(640, 360, 640) is None
    assert tamanho_da_deteccao(352, 240, 640) is None
    assert tamanho_da_deteccao(1280, 720, 0) is None
