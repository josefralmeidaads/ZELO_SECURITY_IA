"""A fila de quem assiste: a mídia cai quando enche; evento, nunca (2026-10-07)."""

from __future__ import annotations

from .transmissao import Espectador


def test_evento_passa_com_a_midia_cheia() -> None:
    espectador = Espectador()
    pediu_chave = [espectador.entregar(b"v", video=True) for _ in range(40)]
    espectador.entregar('{"tipo": "pessoa_foto"}')
    itens = [espectador.pegar(0.1) for _ in range(Espectador.MIDIA_NA_FILA + 1)]
    assert sum(isinstance(item, bytes) for item in itens) == Espectador.MIDIA_NA_FILA
    assert any(pediu_chave)
    assert itens[-1] == '{"tipo": "pessoa_foto"}'


def test_depois_do_descarte_so_volta_no_quadro_chave() -> None:
    espectador = Espectador()
    for _ in range(Espectador.MIDIA_NA_FILA + 1):
        espectador.entregar(b"v", video=True)
    for _ in range(Espectador.MIDIA_NA_FILA):
        espectador.pegar(0.1)
    assert espectador.entregar(b"delta", video=True) is True
    assert espectador.entregar(b"chave", video=True, chave=True) is False
    assert espectador.pegar(0.1) == b"chave"
