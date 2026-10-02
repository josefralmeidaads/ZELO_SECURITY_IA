"""A placa, a votação, a cor e a passagem por veículo — sem câmera nem modelo."""

from integrations.camera.protocolo import Pessoa, quadro_de_video
from integrations.camera.veiculo import (
    LeituraDePlaca,
    VigiaDeVeiculos,
    VotacaoDePlaca,
    nome_da_cor,
    normalizar_placa,
)


def _carro(id_: int, x: float = 0.1, y: float = 0.2) -> Pessoa:
    return Pessoa(x, y, 0.4, 0.5, 0.9, id_, "carro")


def _leitura(placa: str, confianca: float) -> LeituraDePlaca:
    return LeituraDePlaca(1, placa, confianca, (0.4, 0.6, 0.1, 0.1))


def test_placa_mercosul_e_antiga():
    assert normalizar_placa("HEO2C84") == "HEO2C84"
    assert normalizar_placa("abc-1234") == "ABC1234"


def test_corrige_so_o_que_a_posicao_obriga():
    # Zero onde só cabe letra vira O; B onde só cabe número vira 8.
    assert normalizar_placa("HE02C84") == "HEO2C84"
    assert normalizar_placa("8RA2E1B") == "BRA2E18"


def test_texto_que_nao_e_placa():
    assert normalizar_placa("HEO2C8") is None
    assert normalizar_placa("HEO2C845") is None
    assert normalizar_placa("1234567") is None


def test_votacao_a_mais_lida_ganha():
    votos = VotacaoDePlaca()
    for _ in range(3):
        votos.votar(_leitura("HEO2C84", 0.9))
    votos.votar(_leitura("HEO2C64", 0.95))
    placa, certeza, vezes = votos.vencedora()
    assert (placa, vezes) == ("HEO2C84", 3)
    assert votos.certa()
    assert certeza < 0.9


def test_uma_leitura_so_nao_e_certa():
    votos = VotacaoDePlaca()
    votos.votar(_leitura("HEO2C84", 0.99))
    assert not votos.certa()


def test_carro_parado_com_id_trocado_e_o_mesmo():
    vigia = VigiaDeVeiculos(ausencia_s=15)
    chegadas = []
    for i in range(4):
        chegadas += vigia.observar([_carro(1)], i * 0.1)[0]
    assert len(chegadas) == 1
    # Alguém passou na frente: o rastreador perdeu a trilha 1 e abriu a 7.
    vigia.observar([], 1.0)
    nova, saidas = vigia.observar([_carro(7, x=0.11)], 2.0)
    assert nova == [] and saidas == []
    assert vigia.da_trilha(7) is chegadas[0]


def test_segundo_carro_com_o_primeiro_estacionado():
    vigia = VigiaDeVeiculos()
    for i in range(3):
        vigia.observar([_carro(1)], i * 0.1)
    chegadas = []
    for i in range(3):
        chegadas += vigia.observar([_carro(1), _carro(2, x=0.6)], 1 + i * 0.1)[0]
    assert [p.trilhas for p in chegadas] == [{2}]


def test_saida_com_a_permanencia():
    vigia = VigiaDeVeiculos(ausencia_s=15)
    for i in range(3):
        vigia.observar([_carro(1)], i * 0.5)
    vigia.observar([_carro(1)], 60.0)
    _, saidas = vigia.observar([], 76.0)
    assert len(saidas) == 1 and saidas[0][1] == 60.0


def test_fantasma_de_um_quadro_nao_chega_nem_sai():
    vigia = VigiaDeVeiculos()
    assert vigia.observar([_carro(1)], 0.0) == ([], [])
    assert vigia.observar([], 2.0) == ([], [])
    assert vigia.passagens == {}


def test_cores():
    assert nome_da_cor(245, 245, 245) == "branco"
    assert nome_da_cor(30, 30, 30) == "preto"
    assert nome_da_cor(180, 20, 20) == "vermelho"
    assert nome_da_cor(20, 40, 160) == "azul"
    # O tom azulado que a câmera põe num carro cinza.
    assert nome_da_cor(85, 105, 128) == "cinza"


def test_overlay_leva_o_tipo_o_nome_e_a_placa():
    import json
    import struct

    quadro = quadro_de_video(
        b"", 0, True, [], None, [_carro(3)], {3: {"n": "Palio do José", "p": "HEO2C84", "m": "Fiat Palio", "o": "cinza"}}
    )
    tamanho = struct.unpack(">H", quadro[5:7])[0]
    (caixa,) = json.loads(quadro[7 : 7 + tamanho])
    assert caixa["k"] == "carro"
    assert caixa["n"] == "Palio do José"
    assert caixa["p"] == "HEO2C84"
    assert (caixa["m"], caixa["o"]) == ("Fiat Palio", "cinza")
