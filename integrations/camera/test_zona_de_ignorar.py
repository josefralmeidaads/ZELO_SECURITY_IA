"""E3.6: a zona de ignorar — o expositor e a caixa de papelão não contam."""

from __future__ import annotations

import threading
import time
import types

import numpy as np

from . import transmissao as modulo
from .desempenho import AgendaDeDeteccao
from .protocolo import Pessoa, coberta, ler_zona

# Um retângulo no canto esquerdo: x 0,05–0,30, y 0,20–0,80.
EXPOSITOR = "0.05,0.20;0.30,0.20;0.30,0.80;0.05,0.80"


def _caixa(x: float, y: float, w: float, h: float, **resto: object) -> Pessoa:
    return Pessoa(x=x, y=y, w=w, h=h, confianca=0.67, **resto)


def _camera(**extras: object) -> modulo.Transmissao:
    def sem_credencial():  # noqa: ANN202
        raise AssertionError

    # `zona=""`: sem a zona da porta do `.env` (a da Entrada), que `None` traria.
    camera = modulo.Transmissao(
        sem_credencial, "t", "Canal 3", rtsp_url="rtsp://127.0.0.1/nada", **{"zona": "", **extras}
    )
    camera._publicar_estado = lambda: None  # noqa: SLF001
    return camera


# --- coberta -------------------------------------------------------------------


def test_caixa_inteira_dentro_e_coberta() -> None:
    zona = ler_zona(EXPOSITOR)
    assert coberta(_caixa(0.08, 0.25, 0.18, 0.5), zona)


def test_caixa_com_uma_coluna_de_fora_ainda_e_coberta() -> None:
    # A caixa do YOLO raramente coincide com o desenho: uma coluna da grade
    # (6 dos 30 pontos) fora ainda é o objeto.
    zona = ler_zona(EXPOSITOR)
    assert coberta(_caixa(0.10, 0.25, 0.22, 0.5), zona)


def test_pessoa_na_frente_maior_que_o_desenho_conta() -> None:
    # Alguém de pé na frente do expositor: mais alto que ele, sai da zona.
    zona = ler_zona(EXPOSITOR)
    assert not coberta(_caixa(0.08, 0.05, 0.18, 0.9), zona)


def test_metade_dentro_nao_e_coberta() -> None:
    zona = ler_zona(EXPOSITOR)
    assert not coberta(_caixa(0.20, 0.30, 0.2, 0.4), zona)
    assert not coberta(_caixa(0.6, 0.3, 0.2, 0.4), zona)


# --- Transmissao ---------------------------------------------------------------


def test_sem_zona_nada_muda() -> None:
    camera = _camera()
    caixas = [_caixa(0.08, 0.25, 0.18, 0.5)]
    assert camera._tirar_ignorados(caixas) is caixas  # noqa: SLF001
    assert camera.estado()["zonaDeIgnorar"] is None
    assert not camera._tem_zona()  # noqa: SLF001


def test_tira_so_o_que_esta_dentro() -> None:
    camera = _camera(zona_de_ignorar=EXPOSITOR)
    expositor = _caixa(0.08, 0.25, 0.18, 0.5, id=1)
    cliente = _caixa(0.5, 0.2, 0.15, 0.6, id=2)
    assert camera._tirar_ignorados([expositor, cliente]) == [cliente]  # noqa: SLF001
    assert camera.estado()["zonaDeIgnorar"] == [
        [0.05, 0.2],
        [0.3, 0.2],
        [0.3, 0.8],
        [0.05, 0.8],
    ]
    # Uma zona desenhada liga a âncora, como as outras.
    assert camera._tem_zona()  # noqa: SLF001


def test_camera_girada_nao_ignora_nada() -> None:
    camera = _camera(zona_de_ignorar=EXPOSITOR)
    camera._ancora.referencia = np.zeros((4, 4), dtype=np.uint8)  # noqa: SLF001
    camera._ancora.alinhada = False  # noqa: SLF001
    expositor = _caixa(0.08, 0.25, 0.18, 0.5)
    assert camera._tirar_ignorados([expositor]) == [expositor]  # noqa: SLF001


