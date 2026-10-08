"""E5: a foto do mosaico do console — o último quadro da detecção em JPEG."""

from __future__ import annotations

import threading
import time
import types

import cv2
import numpy as np

from . import transmissao as modulo


def _camera() -> modulo.Transmissao:
    def sem_credencial():  # noqa: ANN202
        raise AssertionError

    camera = modulo.Transmissao(
        sem_credencial, "t", "Canal 1", rtsp_url="rtsp://127.0.0.1/nada", zona=""
    )
    camera._publicar_estado = lambda: None  # noqa: SLF001
    return camera


def _tamanho(jpeg: bytes) -> tuple[int, int]:
    imagem = cv2.imdecode(np.frombuffer(jpeg, dtype=np.uint8), cv2.IMREAD_COLOR)
    assert imagem is not None
    return imagem.shape[1], imagem.shape[0]


def test_sem_deteccao_nao_ha_foto() -> None:
    assert _camera().miniatura() is None


def test_quadro_cheio_sai_em_640() -> None:
    camera = _camera()
    camera._ultimo_bgr = np.full((720, 1280, 3), 90, dtype=np.uint8)  # noqa: SLF001
    camera._ultimo_bgr_em = 100.0  # noqa: SLF001
    jpeg = camera.miniatura(agora=101.0)
    assert jpeg is not None and jpeg[:2] == b"\xff\xd8"
    assert _tamanho(jpeg) == (640, 360)


def test_quadro_pequeno_fica_como_esta() -> None:
    camera = _camera()
    camera._ultimo_bgr = np.zeros((240, 352, 3), dtype=np.uint8)  # noqa: SLF001
    camera._ultimo_bgr_em = 100.0  # noqa: SLF001
    jpeg = camera.miniatura(agora=100.0)
    assert jpeg is not None
    assert _tamanho(jpeg) == (352, 240)


def test_quadro_velho_nao_vale() -> None:
    camera = _camera()
    camera._ultimo_bgr = np.zeros((360, 640, 3), dtype=np.uint8)  # noqa: SLF001
    camera._ultimo_bgr_em = 100.0  # noqa: SLF001
    assert camera.miniatura(agora=100.0 + modulo.MINIATURA_VALE_S + 1) is None


def test_a_deteccao_guarda_o_quadro_e_solta_ao_parar() -> None:
    camera = _camera()
    fotos: list[bytes | None] = []
    camera._inferir = lambda modelo, bgr: ([], [])  # noqa: SLF001
    camera._depois_da_deteccao = lambda bgr, agora: fotos.append(camera.miniatura())  # noqa: SLF001

    class _Quadro:
        width, height = 1280, 720

        def to_ndarray(self, **_: object) -> np.ndarray:
            return np.full((720, 1280, 3), 50, dtype=np.uint8)

    emprestado = types.SimpleNamespace(
        modelo=object(), argumentos={}, motor="torch", aparelho=None, dono=None, dividido=False
    )
    antes = (
        modulo._pegar_yolo,  # noqa: SLF001
        modulo._devolver_yolo,  # noqa: SLF001
        modulo.motor_do_yolo,
        modulo.RECONHECIMENTO,
        modulo.DETECCAO_NO_TAMANHO_DO_MODELO,
    )
    modulo._pegar_yolo = lambda *a: (emprestado, False)  # noqa: SLF001
    modulo._devolver_yolo = lambda e: None  # noqa: SLF001
    modulo.motor_do_yolo = lambda: ("torch", None)
    modulo.RECONHECIMENTO = False
    modulo.DETECCAO_NO_TAMANHO_DO_MODELO = False
    try:
        thread = threading.Thread(target=camera._detectar)  # noqa: SLF001
        thread.start()
        for _ in range(3):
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
            modulo.DETECCAO_NO_TAMANHO_DO_MODELO,
        ) = antes
    assert fotos and all(foto is not None for foto in fotos)
    assert _tamanho(fotos[0]) == (640, 360)
    # A câmera fechada não segura o quadro (E4).
    assert camera._ultimo_bgr is None  # noqa: SLF001
    assert camera.miniatura() is None


def test_a_ponte_responde_mesmo_quando_a_foto_falha() -> None:
    from .ponte import _miniatura_em_base64

    def quebrada():  # noqa: ANN202
        raise RuntimeError("cv2 sumiu")

    assert _miniatura_em_base64(types.SimpleNamespace(miniatura=quebrada)) is None
    assert _miniatura_em_base64(types.SimpleNamespace(miniatura=lambda: None)) is None
    assert _miniatura_em_base64(types.SimpleNamespace(miniatura=lambda: b"\xff\xd8")) == "/9g="
