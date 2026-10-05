"""O que dá para provar sem câmera, sem DLL e sem GPU."""

from __future__ import annotations

import json
import struct

from integrations.camera.protocolo import (
    AUDIO,
    QUADRO_CHAVE,
    Chegada,
    ZONA_DA_PORTA_PADRAO,
    FimDoSeguir,
    NaPorta,
    Pessoa,
    Saida,
    Seguidor,
    VigiaDaPorta,
    VigiaDePessoa,
    dentro,
    direcao_para_centralizar,
    encosta,
    evento,
    herdar_identidade,
    ler_zona,
    quadro_de_audio,
    quadro_de_video,
    separar_adts,
)
from integrations.camera.sessao_yoosee import (
    MAGICO,
    PTZ,
    enquadrar_user_data,
    separar_registros,
    tipo_nal_hevc,
)

VIDEO_HEVC = b"\x00\x00\x00\x01\x40\x01" + b"v" * 20


def _registro(byte6: int, tamanho_video: int, corpo: bytes, tamanho_audio: int | None = None) -> bytes:
    cabecalho = bytearray(28)
    cabecalho[0:4] = MAGICO
    cabecalho[6] = byte6
    cabecalho[8:12] = tamanho_video.to_bytes(4, "little")
    if tamanho_audio is not None:
        return bytes(cabecalho) + tamanho_audio.to_bytes(2, "little") + corpo
    return bytes(cabecalho) + corpo


def test_os_tres_formatos_de_registro() -> None:
    audio = b"\xff\xf1" + b"a" * 10
    buf = bytearray(
        _registro(0, len(VIDEO_HEVC), VIDEO_HEVC)
        + _registro(1, 0, audio, len(audio))
        + _registro(1, len(VIDEO_HEVC), audio + VIDEO_HEVC, len(audio))
    )

    registros = separar_registros(buf)

    # O vídeo do registro combinado é o que o SAFE_HOUSE jogava fora (32%).
    assert registros == [VIDEO_HEVC, audio, audio, VIDEO_HEVC]
    assert buf == bytearray()


def test_registro_pela_metade_espera_a_proxima_leitura() -> None:
    inteiro = _registro(0, len(VIDEO_HEVC), VIDEO_HEVC)
    buf = bytearray(inteiro[:-5])

    assert separar_registros(buf) == []
    buf.extend(inteiro[-5:])
    assert separar_registros(buf) == [VIDEO_HEVC]


def test_lixo_antes_do_magico_e_pulado() -> None:
    buf = bytearray(b"\x00lixo" + _registro(0, len(VIDEO_HEVC), VIDEO_HEVC))
    assert separar_registros(buf) == [VIDEO_HEVC]


def test_tipo_nal_do_vps() -> None:
    assert tipo_nal_hevc(VIDEO_HEVC) == 32


