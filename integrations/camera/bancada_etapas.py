"""Quanto custa cada etapa da detecção, isolada — sem câmera e sem a ponte.

Pedido de 2026-10-07 (auditoria de performance do notebook i5/Iris): o painel
mostrava 1,0 detecção/s a 1.688 ms no Canal 1, e a `bancada_cameras` mede a
ponte inteira, sem dizer **onde** o tempo vai. Esta mede peça por peça, com o
mesmo YOLO, o mesmo rastreador e os mesmos modelos de rosto da ponte:

- o YOLO pelo OpenVINO em cada aparelho (`GPU`, `CPU`, `AUTO`) e forma
  (640 e 960), separando pré-processamento, inferência e pós do ultralytics,
  e a inferência crua do OpenVINO, sem o ultralytics no meio;
- o `track` inteiro (o que a ponte chama, com o ByteTrack do perfil baixo);
- `Rostos.analisar` (rosto + assinatura + roupa), que roda na mesma thread;
- a âncora da zona (`AncoraDaZona.observar`), a cada 0,5 s com zona salva.

Uso (Python da ponte):

    py -V:3.12 -m integrations.camera.bancada_etapas
    py -V:3.12 -m integrations.camera.bancada_etapas --aparelhos GPU --formas 640 --quadros 120

A memória livre do Windows sai junto: com o notebook paginando, a mesma
inferência custa outra coisa.
"""

from __future__ import annotations

import argparse
import gc
import json
import os
import statistics
import time
from pathlib import Path

import numpy as np

from .aceleracao import forma_de_entrada, ligar_cache_do_openvino, modelo_openvino
from .protocolo import Pessoa

PASTA = Path(__file__).resolve().parent
PESOS = PASTA / "modelos" / "yolo26s.pt"
CLIPE = PASTA.parents[1] / "apps" / "api" / "dados" / "bancada" / "camera_0.hevc"
# O que o perfil baixo do notebook usa hoje: classes de pessoa, carro e moto.
CLASSES = [0, 2, 3]


def _p(valores: list[float], q: float) -> float:
    if not valores:
        return float("nan")
    ordenados = sorted(valores)
    return ordenados[min(len(ordenados) - 1, int(round(q * (len(ordenados) - 1))))]


def _resumo(valores: list[float]) -> dict[str, float]:
    return {
        "p50": round(_p(valores, 0.5), 1),
        "p90": round(_p(valores, 0.9), 1),
        "media": round(statistics.fmean(valores), 1) if valores else float("nan"),
    }


def _memoria() -> dict[str, float]:
    """RAM livre do Windows e a deste processo, em MB."""
    try:
        import psutil

        livre = psutil.virtual_memory().available / 2**20
        processo = psutil.Process().memory_info().rss / 2**20
        troca = psutil.swap_memory().used / 2**20
        return {"livreMB": round(livre), "processoMB": round(processo), "pagefileMB": round(troca)}
    except Exception:  # noqa: BLE001 — sem psutil, só não informa
        return {}


def quadros_do_clipe(quantos: int, largura: int = 1280, altura: int = 720) -> list[np.ndarray]:
    """Quadros BGR do clipe gravado, no tamanho do DVR (1280x720)."""
    import av
    import cv2

    saida: list[np.ndarray] = []
    with av.open(str(CLIPE)) as recipiente:
        for quadro in recipiente.decode(video=0):
            bgr = quadro.to_ndarray(format="bgr24")
            if bgr.shape[1] != largura or bgr.shape[0] != altura:
                bgr = cv2.resize(bgr, (largura, altura), interpolation=cv2.INTER_AREA)
            saida.append(bgr)
            if len(saida) >= quantos:
                break
    return saida


def medir_conversao(quantos: int = 60) -> dict[str, object]:
    """O `to_ndarray(bgr24)` que a ponte faz em cada quadro detectado."""
    import av

    tempos: list[float] = []
    with av.open(str(CLIPE)) as recipiente:
        for quadro in recipiente.decode(video=0):
            inicio = time.perf_counter()
            quadro.to_ndarray(format="bgr24")
            tempos.append((time.perf_counter() - inicio) * 1000)
            if len(tempos) >= quantos:
                break
    return {"etapa": "to_ndarray bgr24 (software)", **_resumo(tempos)}


def medir_yolo(
    quadros: list[np.ndarray], aparelho: str, tamanho: int, rastreador: str
) -> dict[str, object]:
    """O `track` do ultralytics como a ponte chama, e a inferência crua."""
    from ultralytics import YOLO

    forma = forma_de_entrada(quadros[0].shape[0], quadros[0].shape[1], tamanho)
    pasta = modelo_openvino(PESOS, forma)
    ligar_cache_do_openvino(PESOS.with_name("cache_openvino"))

    inicio = time.perf_counter()
    modelo = YOLO(str(pasta), task="detect")
    argumentos = {"imgsz": list(forma), "device": f"intel:{aparelho.lower()}"}
    modelo.predict(np.zeros((*forma, 3), dtype=np.uint8), verbose=False, **argumentos)
    carga_ms = (time.perf_counter() - inicio) * 1000

    # Aquecimento fora da conta (seção 52 do prompt).
    for bgr in quadros[:3]:
        modelo.predict(bgr, verbose=False, classes=CLASSES, **argumentos)

    pre: list[float] = []
    inf: list[float] = []
    pos: list[float] = []
    total: list[float] = []
    caixas = 0
    for bgr in quadros:
        comeco = time.perf_counter()
        resultado = modelo.track(
            bgr,
            persist=True,
            tracker=rastreador,
            classes=CLASSES,
            conf=0.25,
            verbose=False,
            **argumentos,
        )[0]
        total.append((time.perf_counter() - comeco) * 1000)
        pre.append(resultado.speed["preprocess"])
        inf.append(resultado.speed["inference"])
        pos.append(resultado.speed["postprocess"])
        caixas += 0 if resultado.boxes is None else len(resultado.boxes)

    memoria = _memoria()
    del modelo
    gc.collect()
    return {
        "etapa": f"YOLO track · {aparelho} · {forma[0]}x{forma[1]} · {rastreador}",
        "cargaMs": round(carga_ms),
        "preprocessamento": _resumo(pre),
        "inferencia": _resumo(inf),
        "posprocessamento": _resumo(pos),
        "trackTotal": _resumo(total),
        "deteccoesPorSegundoMax": round(1000 / _p(total, 0.5), 1),
        "caixasPorQuadro": round(caixas / len(quadros), 2),
        **memoria,
    }


