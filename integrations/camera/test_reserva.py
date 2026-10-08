"""Câmera fechada não ocupa memória: a reserva de YOLOs com prazo (spec E4)."""

from __future__ import annotations

import gc
import threading
import weakref

from . import transmissao as modulo


class _Preditor:
    def __init__(self) -> None:
        self.trackers: list = []
        self.model = object()
        self.results = None
        self.batch = None


class _ModeloFalso:
    """Imita o `YOLO` do ultralytics no que a reserva toca."""

    def __init__(self) -> None:
        self.callbacks: dict[str, list] = {"on_predict_postprocess_end": []}
        self.predictor = _Preditor()


def _emprestado(motor: str = "openvino", forma=(384, 640)):  # noqa: ANN001, ANN202
    """Um `_YoloEmprestado` sem carregar o ultralytics."""
    emprestado = object.__new__(modulo._YoloEmprestado)  # noqa: SLF001
    emprestado.trava = threading.Lock()
    emprestado.dividido = False
    emprestado.usuarios = 0
    emprestado.devolvido_em = None
    emprestado.motor = motor
    emprestado.aparelho = "GPU"
    emprestado.forma = forma
    emprestado.argumentos = {}
    emprestado.dono = None
    emprestado.modelo = _ModeloFalso()
    # O ciclo de verdade: o modelo guarda o gancho, que guarda o emprestado.
    emprestado.modelo.callbacks["on_predict_postprocess_end"].append(
        emprestado._antes_do_rastreador  # noqa: SLF001
    )
    return emprestado


class _Ambiente:
    """Troca o estado global da reserva e devolve no fim."""

    def __init__(self, reserva_s: float, solta_torch: bool = False) -> None:
        self.valores = {"RESERVA_S": reserva_s, "RESERVA_SOLTA_TORCH": solta_torch}

    def __enter__(self) -> _Ambiente:
        self.antes = {nome: getattr(modulo, nome) for nome in self.valores}
        self.reserva = list(modulo._RESERVA_DE_YOLOS)  # noqa: SLF001
        self.divididos = dict(modulo._DIVIDIDOS)  # noqa: SLF001
        self.vigia = modulo._garantir_vigia_da_reserva  # noqa: SLF001
        for nome, valor in self.valores.items():
            setattr(modulo, nome, valor)
        modulo._RESERVA_DE_YOLOS.clear()  # noqa: SLF001
        modulo._DIVIDIDOS.clear()  # noqa: SLF001
        modulo._garantir_vigia_da_reserva = lambda: None  # noqa: SLF001
        return self

    def __exit__(self, *_: object) -> None:
        for nome, valor in self.antes.items():
            setattr(modulo, nome, valor)
        modulo._RESERVA_DE_YOLOS[:] = self.reserva  # noqa: SLF001
        modulo._DIVIDIDOS.clear()  # noqa: SLF001
        modulo._DIVIDIDOS.update(self.divididos)  # noqa: SLF001
        modulo._garantir_vigia_da_reserva = self.vigia  # noqa: SLF001


def test_sem_prazo_nada_sai_como_sempre() -> None:
    with _Ambiente(reserva_s=0):
        velho = _emprestado()
        velho.devolvido_em = 0.0
        modulo._RESERVA_DE_YOLOS.append(velho)  # noqa: SLF001
        assert modulo._soltar_reserva_vencida(agora=10_000.0) == 0  # noqa: SLF001
        assert modulo._RESERVA_DE_YOLOS == [velho]  # noqa: SLF001
        assert velho.modelo is not None


def test_openvino_vencido_sai_e_o_recente_fica() -> None:
    with _Ambiente(reserva_s=60):
        vencido, recente = _emprestado(), _emprestado()
        vencido.devolvido_em, recente.devolvido_em = 0.0, 50.0
        modulo._RESERVA_DE_YOLOS.extend([vencido, recente])  # noqa: SLF001
        assert modulo._soltar_reserva_vencida(agora=100.0) == 1  # noqa: SLF001
        assert modulo._RESERVA_DE_YOLOS == [recente]  # noqa: SLF001
        assert vencido.modelo is None
        assert recente.modelo is not None


def test_torch_so_sai_com_a_variavel() -> None:
    with _Ambiente(reserva_s=60):
        cuda = _emprestado(motor="torch", forma=None)
        cuda.devolvido_em = 0.0
        modulo._RESERVA_DE_YOLOS.append(cuda)  # noqa: SLF001
        assert modulo._soltar_reserva_vencida(agora=100.0) == 0  # noqa: SLF001
        assert cuda.modelo is not None
    with _Ambiente(reserva_s=60, solta_torch=True):
        modulo._RESERVA_DE_YOLOS.append(cuda)  # noqa: SLF001
        assert modulo._soltar_reserva_vencida(agora=100.0) == 1  # noqa: SLF001
        assert cuda.modelo is None


def test_solta_sob_a_trava_da_compilacao_com_a_coleta_desligada() -> None:
    with _Ambiente(reserva_s=60):
        vencido = _emprestado()
        vencido.devolvido_em = 0.0
        modulo._RESERVA_DE_YOLOS.append(vencido)  # noqa: SLF001
        visto: list[tuple[bool, bool, bool]] = []
        vencido.soltar = lambda: visto.append(
            (
                modulo._TRAVA_DA_CARGA.locked(),  # noqa: SLF001
                modulo._TRAVA_DA_COMPILACAO.locked(),  # noqa: SLF001
                gc.isenabled(),
            )
        )
        coletor_antes = gc.isenabled()
        modulo._soltar_reserva_vencida(agora=100.0)  # noqa: SLF001
        assert visto == [(True, True, False)]
        assert gc.isenabled() == coletor_antes
        assert not modulo._TRAVA_DA_COMPILACAO.locked()  # noqa: SLF001
        assert not modulo._TRAVA_DA_CARGA.locked()  # noqa: SLF001


