"""A branch aux dentro da `Transmissao`: YOLO compartilhado, FPS, teto e parados."""

from __future__ import annotations

import threading
import types

from . import transmissao as modulo
from .objetos_parados import FiltroDeVeiculoParado
from .protocolo import Pessoa


def _transmissao(nome: str = "Teste"):  # noqa: ANN202
    def sem_credencial():  # noqa: ANN202
        raise AssertionError("o teste não abre câmera")

    return modulo.Transmissao(sem_credencial, nome, nome, rtsp_url="rtsp://127.0.0.1/nada")


class _Rastreador:
    def __init__(self) -> None:
        self.quadros = 0


class _Modelo:
    """Imita o ultralytics no que importa: o preditor nasce na primeira
    chamada, e o `on_predict_start` só cria rastreador quando não há um."""

    def __init__(self) -> None:
        self.predictor = None

    def track(self, bgr, **argumentos):  # noqa: ANN001, ANN003, ANN201
        assert argumentos["persist"] is True
        if self.predictor is None:
            self.predictor = types.SimpleNamespace()
        if not hasattr(self.predictor, "trackers"):
            self.predictor.trackers = [_Rastreador()]
        self.predictor.trackers[0].quadros += 1
        return [types.SimpleNamespace(boxes=None)]


def test_yolo_compartilhado_guarda_o_rastreador_de_cada_camera() -> None:
    modelo = _Modelo()
    emprestado = types.SimpleNamespace(dividido=True, trava=threading.Lock(), dono=None)
    garagem, canal1 = _transmissao("Garagem"), _transmissao("Canal1")
    for camera in (garagem, canal1):
        camera._emprestado = emprestado  # noqa: SLF001

    for camera in (garagem, garagem, canal1, garagem, canal1):
        assert camera._inferir(modelo, object()) == ([], [])  # noqa: SLF001
        assert emprestado.dono is camera

    trilhas_da_garagem = garagem._trilhas  # noqa: SLF001
    trilhas_do_canal1 = canal1._trilhas  # noqa: SLF001
    assert trilhas_da_garagem is not trilhas_do_canal1
    assert trilhas_da_garagem[0].quadros == 3
    assert trilhas_do_canal1[0].quadros == 2


def test_sem_compartilhar_o_modelo_e_o_de_sempre() -> None:
    modelo = _Modelo()
    camera = _transmissao()
    camera._emprestado = types.SimpleNamespace(dividido=False)  # noqa: SLF001
    camera._inferir(modelo, object())  # noqa: SLF001
    camera._inferir(modelo, object())  # noqa: SLF001
    assert modelo.predictor.trackers[0].quadros == 2
    assert camera._trilhas is None  # noqa: SLF001


def test_fps_do_video_vai_para_o_estado() -> None:
    camera = _transmissao()
    assert camera.estado()["fpsDoVideo"] == modulo.FPS_DO_VIDEO
    camera.definir_fps_do_video(10)
    assert camera.estado()["fpsDoVideo"] == 10
    assert camera._forcar_chave.is_set()  # noqa: SLF001


def test_caixa_parada_sai_dos_veiculos() -> None:
    camera = _transmissao()
    camera._parados = FiltroDeVeiculoParado()  # noqa: SLF001
    caixa = Pessoa(x=0.6, y=0.55, w=0.38, h=0.4, confianca=0.5, id=4, classe="veiculo")
    for _ in range(10):
        assert camera._filtrar_parados([caixa]) == []  # noqa: SLF001