def medir_openvino_cru(aparelho: str, tamanho: int, quadros: int) -> dict[str, object]:
    """Só o `infer` do modelo compilado: o teto da placa, sem o ultralytics."""
    import openvino as ov

    forma = forma_de_entrada(720, 1280, tamanho)
    pasta = modelo_openvino(PESOS, forma)
    xml = next(pasta.glob("*.xml"))
    nucleo = ov.Core()
    nucleo.set_property({"CACHE_DIR": str(PESOS.with_name("cache_openvino"))})
    compilado = nucleo.compile_model(str(xml), aparelho, {"PERFORMANCE_HINT": "LATENCY"})
    pedido = compilado.create_infer_request()
    entrada = np.random.default_rng(0).random((1, 3, *forma), dtype=np.float32)
    for _ in range(3):
        pedido.infer({0: entrada})
    tempos: list[float] = []
    for _ in range(quadros):
        inicio = time.perf_counter()
        pedido.infer({0: entrada})
        tempos.append((time.perf_counter() - inicio) * 1000)
    precisao = None
    try:
        precisao = str(compilado.get_property("INFERENCE_PRECISION_HINT"))
    except Exception:  # noqa: BLE001 — nem todo aparelho responde
        pass
    return {
        "etapa": f"OpenVINO cru · {aparelho} · {forma[0]}x{forma[1]}",
        "precisao": precisao,
        **_resumo(tempos),
    }


def medir_rostos(quadros: list[np.ndarray], vezes: int) -> dict[str, object]:
    """`Rostos.analisar` numa pessoa do quadro: o que `_rever_rostos` paga."""
    from .rosto import Rostos

    inicio = time.perf_counter()
    rostos = Rostos()
    carga_ms = (time.perf_counter() - inicio) * 1000
    # Uma caixa de pessoa de tamanho típico, no meio do quadro.
    pessoa = Pessoa(x=0.40, y=0.15, w=0.12, h=0.55, confianca=0.9, id=1)
    tempos: list[float] = []
    for indice in range(vezes):
        bgr = quadros[indice % len(quadros)]
        comeco = time.perf_counter()
        rostos.analisar(bgr, pessoa)
        tempos.append((time.perf_counter() - comeco) * 1000)
    return {
        "etapa": "Rostos.analisar (rosto + assinatura + roupa)",
        "cargaMs": round(carga_ms),
        **_resumo(tempos),
        **_memoria(),
    }


def medir_ancora(quadros: list[np.ndarray], vezes: int) -> dict[str, object]:
    """A correlação da âncora da zona contra a referência."""
    from .ancora import AncoraDaZona

    ancora = AncoraDaZona(None)
    ancora.fixar(quadros[0])
    tempos: list[float] = []
    for indice in range(vezes):
        comeco = time.perf_counter()
        ancora.observar(quadros[indice % len(quadros)], pode_desalinhar=False)
        tempos.append((time.perf_counter() - comeco) * 1000)
    return {"etapa": "AncoraDaZona.observar", **_resumo(tempos)}


def main() -> None:
    analisador = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    analisador.add_argument("--aparelhos", nargs="+", default=["GPU", "CPU", "AUTO"])
    analisador.add_argument("--formas", nargs="+", type=int, default=[640, 960])
    analisador.add_argument("--quadros", type=int, default=60)
    analisador.add_argument("--rastreador", default="bytetrack.yaml")
    analisador.add_argument("--sem-rostos", action="store_true")
    analisador.add_argument("--saida", type=Path)
    argumentos = analisador.parse_args()

    resultados: list[dict[str, object]] = [
        {"etapa": "início", "pid": os.getpid(), **_memoria()}
    ]

    def anotar(resultado: dict[str, object]) -> None:
        resultados.append(resultado)
        print(json.dumps(resultado, ensure_ascii=False), flush=True)

    quadros = quadros_do_clipe(argumentos.quadros)
    anotar(medir_conversao())
    for aparelho in argumentos.aparelhos:
        for tamanho in argumentos.formas:
            try:
                anotar(medir_openvino_cru(aparelho, tamanho, argumentos.quadros))
                anotar(medir_yolo(quadros, aparelho, tamanho, argumentos.rastreador))
            except Exception as erro:  # noqa: BLE001 — um aparelho que não sobe não para os outros
                anotar({"etapa": f"YOLO · {aparelho} · {tamanho}", "erro": str(erro)})
    if not argumentos.sem_rostos:
        anotar(medir_rostos(quadros, 30))
    anotar(medir_ancora(quadros, 60))

    if argumentos.saida:
        argumentos.saida.write_text(
            json.dumps(resultados, ensure_ascii=False, indent=2), encoding="utf-8"
        )


if __name__ == "__main__":
    main()