def test_a_carga_de_um_yolo_novo_passa_pela_trava_da_carga_so_com_prazo() -> None:
    visto: list[bool] = []

    class _Novo:
        def __init__(self, *_: object) -> None:
            visto.append(modulo._TRAVA_DA_CARGA.locked())  # noqa: SLF001
            self.motor, self.forma = "torch", None

    antes = (modulo._YoloEmprestado, set(modulo._OPENVINO_NAO_SUBIU))  # noqa: SLF001
    modulo._YoloEmprestado = _Novo  # noqa: SLF001
    try:
        with _Ambiente(reserva_s=60):
            modulo._pegar_yolo_proprio()  # noqa: SLF001
        with _Ambiente(reserva_s=0):
            modulo._pegar_yolo_proprio()  # noqa: SLF001
    finally:
        modulo._YoloEmprestado = antes[0]  # noqa: SLF001
        modulo._OPENVINO_NAO_SUBIU.clear()  # noqa: SLF001
        modulo._OPENVINO_NAO_SUBIU.update(antes[1])  # noqa: SLF001
    # Com prazo, a carga exclui a soltura; sem prazo, segue em paralelo.
    assert visto == [True, False]
    assert not modulo._TRAVA_DA_CARGA.locked()  # noqa: SLF001


def test_soltar_desfaz_o_ciclo_e_o_modelo_morre() -> None:
    emprestado = _emprestado()
    modelo = weakref.ref(emprestado.modelo)
    backend = emprestado.modelo.predictor.model
    backend_vivo = weakref.ref(emprestado.modelo.predictor)
    emprestado.soltar()
    assert emprestado.modelo is None
    del backend
    # Sem coleta: o ciclo foi desfeito, a contagem de referências basta.
    coletor_ligado = gc.isenabled()
    gc.disable()
    try:
        assert modelo() is None
        assert backend_vivo() is None
    finally:
        if coletor_ligado:
            gc.enable()


def test_compartilhado_sem_camera_sai_e_com_camera_fica() -> None:
    with _Ambiente(reserva_s=60):
        livre, em_uso = _emprestado(), _emprestado(forma=(640, 640))
        for emprestado in (livre, em_uso):
            emprestado.dividido = True
            emprestado.devolvido_em = 0.0
        em_uso.usuarios = 1
        modulo._DIVIDIDOS.update(  # noqa: SLF001
            {
                ("openvino", (384, 640)): livre,
                ("openvino", (384, 641)): livre,
                ("openvino", (640, 640)): em_uso,
            }
        )
        assert modulo._soltar_reserva_vencida(agora=100.0) == 1  # noqa: SLF001
        assert list(modulo._DIVIDIDOS.values()) == [em_uso]  # noqa: SLF001
        assert livre.modelo is None


def test_devolver_marca_a_hora_e_reaproveitar_desmarca() -> None:
    with _Ambiente(reserva_s=60):
        emprestado = _emprestado()
        modulo._devolver_yolo(emprestado)  # noqa: SLF001
        assert emprestado.devolvido_em is not None
        de_volta, da_reserva = modulo._pegar_yolo_proprio("openvino", "GPU", (384, 640))  # noqa: SLF001
        assert de_volta is emprestado and da_reserva
        assert de_volta.devolvido_em is None
        assert modulo._RESERVA_DE_YOLOS == []  # noqa: SLF001


def test_compartilhado_marca_a_hora_so_quando_o_ultimo_sai() -> None:
    with _Ambiente(reserva_s=60):
        emprestado = _emprestado()
        emprestado.dividido = True
        emprestado.usuarios = 2
        modulo._devolver_yolo(emprestado)  # noqa: SLF001
        assert emprestado.devolvido_em is None
        modulo._devolver_yolo(emprestado)  # noqa: SLF001
        assert emprestado.usuarios == 0 and emprestado.devolvido_em is not None


def test_o_modelo_solto_pela_reserva_sai_da_memoria() -> None:
    with _Ambiente(reserva_s=60):
        vencido = _emprestado()
        vencido.devolvido_em = 0.0
        modelo = weakref.ref(vencido.modelo)
        modulo._RESERVA_DE_YOLOS.append(vencido)  # noqa: SLF001
        del vencido
        modulo._soltar_reserva_vencida(agora=100.0)  # noqa: SLF001
        assert modelo() is None


def test_o_vigia_so_sobe_com_prazo() -> None:
    antes = (modulo.RESERVA_S, modulo._VIGIA_DA_RESERVA)  # noqa: SLF001
    try:
        modulo.RESERVA_S = 0
        modulo._VIGIA_DA_RESERVA = None  # noqa: SLF001
        modulo._garantir_vigia_da_reserva()  # noqa: SLF001
        assert modulo._VIGIA_DA_RESERVA is None  # noqa: SLF001
    finally:
        modulo.RESERVA_S, modulo._VIGIA_DA_RESERVA = antes  # noqa: SLF001