def test_teto_adaptativo_prioriza_a_camera_com_gente() -> None:
    antes = (modulo.DETECCAO_ADAPTATIVA, modulo.DETECCOES_TOTAIS, modulo._AGENDA)  # noqa: SLF001
    garagem, canal1 = _transmissao("Garagem"), _transmissao("Canal1")
    try:
        modulo.DETECCAO_ADAPTATIVA = True
        modulo.DETECCOES_TOTAIS = 12
        modulo._AGENDA = modulo.AgendaDeDeteccao(total=12)  # noqa: SLF001
        modulo._DETECTANDO.update({garagem, canal1})  # noqa: SLF001
        assert abs(modulo._intervalo_de_deteccao(garagem) - 1 / 3) < 1e-6  # noqa: SLF001
        modulo._AGENDA.observar(garagem, True, modulo.time.monotonic())  # noqa: SLF001
        assert abs(modulo._intervalo_de_deteccao(garagem) - 1 / 8) < 1e-6  # noqa: SLF001
        assert abs(modulo._intervalo_de_deteccao(canal1) - 1 / 3) < 1e-6  # noqa: SLF001
        # Desligada: a divisão por igual de sempre.
        modulo.DETECCAO_ADAPTATIVA = False
        assert abs(modulo._intervalo_de_deteccao(garagem) - 2 / 12) < 1e-6  # noqa: SLF001
    finally:
        modulo._DETECTANDO.difference_update({garagem, canal1})  # noqa: SLF001
        modulo.DETECCAO_ADAPTATIVA, modulo.DETECCOES_TOTAIS, modulo._AGENDA = antes  # noqa: SLF001


def test_secundario_so_no_essencial_e_so_com_endereco_conhecido() -> None:
    antes = modulo.DETECCAO_PELO_SUBSTREAM
    try:
        modulo.DETECCAO_PELO_SUBSTREAM = True

        def sem_credencial():  # noqa: ANN202
            raise AssertionError

        dvr = modulo.Transmissao(
            sem_credencial,
            "c1",
            "Canal1",
            rtsp_url="rtsp://admin:x@10.0.0.30:554/cam/realmonitor?channel=1&subtype=0",
        )
        assert dvr._url_do_secundario is not None  # noqa: SLF001
        assert dvr._url_do_secundario.endswith("subtype=1")  # noqa: SLF001
        assert dvr._ancora._arquivo.name.endswith("-secundario.png")  # noqa: SLF001
        xm = modulo.Transmissao(sem_credencial, "x", "XM", rtsp_url="rtsp://ip:554/onvif1")
        assert xm._url_do_secundario is None  # noqa: SLF001
    finally:
        modulo.DETECCAO_PELO_SUBSTREAM = antes


# --- O laço do decode do principal ------------------------------------------

_VPS = b"\x00\x00\x00\x01\x40\x01\x0c"


class _Quadro:
    width, height, is_corrupt = 1280, 720, False


class _Decodificador:
    def __init__(self) -> None:
        self.pacotes = 0

    def parse(self, payload):  # noqa: ANN001, ANN201
        return [payload]

    def decode(self, pacote):  # noqa: ANN001, ANN201
        self.pacotes += 1
        return [_Quadro()]


def _rodar_decode(camera, pacotes: int, monkey: dict) -> list:  # noqa: ANN001
    """Roda o `_decodificar` sobre `pacotes` pacotes e devolve o que codificou."""
    import time

    criados: list[_Decodificador] = []

    def criar(candidatos=None):  # noqa: ANN001, ANN202
        decodificador = _Decodificador()
        criados.append(decodificador)
        return decodificador, "hevc"

    codificados: list[float] = []
    antes = modulo._criar_decodificador, modulo._criar_codificador  # noqa: SLF001
    modulo._criar_decodificador = criar  # noqa: SLF001
    modulo._criar_codificador = lambda l, a: (object(), "h264_teste", "nv12")  # noqa: SLF001, E731
    camera._codificar = lambda c, q, f: codificados.append(1)  # noqa: SLF001, E731
    camera._publicar_estado = lambda: None  # noqa: SLF001, E731
    monkey["criados"] = criados
    monkey["deteccao"] = 0
    colocar = camera._fila_de_deteccao.put_nowait  # noqa: SLF001

    def contar(quadro) -> None:  # noqa: ANN001
        monkey["deteccao"] += 1
        colocar(quadro)

    camera._fila_de_deteccao.put_nowait = contar  # noqa: SLF001
    try:
        thread = threading.Thread(target=camera._decodificar)  # noqa: SLF001
        thread.start()
        for _ in range(pacotes):
            camera._fila_de_decode.put(_VPS, timeout=3)  # noqa: SLF001
        prazo = time.monotonic() + 3
        while not camera._fila_de_decode.empty() and time.monotonic() < prazo:  # noqa: SLF001
            time.sleep(0.01)
        time.sleep(0.05)
        camera._rodando = False  # noqa: SLF001
        thread.join(timeout=3)
    finally:
        modulo._criar_decodificador, modulo._criar_codificador = antes  # noqa: SLF001
    return codificados


