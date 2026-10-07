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


def _transmissao():  # noqa: ANN202
    from .transmissao import Transmissao

    def sem_credencial():  # noqa: ANN202
        raise AssertionError("o teste não abre câmera")

    return Transmissao(sem_credencial, "teste", "Teste", rtsp_url="rtsp://127.0.0.1/nada")


def _esvaziar(espectador: Espectador) -> list[bytes | str | None]:
    import queue

    itens: list[bytes | str | None] = []
    while True:
        try:
            itens.append(espectador.pegar(0.01))
        except queue.Empty:
            return itens


def test_quem_so_vigia_nao_recebe_midia_e_recebe_evento() -> None:
    transmissao = _transmissao()
    vigia = transmissao.assinar()
    painel = transmissao.assinar()
    _esvaziar(vigia)
    _esvaziar(painel)

    transmissao.querer_video(vigia, False)
    transmissao._transmitir(b"video", video=True, chave=True)  # noqa: SLF001
    transmissao._transmitir(b"audio")  # noqa: SLF001
    transmissao._transmitir('{"tipo": "pessoa_foto"}')  # noqa: SLF001

    assert _esvaziar(vigia) == ['{"tipo": "pessoa_foto"}']
    assert _esvaziar(painel) == [b"video", b"audio", '{"tipo": "pessoa_foto"}']


def test_so_codifica_enquanto_alguem_assiste() -> None:
    transmissao = _transmissao()
    assert transmissao._alguem_assiste is False  # noqa: SLF001

    vigia = transmissao.assinar()
    # Espectador de antes desta mudança (não diz nada): vídeo, como sempre.
    assert transmissao._alguem_assiste is True  # noqa: SLF001

    transmissao.querer_video(vigia, False)
    assert transmissao._alguem_assiste is False  # noqa: SLF001

    # O painel abre a câmera: volta a codificar, a partir de um quadro-chave.
    transmissao._forcar_chave.clear()  # noqa: SLF001
    painel = transmissao.assinar()
    assert transmissao._alguem_assiste is True  # noqa: SLF001
    assert transmissao._forcar_chave.is_set()  # noqa: SLF001

    # Fechou o painel: sobra a vigilância, e o encode para de novo.
    transmissao.desassinar(painel)
    assert transmissao._alguem_assiste is False  # noqa: SLF001

    # A mesma conexão volta a ter quem assista (a API avisa pelo `video`).
    transmissao._forcar_chave.clear()  # noqa: SLF001
    transmissao.querer_video(vigia, True)
    assert transmissao._alguem_assiste is True  # noqa: SLF001
    assert transmissao._forcar_chave.is_set()  # noqa: SLF001
