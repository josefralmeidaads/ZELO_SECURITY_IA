"""E3.2: a detecção vê o quadro no tamanho do modelo; a foto continua cheia."""

from __future__ import annotations

import threading
import time
import types

import numpy as np

from . import transmissao as modulo
from .protocolo import Pessoa


class _Quadro:
    """Um `av.VideoFrame` de mentira: anota cada conversão pedida."""

    width, height = 1280, 720

    def __init__(self, conversoes: list[tuple[int, int]]) -> None:
        self._conversoes = conversoes

    def to_ndarray(self, width: int | None = None, height: int | None = None, format: str = "") -> np.ndarray:  # noqa: A002
        largura, altura = width or self.width, height or self.height
        self._conversoes.append((largura, altura))
        return np.zeros((altura, largura, 3), dtype=np.uint8)


def _rodar(no_tamanho_do_modelo: bool, quadros: int = 8) -> dict:  # noqa: PLR0915
    """Roda o `_detectar` de uma câmera com uma pessoa no meio da cena."""
    visto: dict = {"inferencia": [], "fotos": [], "conversoes": []}

    def sem_credencial():  # noqa: ANN202
        raise AssertionError

    camera = modulo.Transmissao(
        sem_credencial, "t", "Teste", rtsp_url="rtsp://127.0.0.1/nada", veiculos=False
    )
    camera._publicar_estado = lambda: None  # noqa: SLF001
    pessoa = Pessoa(x=0.4, y=0.3, w=0.2, h=0.5, confianca=0.9, id=1)

    def inferir(modelo, bgr):  # noqa: ANN001, ANN202
        visto["inferencia"].append(bgr.shape)
        return [pessoa], []

    def fotografar(bgr, pessoas, *resto):  # noqa: ANN001, ANN002, ANN202
        visto["fotos"].append(bgr.shape)
        camera._espera.concluir()  # noqa: SLF001

    camera._inferir = inferir  # noqa: SLF001
    camera._fotografar = fotografar  # noqa: SLF001

    emprestado = types.SimpleNamespace(
        modelo=object(), argumentos={}, motor="torch", aparelho=None, dono=None, dividido=False
    )
    antes = (
        modulo.DETECCAO_NO_TAMANHO_DO_MODELO,
        modulo.TAMANHO_DE_ENTRADA,
        modulo._pegar_yolo,  # noqa: SLF001
        modulo._devolver_yolo,  # noqa: SLF001
        modulo.motor_do_yolo,
        modulo.RECONHECIMENTO,
    )
    modulo.DETECCAO_NO_TAMANHO_DO_MODELO = no_tamanho_do_modelo
    modulo.TAMANHO_DE_ENTRADA = 640
    modulo._pegar_yolo = lambda *a: (emprestado, False)  # noqa: SLF001
    modulo._devolver_yolo = lambda e: None  # noqa: SLF001
    modulo.motor_do_yolo = lambda: ("torch", None)
    modulo.RECONHECIMENTO = False
    try:
        thread = threading.Thread(target=camera._detectar)  # noqa: SLF001
        thread.start()
        for _ in range(quadros):
            camera._fila_de_deteccao.put(_Quadro(visto["conversoes"]), timeout=3)  # noqa: SLF001
            time.sleep(0.03)
        prazo = time.monotonic() + 3
        while not camera._fila_de_deteccao.empty() and time.monotonic() < prazo:  # noqa: SLF001
            time.sleep(0.01)
        time.sleep(0.1)
        camera._rodando = False  # noqa: SLF001
        thread.join(timeout=5)
    finally:
        (
            modulo.DETECCAO_NO_TAMANHO_DO_MODELO,
            modulo.TAMANHO_DE_ENTRADA,
            modulo._pegar_yolo,  # noqa: SLF001
            modulo._devolver_yolo,  # noqa: SLF001
            modulo.motor_do_yolo,
            modulo.RECONHECIMENTO,
        ) = antes
    visto["camera"] = camera
    return visto


def test_a_deteccao_ve_640x360_e_a_foto_sai_cheia() -> None:
    visto = _rodar(no_tamanho_do_modelo=True)
    assert visto["inferencia"], "a detecção não rodou"
    assert set(visto["inferencia"]) == {(360, 640, 3)}
    assert visto["fotos"] == [(720, 1280, 3)]
    # Cada quadro: uma conversão pequena. Cheia, só nos quadros que viraram
    # candidato a foto — nunca em todos.
    pequenas = visto["conversoes"].count((640, 360))
    cheias = visto["conversoes"].count((1280, 720))
    assert pequenas == len(visto["inferencia"])
    assert 1 <= cheias < pequenas
    # Nada do quadro original sobra depois da detecção.
    assert visto["camera"]._quadro_da_foto is None  # noqa: SLF001
    assert visto["camera"]._bgr_cheio is None  # noqa: SLF001


def test_desligado_e_o_de_sempre() -> None:
    visto = _rodar(no_tamanho_do_modelo=False)
    assert set(visto["inferencia"]) == {(720, 1280, 3)}
    assert visto["fotos"] == [(720, 1280, 3)]
    assert set(visto["conversoes"]) == {(1280, 720)}
    assert len(visto["conversoes"]) == len(visto["inferencia"])


def test_cheio_sem_quadro_guardado_devolve_o_proprio() -> None:
    def sem_credencial():  # noqa: ANN202
        raise AssertionError

    camera = modulo.Transmissao(sem_credencial, "t", "Teste", rtsp_url="rtsp://x")
    bgr = np.zeros((360, 640, 3), dtype=np.uint8)
    assert camera._cheio(bgr) is bgr  # noqa: SLF001


def test_o_decodificador_espera_o_quadro_guardado_para_a_foto() -> None:
    """O quadro original (E3.2) é do decodificador: ele não morre antes."""

    def sem_credencial():  # noqa: ANN202
        raise AssertionError

    camera = modulo.Transmissao(sem_credencial, "t", "Teste", rtsp_url="rtsp://x")
    # Nada guardado: volta na hora.
    assert camera._esperar_quadro_da_foto(prazo_s=0.01)  # noqa: SLF001
    # Guardado: espera a detecção soltar.
    camera._quadro_da_foto_solto.clear()  # noqa: SLF001
    camera._quadro_da_foto = object()  # noqa: SLF001
    threading.Timer(0.1, camera._soltar_quadro_da_foto).start()  # noqa: SLF001
    inicio = time.monotonic()
    assert camera._esperar_quadro_da_foto(prazo_s=2.0)  # noqa: SLF001
    assert time.monotonic() - inicio >= 0.09
    assert camera._quadro_da_foto is None  # noqa: SLF001
    # A detecção travada não prende o decodificador para sempre.
    camera._quadro_da_foto_solto.clear()  # noqa: SLF001
    assert not camera._esperar_quadro_da_foto(prazo_s=0.05)  # noqa: SLF001
