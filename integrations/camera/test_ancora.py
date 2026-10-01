"""A zona presa ao chão: mesma cena alinha, cena girada não."""

from __future__ import annotations

import numpy as np

from integrations.camera.ancora import (
    ALTURA,
    LARGURA,
    AncoraDaZona,
    comparar,
    miniatura,
)


def _cena(semente: int = 7) -> np.ndarray:
    """Uma "cena" com textura de verdade: ruído suavizado, em BGR 1080p."""
    gerador = np.random.default_rng(semente)
    base = gerador.random((ALTURA // 4, LARGURA // 4)).astype(np.float32)
    import cv2

    grande = cv2.resize(base, (1920, 1080), interpolation=cv2.INTER_CUBIC)
    cinza = (grande * 255).clip(0, 255).astype(np.uint8)
    return cv2.cvtColor(cinza, cv2.COLOR_GRAY2BGR)


def test_mesma_cena_alinha_e_a_girada_nao() -> None:
    cena = _cena()
    referencia = miniatura(cena)
    assert comparar(referencia, miniatura(cena)).alinhada

    pouco = comparar(referencia, miniatura(np.roll(cena, 30, axis=1)))
    assert pouco.alinhada
    assert 0.0 < pouco.dx < 0.03  # andou para a direita, e a zona acompanha

    girada = comparar(referencia, miniatura(np.roll(cena, 500, axis=1)))
    assert not girada.alinhada


def test_histerese_e_referencia_no_disco(tmp_path) -> None:  # noqa: ANN001
    arquivo = tmp_path / "quintal.png"
    cena = _cena()
    ancora = AncoraDaZona(arquivo)
    assert ancora.fixar(cena)
    assert arquivo.is_file()

    girada = np.roll(cena, 700, axis=1)
    ancora.observar(girada)
    ancora.observar(girada)
    assert ancora.alinhada  # dois quadros não bastam para sumir
    ancora.observar(girada)
    assert not ancora.alinhada

    # Reaberta (a ponte reiniciou): a referência volta do disco.
    outra = AncoraDaZona(arquivo)
    for _ in range(3):
        outra.observar(cena)
    assert outra.alinhada


def test_quadro_preto_nao_vira_referencia() -> None:
    ancora = AncoraDaZona(None)
    assert not ancora.fixar(np.zeros((1080, 1920, 3), dtype=np.uint8))
    assert ancora.referencia is None