def test_quadro_de_video_leva_as_pessoas_junto() -> None:
    pessoa = Pessoa(x=0.1, y=0.2, w=0.3, h=0.4, confianca=0.8766, id=7)
    conteudo = quadro_de_video(b"\x00\x00\x00\x01\x65h264", 1234, True, [pessoa])

    flags, instante, tamanho_json = struct.unpack(">BIH", conteudo[:7])
    assert flags & QUADRO_CHAVE
    assert instante == 1234
    deteccoes = json.loads(conteudo[7 : 7 + tamanho_json])
    assert deteccoes == [{"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4, "c": 0.877, "id": 7}]
    assert conteudo[7 + tamanho_json :] == b"\x00\x00\x00\x01\x65h264"


def test_evento_em_json() -> None:
    assert json.loads(evento({"tipo": "pessoa", "confianca": 0.9})) == {
        "tipo": "pessoa",
        "confianca": 0.9,
    }


def test_evento_aceita_escalar_do_numpy() -> None:
    """O `numpy.bool` no estado derrubou o vídeo e o YOLO (2026-10-02)."""
    import numpy as np

    texto = evento({"zonaNoLugar": np.bool_(True), "dx": np.float32(0.5), "n": np.int64(3)})
    assert json.loads(texto) == {"zonaNoLugar": True, "dx": 0.5, "n": 3}


def test_vigia_avisa_uma_chegada_por_passagem() -> None:
    vigia = VigiaDePessoa(ausencia_s=10, confirmacao=1)

    assert vigia.observar(True, 0.0) == Chegada(0.0)
    # A mesma pessoa andando pelo quadro: nada de repetir a frase.
    assert [vigia.observar(True, t) for t in (0.1, 1.0, 5.0)] == [None] * 3
    # Sumiu atrás da árvore e voltou em 3s: ainda é a mesma passagem.
    assert vigia.observar(False, 6.0) is None
    assert vigia.observar(True, 8.0) is None


def test_vigia_declara_a_saida_com_o_tempo_ate_a_ultima_vista() -> None:
    vigia = VigiaDePessoa(ausencia_s=10, confirmacao=1)
    vigia.observar(True, 100.0)
    vigia.observar(True, 172.5)

    assert vigia.observar(False, 180.0) is None
    # A espera de 10s não entra na conta: ficou de 100 a 172,5.
    assert vigia.observar(False, 182.5) == Saida(72.5)
    assert vigia.ocupada is False
    assert vigia.observar(True, 190.0) == Chegada(190.0)


def test_caixa_de_um_quadro_so_nao_e_chegada() -> None:
    vigia = VigiaDePessoa(ausencia_s=10, confirmacao=3)

    # O fantasma do print de 2026-09-30: visto uma vez, e sumiu.
    assert vigia.observar(True, 0.0) is None
    assert vigia.observar(False, 0.1) is None
    assert vigia.observar(False, 2.0) is None
    assert vigia.ocupada is False

    # Gente de verdade: três vezes seguidas. Conta desde a primeira.
    assert vigia.observar(True, 5.0) is None
    assert vigia.observar(True, 5.1) is None
    assert vigia.observar(True, 5.2) == Chegada(5.0)


def test_quadro_de_audio_marca_o_bit_de_audio() -> None:
    quadro = quadro_de_audio(b"\xff\xf1adts", 7)
    flags, instante, tamanho_json = struct.unpack(">BIH", quadro[:7])
    assert flags & AUDIO and not flags & QUADRO_CHAVE
    assert (instante, tamanho_json) == (7, 0)
    assert quadro[7:] == b"\xff\xf1adts"


def _adts(corpo: bytes) -> bytes:
    tamanho = 7 + len(corpo)
    return (
        bytes([0xFF, 0xF1, 0x60, 0x40 | (tamanho >> 11), (tamanho >> 3) & 0xFF,
               ((tamanho & 0x07) << 5) | 0x1F, 0xFC])
        + corpo
    )


def test_registro_de_audio_com_dois_quadros_adts() -> None:
    um, dois = _adts(b"a" * 20), _adts(b"b" * 33)
    assert separar_adts(um + dois) == [um, dois]
    assert separar_adts(b"lixo" + um) == []


def test_ptz_enquadrado_como_o_yoosee_manda() -> None:
    quadro = enquadrar_user_data(PTZ["CIMA"])
    # 43 bytes, igual às quatro capturas do Yoosee.exe no SAFE_HOUSE.
    assert len(quadro) == 43
    assert quadro[:12] == MAGICO + b"\x00\x02\x23\x00\x01\xff\x00\x00"
    assert quadro[16:] == PTZ["CIMA"]


def test_pessoa_cortada_na_borda_nao_e_inteira() -> None:
    from integrations.camera.protocolo import pessoa_inteira, qualidade_da_foto

    # O ciclista das 14:34: colado na borda esquerda.
    cortado = Pessoa(x=0.0, y=0.38, w=0.07, h=0.25, confianca=0.76)
    inteiro = Pessoa(x=0.2, y=0.38, w=0.06, h=0.25, confianca=0.76)
    assert not pessoa_inteira(cortado)
    assert pessoa_inteira(inteiro)
    assert qualidade_da_foto(inteiro) > qualidade_da_foto(cortado)


def test_espera_da_foto_so_libera_com_pessoa_inteira_ou_no_prazo() -> None:
    from integrations.camera.protocolo import EsperaDaFoto

    espera = EsperaDaFoto(prazo_s=6)
    cortado = Pessoa(x=0.0, y=0.4, w=0.07, h=0.25, confianca=0.76)
    inteiro = Pessoa(x=0.2, y=0.4, w=0.06, h=0.25, confianca=0.76)

    assert not espera.pronta([inteiro])  # nada pendente ainda
    espera.comecar(10.0)
    assert not espera.pronta([cortado])
    assert not espera.vencida(15.9)
    assert espera.pronta([inteiro])
    assert espera.vencida(16.0)
    espera.concluir()
    assert not espera.pendente


def test_nome_viaja_no_quadro_so_na_trilha_reconhecida() -> None:
    jose = Pessoa(0.1, 0.1, 0.2, 0.5, 0.9, id=3)
    outra = Pessoa(0.6, 0.1, 0.2, 0.5, 0.8, id=4)
    quadro = quadro_de_video(b"h", 0, True, [jose, outra], {3: ("José", 0.912)})
    tamanho = struct.unpack(">H", quadro[5:7])[0]
    pessoas = json.loads(quadro[7 : 7 + tamanho])
    assert pessoas[0]["n"] == "José" and pessoas[0]["s"] == 0.912
    assert "n" not in pessoas[1]


def test_nome_passa_para_a_trilha_nova_so_sem_duvida() -> None:
    nome = {3: ("José", 0.9)}
    sumiu = (10.0, Pessoa(0.12, 0.1, 0.2, 0.5, 0.9, id=3))
    sozinho = [Pessoa(0.1, 0.1, 0.2, 0.5, 0.9, id=7)]
    assert herdar_identidade(nome, sozinho, sumiu, 10.5) == {7: ("José", 0.9)}
    # A trilha antiga ainda está em cena: nada muda.
    em_cena = [Pessoa(0.1, 0.1, 0.2, 0.5, 0.9, id=3)]
    assert herdar_identidade(nome, em_cena, sumiu, 10.5) == nome
    # Duas pessoas novas: não dá para saber qual é o José.
    duas = [Pessoa(0.1, 0.1, 0.2, 0.5, 0.9, id=7), Pessoa(0.5, 0.1, 0.2, 0.5, 0.9, id=8)]
    assert herdar_identidade(nome, duas, sumiu, 10.5) == nome


def test_nome_nao_passa_para_quem_chega_depois_ou_longe() -> None:
    # 13:26 de 2026-10-01: o Bruno sumiu na grade (direita, embaixo) e uma
    # mulher apareceu sozinha lá em cima, na rua — não é troca de id.
    nome = {3: ("Bruno Toledo", 1.0)}
    sumiu = (10.0, Pessoa(0.72, 0.30, 0.08, 0.35, 0.9, id=3))
    mulher_longe = [Pessoa(0.55, 0.10, 0.06, 0.25, 0.85, id=9)]
    assert herdar_identidade(nome, mulher_longe, sumiu, 10.5) == nome
    # Mesmo lugar, mas 5s depois: é outra passagem pela grade.
    no_mesmo_lugar = [Pessoa(0.72, 0.30, 0.08, 0.35, 0.9, id=9)]
    assert herdar_identidade(nome, no_mesmo_lugar, sumiu, 15.0) == nome
    # Sem saber onde a nomeada sumiu, não herda.
    assert herdar_identidade(nome, no_mesmo_lugar, None, 10.5) == nome


def test_direcao_para_centralizar() -> None:
    assert direcao_para_centralizar(Pessoa(0.4, 0.3, 0.2, 0.4, 0.9)) is None
    assert direcao_para_centralizar(Pessoa(0.8, 0.3, 0.15, 0.4, 0.9)) == "DIREITA"
    assert direcao_para_centralizar(Pessoa(0.0, 0.3, 0.15, 0.4, 0.9)) == "ESQUERDA"
    assert direcao_para_centralizar(Pessoa(0.45, 0.0, 0.1, 0.2, 0.9)) == "CIMA"
    assert direcao_para_centralizar(Pessoa(0.45, 0.8, 0.1, 0.2, 0.9)) == "BAIXO"


def test_seguidor_fica_na_mesma_trilha_espaça_os_passos_e_desiste() -> None:
    seguidor = Seguidor(intervalo_s=0.35, paciencia_s=20)
    seguidor.ligar(0.0)
    perto_na_direita = Pessoa(0.8, 0.2, 0.18, 0.6, 0.9, id=1)
    longe_na_esquerda = Pessoa(0.0, 0.4, 0.05, 0.1, 0.9, id=2)
    assert seguidor.decidir([perto_na_direita, longe_na_esquerda], 1.0) == "DIREITA"
    # Cedo demais para outro passo.
    assert seguidor.decidir([perto_na_direita], 1.1) is None
    # A trilha 1 continua o alvo mesmo com outra pessoa maior entrando.
    maior = Pessoa(0.0, 0.0, 0.3, 0.9, 0.9, id=5)
    assert seguidor.decidir([maior, perto_na_direita], 1.5) == "DIREITA"
    assert seguidor.decidir([], 10.0) is None
    fim = seguidor.decidir([], 21.6)
    assert isinstance(fim, FimDoSeguir)
    assert not seguidor.ligado


# Os pés medidos pelo YOLO desta ponte no vídeo de 2026-10-01 08:09, a cada
# 0,33s: sai pela grade, para na calçada de mão na grade e entra de volta.
TRAJETO_DO_VIDEO = [
    (4.97, 0.766), (5.30, 0.753), (5.63, 0.737), (5.96, 0.711), (6.29, 0.693),
    (6.62, 0.685), (6.95, 0.682), (7.28, 0.676), (7.61, 0.672), (7.94, 0.673),
    (8.28, 0.674), (8.61, 0.675), (8.94, 0.676), (9.27, 0.677), (9.60, 0.677),
    (9.93, 0.678), (10.26, 0.677), (10.59, 0.677), (10.92, 0.674),
    (11.26, 0.679), (11.59, 0.697), (11.92, 0.721), (12.25, 0.731),
    (12.58, 0.739), (12.91, 0.744), (13.24, 0.749), (13.57, 0.758),
]


def _de_pe(x_dos_pes: float, trilha: int = 1) -> Pessoa:
    return Pessoa(x=x_dos_pes - 0.05, y=0.29, w=0.10, h=0.47, confianca=0.95, id=trilha)


def _percorrer(vigia: VigiaDaPorta, trajeto, ate: float) -> list[tuple[float, NaPorta]]:
    toques = []
    for instante, x in trajeto:
        toque = vigia.observar([_de_pe(x)], instante)
        if toque is not None:
            toques.append((instante, toque))
    instante = trajeto[-1][0]
    while instante < ate:
        instante += 0.33
        toque = vigia.observar([], instante)
        if toque is not None:
            toques.append((instante, toque))
    return toques


def test_porta_toca_quando_a_pessoa_do_video_encosta_na_grade() -> None:
    zona = ler_zona(ZONA_DA_PORTA_PADRAO)
    assert zona is not None
    toques = _percorrer(VigiaDaPorta(zona), TRAJETO_DO_VIDEO, ate=16.0)

    # Uma vez, ao encostar na grade (5s). Com "qualquer parte do corpo"
    # (2026-10-02), quem para na calçada de mão na grade continua encostado
    # nela — não saiu, então a volta não toca de novo. Com a regra dos pés
    # eram dois toques (5s e 11,6s); antes disso, um só, aos 14,6s.
    assert [(round(i), t) for i, t in toques] == [
        (5, NaPorta(trilha=1, motivo="parada")),
    ]


def test_porta_nao_toca_de_novo_quando_o_rastreador_troca_o_id() -> None:
    zona = ler_zona(ZONA_DA_PORTA_PADRAO)
    assert zona is not None
    vigia = VigiaDaPorta(zona)
    toques = [vigia.observar([_de_pe(0.80, trilha=1)], t / 3) for t in range(6)]
    # A trilha 1 some atrás da grade e a mesma pessoa volta como trilha 2.
    toques += [vigia.observar([_de_pe(0.80, trilha=2)], 2.3 + t / 3) for t in range(9)]
    assert [t.trilha for t in toques if t is not None] == [1]


def test_porta_toca_para_quem_espera_parado_na_grade() -> None:
    zona = ler_zona(ZONA_DA_PORTA_PADRAO)
    assert zona is not None
    chegando = [(t / 3, 0.60 + t * 0.01) for t in range(15)]  # vem pela calçada
    parado = [(5 + t / 3, 0.80) for t in range(12)]  # 4s na grade
    toques = _percorrer(VigiaDaPorta(zona), chegando + parado, ate=10.0)
    assert [t.motivo for _, t in toques] == ["parada"]


def test_porta_toca_uma_vez_por_pisada_e_nao_para_quem_so_passa() -> None:
    zona = ler_zona(ZONA_DA_PORTA_PADRAO)
    assert zona is not None
    # Sai pela grade, fica 4s trancando o portão e vai embora pela calçada:
    # um toque só (pedido do Jose: "pisou, toca", saindo também).
    saindo = [(t / 3, 0.78) for t in range(12)] + [
        (4 + t / 3, 0.70 - t * 0.02) for t in range(10)
    ]
    assert len(_percorrer(VigiaDaPorta(zona), saindo, ate=10.0)) == 1

    # Pisa, sai 2s, pisa de novo: dois toques.
    pisa_e_volta = (
        [(t / 3, 0.80) for t in range(4)]
        + [(1.5 + t / 3, 0.60) for t in range(6)]
        + [(4 + t / 3, 0.80) for t in range(4)]
    )
    assert len(_percorrer(VigiaDaPorta(zona), pisa_e_volta, ate=6.0)) == 2

    # Passa pela calçada sem pisar na zona, e some longe dela.
    passando = [(t / 3, 0.40 + t * 0.015) for t in range(15)]
    assert _percorrer(VigiaDaPorta(zona), passando, ate=8.0) == []


def test_zona_desenhada_com_linhas_cruzadas_vale_por_inteiro() -> None:
    # A Entrada como o Jose desenhou em 2026-10-01: 13 cliques, a linha
    # cruzando sobre si mesma. Pelo par-ímpar, os pés do vídeo das 12:51
    # (x≈0,79, y≈0,87) caíam "fora" e a campainha calava.
    zona = ler_zona(
        "0.802,0.920;0.861,0.367;0.850,0.281;0.826,0.581;0.819,0.620;"
        "0.725,0.608;0.642,0.876;0.841,0.625;0.853,0.498;0.862,0.367;"
        "0.802,0.913;0.640,0.903;0.641,0.873"
    )
    assert zona is not None
    assert dentro((0.793, 0.871), zona)
    assert dentro((0.70, 0.88), zona)
    assert not dentro((0.50, 0.50), zona)  # a rua
    assert not dentro((0.95, 0.60), zona)  # a parede

    # Uma gravata-borboleta: as duas metades contam, o cruzamento também.
    gravata = ((0.1, 0.1), (0.9, 0.9), (0.9, 0.1), (0.1, 0.9))
    assert dentro((0.2, 0.5), gravata) and dentro((0.8, 0.5), gravata)
    assert not dentro((0.5, 0.15), gravata)


def test_zona_invalida_ou_vazia_desliga_a_porta() -> None:
    assert ler_zona("") is None
    assert ler_zona("0.1,0.1;0.2,0.2") is None
    assert ler_zona("0.1,0.1;2,0.2;0.3,0.4") is None
    assert ler_zona("a,b;0.2,0.2;0.3,0.4") is None


def test_qualquer_parte_do_corpo_na_zona_toca() -> None:
    """ERRO_2.mp4 (2026-10-02): o pé cruzou a linha e a base da caixa (no
    Quintal, a cabeça) estava fora. Agora vale qualquer parte do corpo."""
    zona = ler_zona("0.40,0.00;0.70,0.00;0.70,1.00;0.40,1.00")
    assert zona is not None
    # Só a ponta direita da caixa (o pé) dentro da faixa.
    pe_dentro = Pessoa(x=0.05, y=0.40, w=0.40, h=0.55, confianca=0.9, id=1)
    assert encosta(pe_dentro, zona)
    # Inteira fora.
    fora = Pessoa(x=0.75, y=0.10, w=0.20, h=0.60, confianca=0.9, id=1)
    assert not encosta(fora, zona)



def test_a_foto_espera_o_rosto_assentar() -> None:
    """MELHORIA_3.mp4: andando o rosto sai estragado; parada, limpo."""
    from integrations.camera.protocolo import EscolhaDoRosto, Pessoa

    escolha = EscolhaDoRosto(janela_s=2.0, nota_boa=0.5)
    rosto = [1.0, 0.0]
    outro = [0.6, 0.8]  # cosseno 0,6 com o de cima: rosto que muda de quadro a quadro

    def pessoa(x: float) -> Pessoa:
        return Pessoa(x=x, y=0.3, w=0.1, h=0.4, confianca=0.9, id=1)

    # Andando: 1,5% do quadro a cada 1/15 s, e o rosto trocando — a
    # "qualidade" alta do quadro estragado não fotografa.
    assert escolha.observar(0.00, pessoa(0.300), 0.71, rosto) == (True, False)
    assert escolha.observar(0.07, pessoa(0.315), 0.71, outro)[1] is False
    assert escolha.observar(0.13, pessoa(0.330), 0.71, rosto)[1] is False
    # Parou, e o rosto é o mesmo do quadro anterior: é este.
    assert escolha.observar(0.20, pessoa(0.331), 0.74, rosto) == (True, True)
    assert escolha.firmeza_do_melhor > 0.8


def test_quem_nunca_para_ganha_o_melhor_quadro_no_fim_da_janela() -> None:
    from integrations.camera.protocolo import EscolhaDoRosto, Pessoa

    escolha = EscolhaDoRosto(janela_s=2.0)
    rosto = [1.0, 0.0]
    melhores = []
    fotografar = False
    for i in range(31):
        agora = i / 15
        pessoa = Pessoa(x=0.1 + i * 0.015, y=0.3, w=0.1, h=0.4, confianca=0.9, id=1)
        melhorou, fotografar = escolha.observar(agora, pessoa, 0.3 + (0.3 if i == 12 else 0), rosto)
        if melhorou:
            melhores.append(i)
        if fotografar:
            break
    # Só no fim da janela, e com o quadro de maior qualidade.
    assert fotografar and i == 30
    assert melhores[-1] == 12
    assert escolha.firmeza_do_melhor == 0.0


def test_de_costas_nao_espera_a_janela_inteira() -> None:
    from integrations.camera.protocolo import EscolhaDoRosto, Pessoa

    escolha = EscolhaDoRosto(janela_s=2.0, sem_rosto_s=0.5)
    pessoa = Pessoa(x=0.3, y=0.3, w=0.1, h=0.4, confianca=0.9, id=1)
    assert escolha.observar(0.0, pessoa, None, None) == (True, False)
    assert escolha.observar(0.3, pessoa, None, None)[1] is False
    assert escolha.observar(0.5, pessoa, None, None)[1] is True



def test_quem_sai_pela_borda_ou_pela_porta_sai_logo() -> None:
    """MELHORIA_4.mp4: "saiu da entrada" vinha 10 s depois de ele entrar em casa."""
    from integrations.camera.protocolo import Chegada, Saida, VigiaDePessoa

    vigia = VigiaDePessoa()
    assert vigia.observar(True, 0.0) is None
    assert vigia.observar(True, 0.1) is None
    assert isinstance(vigia.observar(True, 0.2), Chegada)
    # Visto por último na zona da porta: 2 s bastam.
    assert vigia.observar(True, 5.0, espera_s=VigiaDePessoa.SAIDA_PELA_PORTA_S) is None
    assert vigia.observar(False, 6.5) is None
    saida = vigia.observar(False, 7.0)
    assert isinstance(saida, Saida)
    assert saida.duracao_s == 5.0

    # Na borda da imagem, 3 s: quem some por 2,8 s e volta é a mesma passagem
    # (ERROS.mp4, a pessoa meio fora do quadro no Quintal).
    for i in range(3):
        vigia.observar(True, 20.0 + i * 0.1)
    assert vigia.observar(True, 25.0, espera_s=VigiaDePessoa.SAIDA_PELA_BORDA_S) is None
    assert vigia.observar(False, 27.8) is None
    assert vigia.observar(True, 27.9, espera_s=VigiaDePessoa.SAIDA_PELA_BORDA_S) is None
    assert vigia.observar(False, 30.8) is None
    assert isinstance(vigia.observar(False, 30.9), Saida)


def test_quem_some_no_meio_da_cena_ganha_mais_tempo() -> None:
    from integrations.camera.protocolo import Chegada, Saida, VigiaDePessoa

    vigia = VigiaDePessoa()
    for i in range(3):
        chegada = vigia.observar(True, i * 0.1)
    assert isinstance(chegada, Chegada)
    # Atrás do muro, no meio da imagem: pode voltar.
    assert vigia.observar(True, 5.0) is None
    assert vigia.observar(False, 7.5) is None
    assert vigia.observar(True, 8.0) is None  # voltou: a mesma passagem
    assert vigia.observar(False, 12.9) is None
    assert isinstance(vigia.observar(False, 13.0), Saida)


def test_a_senha_da_camera_nao_vai_para_a_tela() -> None:
    from integrations.camera.transmissao import sem_senha

    erro = (
        "a leitura da câmera parou: [Errno 1414092869] Immediate exit requested: "
        "'rtsp://admin:Segredo%401@10.0.0.30:554/cam/realmonitor?channel=4&subtype=0'"
    )
    limpo = sem_senha(erro)
    assert "Segredo" not in limpo
    assert "rtsp://admin:•••@10.0.0.30:554/cam/realmonitor?channel=4&subtype=0" in limpo
    # As XM levam a senha no caminho.
    xm = sem_senha("192.168.1.104:554/user=abcd_password=Segredo1_channel=0_stream=0&onvif=0.sdp")
    assert xm == "192.168.1.104:554/user=abcd_password=•••_channel=0_stream=0&onvif=0.sdp"
    assert sem_senha("ao vivo") == "ao vivo"


def test_a_vazao_acompanha_o_tamanho_da_imagem_sem_baixar_a_de_sempre() -> None:
    from integrations.camera.transmissao import taxa_de_bits

    # 1080p (as Yoosee) e menores: os 5 Mbps de sempre.
    assert taxa_de_bits(1920, 1080) == 5_000_000
    assert taxa_de_bits(1280, 720) == 5_000_000
    # A XM de duas lentes, 2304x2592: quase 3x os pixels, quase 3x a vazão.
    assert taxa_de_bits(2304, 2592) == 14_400_000
    assert taxa_de_bits(7680, 4320) == 16_000_000