def test_secundario_ativo_e_ninguem_assistindo_o_principal_nem_decodifica() -> None:
    camera = _transmissao()
    camera._secundario_ativo = True  # noqa: SLF001
    estado: dict = {}
    _rodar_decode(camera, 30, estado)
    # Só o primeiro pacote, que põe a câmera ao vivo.
    assert sum(d.pacotes for d in estado["criados"]) == 1
    assert estado["deteccao"] == 0
    assert camera.fase == "ao_vivo"


def test_sem_secundario_o_principal_alimenta_a_deteccao() -> None:
    camera = _transmissao()
    estado: dict = {}
    _rodar_decode(camera, 10, estado)
    assert sum(d.pacotes for d in estado["criados"]) == 10
    assert estado["deteccao"] >= 1


def test_ritmo_do_video_corta_o_encode_e_nao_a_deteccao() -> None:
    camera = _transmissao()
    camera._alguem_assiste = True  # noqa: SLF001
    camera._ritmo = modulo.RitmoDoVideo(10)  # noqa: SLF001
    estado: dict = {}
    # Os 20 pacotes chegam juntos (mesmo instante): passa só o primeiro.
    codificados = _rodar_decode(camera, 20, estado)
    assert len(codificados) == 1
    assert sum(d.pacotes for d in estado["criados"]) == 20
    assert estado["deteccao"] >= 1


# --- O secundário ------------------------------------------------------------

_SPS = b"\x00\x00\x00\x01\x67\x42"


class _CanalFalso:
    """O secundário do DVR: 5 pacotes H.264 e depois cai."""

    abertos: list[_CanalFalso] = []

    def __init__(self, url: str, transporte: str = "", codecs=("hevc",)) -> None:  # noqa: ANN001
        assert "h264" in codecs
        self.url = url
        self.codec = "h264"
        self.lidos = 0
        self.fechado = False
        _CanalFalso.abertos.append(self)

    def abrir(self) -> None: ...

    def ler(self) -> tuple[int, list[bytes]]:
        self.lidos += 1
        if self.lidos > 5:
            raise RuntimeError("a câmera encerrou o fluxo RTSP")
        return len(_SPS), [_SPS]

    def fechar(self) -> None:
        self.fechado = True


def test_secundario_alimenta_a_deteccao_e_devolve_ao_principal_ao_cair() -> None:
    camera = _transmissao()
    camera._publicar_estado = lambda: None  # noqa: SLF001, E731
    vistos: list[bool] = []
    colocar = camera._fila_de_deteccao.put_nowait  # noqa: SLF001

    def espiar(quadro) -> None:  # noqa: ANN001
        vistos.append(camera._secundario_ativo)  # noqa: SLF001
        colocar(quadro)

    camera._fila_de_deteccao.put_nowait = espiar  # noqa: SLF001
    pedidos: list[tuple[str, ...]] = []

    def criar(candidatos=None):  # noqa: ANN001, ANN202
        pedidos.append(tuple(candidatos or ()))
        return _Decodificador(), candidatos[0]

    antes = modulo.CanalRtsp, modulo._criar_decodificador  # noqa: SLF001
    modulo.CanalRtsp, modulo._criar_decodificador = _CanalFalso, criar  # noqa: SLF001
    try:
        try:
            camera._rodar_secundario("rtsp://x/cam/realmonitor?channel=1&subtype=1")  # noqa: SLF001
        except RuntimeError:
            pass
        camera._fechar_secundario()  # noqa: SLF001
    finally:
        modulo.CanalRtsp, modulo._criar_decodificador = antes  # noqa: SLF001

    assert vistos and all(vistos)
    assert camera.resolucao_da_deteccao == "1280x720"
    assert camera._secundario_ativo is False  # noqa: SLF001
    assert _CanalFalso.abertos[-1].fechado
    assert all(nome.startswith("h264") for nome in pedidos[0])