def test_o_desvio_do_motor_leva_a_caixa_de_volta_ao_desenho() -> None:
    camera = _camera(zona_de_ignorar=EXPOSITOR)
    camera._ancora.referencia = np.zeros((4, 4), dtype=np.uint8)  # noqa: SLF001
    camera._ancora.alinhada = True  # noqa: SLF001
    camera._ancora.dx = 0.3  # noqa: SLF001
    # Na imagem, o expositor andou 0,3 para a direita; no chão, é o mesmo.
    assert camera._tirar_ignorados([_caixa(0.38, 0.25, 0.18, 0.5)]) == []  # noqa: SLF001


def test_seguindo_alguem_a_zona_nao_tira_ninguem() -> None:
    camera = _camera(zona_de_ignorar=EXPOSITOR)
    camera._seguidor.ligado = True  # noqa: SLF001
    expositor = _caixa(0.08, 0.25, 0.18, 0.5)
    assert camera._tirar_ignorados([expositor]) == [expositor]  # noqa: SLF001


def test_definir_zona_de_ignorar_nao_mexe_nas_outras() -> None:
    porta = "0.7,0.6;0.9,0.6;0.9,0.98;0.7,0.98"
    camera = _camera(zona=porta, zona_de_invasao="0.4,0.4;0.5,0.4;0.5,0.5")
    camera.definir_zona(EXPOSITOR, "ignorar")
    estado = camera.estado()
    assert estado["zonaDeIgnorar"] is not None
    assert estado["zonaDaPorta"] is not None
    assert estado["zonaDeInvasao"] is not None
    camera.definir_zona("", "ignorar")
    estado = camera.estado()
    assert estado["zonaDeIgnorar"] is None
    assert estado["zonaDaPorta"] is not None
    assert estado["zonaDeInvasao"] is not None


def test_so_a_zona_de_ignorar_ainda_fixa_a_ancora() -> None:
    camera = _camera()
    camera.definir_zona(EXPOSITOR, "ignorar")
    assert camera._fixar_em is not None  # noqa: SLF001
    camera.definir_zona("", "ignorar")
    assert camera._fixar_em is None  # noqa: SLF001


# --- No laço da detecção ---------------------------------------------------------


class _Agenda(AgendaDeDeteccao):
    """A agenda de verdade, anotando cada `observar`."""

    def __init__(self) -> None:
        super().__init__(total=12)
        self.vistos: list[bool] = []

    def observar(self, camera: object, tem_alvo: bool, agora: float) -> None:
        self.vistos.append(tem_alvo)
        super().observar(camera, tem_alvo, agora)


