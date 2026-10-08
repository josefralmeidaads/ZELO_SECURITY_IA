"""A caixa da Garagem não é veículo; o carro que entra andando é."""

from __future__ import annotations

import random

from .objetos_parados import FiltroDeVeiculoParado
from .protocolo import Pessoa


def _caixa(x: float, y: float, w: float = 0.38, h: float = 0.4, id_: int | None = 1) -> Pessoa:
    return Pessoa(x=x, y=y, w=w, h=h, confianca=0.5, id=id_, classe="veiculo")


def test_caixa_parada_nunca_passa() -> None:
    filtro = FiltroDeVeiculoParado()
    sorteio = random.Random(7)
    soltos = []
    for passo in range(600):  # 2 min a 5 detecções/s
        tremida = _caixa(0.6 + sorteio.uniform(-0.01, 0.01), 0.55 + sorteio.uniform(-0.01, 0.01))
        soltos += filtro.filtrar([tremida], agora=passo * 0.2)
    assert soltos == []
    assert filtro.retidos == 1


def test_caixa_que_some_e_volta_continua_retida() -> None:
    filtro = FiltroDeVeiculoParado(esquecer_s=30)
    soltos = []
    agora = 0.0
    for _ in range(20):
        # A nota cai abaixo do piso por uns segundos e volta, com id novo.
        for id_ in (1, 2):
            for _ in range(5):
                soltos += filtro.filtrar([_caixa(0.6, 0.55, id_=id_)], agora)
                agora += 0.2
            agora += 3.0
    assert soltos == []


def test_pessoa_passando_na_frente_nao_conta_como_andar() -> None:
    filtro = FiltroDeVeiculoParado()
    soltos = []
    soltos += filtro.filtrar([_caixa(0.6, 0.55)], 0.0)
    # Metade da caixa coberta: a caixa encolhe e o centro pula.
    soltos += filtro.filtrar([_caixa(0.79, 0.55, w=0.19)], 0.2)
    soltos += filtro.filtrar([_caixa(0.6, 0.55)], 0.4)
    soltos += filtro.filtrar([_caixa(0.6, 0.55)], 0.6)
    assert soltos == []


def test_carro_entrando_passa() -> None:
    filtro = FiltroDeVeiculoParado()
    soltos = []
    # Entra pela esquerda: primeiro só a frente, depois inteiro, andando.
    posicoes = [(0.0, 0.08), (0.0, 0.25), (0.05, 0.3), (0.12, 0.3), (0.2, 0.3), (0.26, 0.3)]
    for passo, (x, w) in enumerate(posicoes):
        soltos += filtro.filtrar([_caixa(x, 0.5, w=w, h=0.3)], passo * 0.33)
    assert soltos, "o carro andou e não passou"
    # Estacionou: continua passando (é o carro, e a saída dele precisa sair).
    for passo in range(10):
        assert filtro.filtrar([_caixa(0.26, 0.5, w=0.3, h=0.3)], 3.0 + passo * 0.33)


def test_carro_parado_desde_o_comeco_passa_quando_sai() -> None:
    filtro = FiltroDeVeiculoParado()
    for passo in range(50):
        assert filtro.filtrar([_caixa(0.4, 0.5, w=0.3, h=0.3)], passo * 0.2) == []
    saindo = []
    for passo, x in enumerate((0.42, 0.46, 0.5, 0.55)):
        saindo += filtro.filtrar([_caixa(x, 0.5, w=0.3, h=0.3)], 10 + passo * 0.2)
    assert saindo


def test_dois_veiculos_um_parado_e_um_andando() -> None:
    filtro = FiltroDeVeiculoParado()
    soltos_por_id: dict[int | None, int] = {}
    for passo in range(10):
        parado = _caixa(0.6, 0.55, id_=1)
        andando = _caixa(0.05 + passo * 0.03, 0.2, w=0.2, h=0.2, id_=2)
        for solto in filtro.filtrar([parado, andando], passo * 0.2):
            soltos_por_id[solto.id] = soltos_por_id.get(solto.id, 0) + 1
    assert 1 not in soltos_por_id
    assert soltos_por_id.get(2, 0) > 0


def test_log_uma_vez_por_objeto_retido() -> None:
    filtro = FiltroDeVeiculoParado()
    avisos = 0
    for passo in range(20):
        filtro.filtrar([_caixa(0.6, 0.55)], passo * 0.2)
        avisos += len(filtro.novos_retidos)
    assert avisos == 1


def test_esquece_depois_de_sumir() -> None:
    filtro = FiltroDeVeiculoParado(esquecer_s=30)
    filtro.filtrar([_caixa(0.6, 0.55)], 0.0)
    filtro.filtrar([], 31.0)
    assert filtro.retidos == 0


def test_ombro_cobrindo_um_quinto_da_caixa_grande_nao_conta() -> None:
    filtro = FiltroDeVeiculoParado()
    soltos = []
    for passo in range(30):
        # A cada 3 quadros alguém cobre 20% da largura pela esquerda.
        if passo % 3 == 1:
            caixa = _caixa(0.32, 0.4, w=0.48, h=0.5)
        else:
            caixa = _caixa(0.2, 0.4, w=0.6, h=0.5)
        soltos += filtro.filtrar([caixa], passo * 0.2)
    assert soltos == []


def test_carro_vindo_de_frente_passa() -> None:
    filtro = FiltroDeVeiculoParado()
    soltos = []
    # O centro fica em (0,5; 0,55); a caixa cresce 12% de área por quadro.
    lado = 0.12
    for passo in range(12):
        caixa = _caixa(0.5 - lado / 2, 0.55 - lado / 2, w=lado, h=lado)
        soltos += filtro.filtrar([caixa], passo * 0.2)
        lado *= 1.06
    assert soltos, "o carro de frente cresceu e não passou"


def test_caixa_encolhendo_aos_poucos_continua_retida() -> None:
    filtro = FiltroDeVeiculoParado()
    soltos = []
    largura = 0.4
    for passo in range(12):
        # Alguém entrando devagar na frente, pela direita.
        soltos += filtro.filtrar([_caixa(0.4, 0.4, w=largura, h=0.4)], passo * 0.2)
        largura *= 0.95
    assert soltos == []