def _rodar(camera: modulo.Transmissao, caixas: list[Pessoa], quadros: int = 5) -> dict:
    """Roda o `_detectar` com o YOLO devolvendo sempre as mesmas caixas."""
    visto: dict = {"publicadas": [], "agenda": _Agenda()}

    def inferir(modelo, bgr):  # noqa: ANN001, ANN202
        return list(caixas), []

    def depois(bgr, agora):  # noqa: ANN001, ANN202
        visto["publicadas"].append(list(camera._pessoas))  # noqa: SLF001

    camera._inferir = inferir  # noqa: SLF001
    camera._depois_da_deteccao = depois  # noqa: SLF001

    class _Quadro:
        width, height = 1280, 720

        def to_ndarray(self, **_: object) -> np.ndarray:
            return np.zeros((720, 1280, 3), dtype=np.uint8)

    emprestado = types.SimpleNamespace(
        modelo=object(), argumentos={}, motor="torch", aparelho=None, dono=None, dividido=False
    )
    antes = (
        modulo._pegar_yolo,  # noqa: SLF001
        modulo._devolver_yolo,  # noqa: SLF001
        modulo.motor_do_yolo,
        modulo.RECONHECIMENTO,
        modulo.DETECCAO_ADAPTATIVA,
        modulo.DETECCAO_NO_TAMANHO_DO_MODELO,
        modulo._AGENDA,  # noqa: SLF001
    )
    modulo._pegar_yolo = lambda *a: (emprestado, False)  # noqa: SLF001
    modulo._devolver_yolo = lambda e: None  # noqa: SLF001
    modulo.motor_do_yolo = lambda: ("torch", None)
    modulo.RECONHECIMENTO = False
    modulo.DETECCAO_ADAPTATIVA = True
    modulo.DETECCAO_NO_TAMANHO_DO_MODELO = False
    modulo._AGENDA = visto["agenda"]  # noqa: SLF001
    try:
        thread = threading.Thread(target=camera._detectar)  # noqa: SLF001
        thread.start()
        for _ in range(quadros):
            camera._fila_de_deteccao.put(_Quadro(), timeout=3)  # noqa: SLF001
            time.sleep(0.03)
        prazo = time.monotonic() + 3
        while not camera._fila_de_deteccao.empty() and time.monotonic() < prazo:  # noqa: SLF001
            time.sleep(0.01)
        time.sleep(0.1)
        camera._rodando = False  # noqa: SLF001
        thread.join(timeout=5)
    finally:
        (
            modulo._pegar_yolo,  # noqa: SLF001
            modulo._devolver_yolo,  # noqa: SLF001
            modulo.motor_do_yolo,
            modulo.RECONHECIMENTO,
            modulo.DETECCAO_ADAPTATIVA,
            modulo.DETECCAO_NO_TAMANHO_DO_MODELO,
            modulo._AGENDA,  # noqa: SLF001
        ) = antes
    return visto


def test_o_expositor_nao_aparece_nem_deixa_a_camera_ativa() -> None:
    camera = _camera(zona_de_ignorar=EXPOSITOR, veiculos=False)
    visto = _rodar(camera, [_caixa(0.08, 0.25, 0.18, 0.5, id=7)])
    assert visto["publicadas"], "a detecção não rodou"
    assert all(publicadas == [] for publicadas in visto["publicadas"])
    assert visto["agenda"].vistos and not any(visto["agenda"].vistos)


def test_quem_esta_fora_da_zona_continua_contando() -> None:
    camera = _camera(zona_de_ignorar=EXPOSITOR, veiculos=False)
    cliente = _caixa(0.5, 0.2, 0.15, 0.6, id=8)
    visto = _rodar(camera, [_caixa(0.08, 0.25, 0.18, 0.5, id=7), cliente])
    assert visto["publicadas"]
    assert all(publicadas == [cliente] for publicadas in visto["publicadas"])
    assert all(visto["agenda"].vistos)


def test_sem_zona_o_expositor_aparece_como_sempre() -> None:
    camera = _camera(veiculos=False)
    expositor = _caixa(0.08, 0.25, 0.18, 0.5, id=7)
    visto = _rodar(camera, [expositor])
    assert visto["publicadas"]
    assert all(publicadas == [expositor] for publicadas in visto["publicadas"])


# --- A mensagem `fonte` da API ---------------------------------------------------


def test_a_fonte_traz_a_zona_de_ignorar() -> None:
    from .ponte import Fonte

    pedido = {"camera": "rtsp", "url": "rtsp://x", "id": "c3"}
    com_zona = Fonte.do_pedido({**pedido, "zonaDeIgnorar": EXPOSITOR})
    assert com_zona.zona_de_ignorar == EXPOSITOR
    # Ausente (o perfil sem zona, a API de antes): nenhuma.
    assert Fonte.do_pedido(pedido).zona_de_ignorar == ""
    assert Fonte.do_pedido({**pedido, "zonaDeIgnorar": 3}).zona_de_ignorar == ""
