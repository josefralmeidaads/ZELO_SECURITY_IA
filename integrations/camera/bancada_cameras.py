"""Bancada: quantas câmeras esta máquina aguenta com o YOLO como está hoje.

Pedido do Jose em 2026-10-03 (branch `teste-performance`): estimar o Zelo num
cliente de i3 ou i5 com 16 GB, de 1 a 5 câmeras, **sem mudar o YOLO**.

Cada câmera simulada refaz o caminho da ponte (`transmissao.py`), com as
mesmas peças importadas de lá — nada aqui é uma versão "parecida":

    leitor (15 fps, como a câmera) ──► decode HEVC ──► encode H.264
                                            └──fila de 1──► YOLO próprio + BoT-SORT

- um `YOLO(MODELO)` **por câmera**, a `TAMANHO_DE_ENTRADA`, `track` com o
  mesmo rastreador, classes e confiança;
- decodificador e codificador de `_criar_decodificador`/`_criar_codificador`;
- toda câmera codifica sempre, como a `Transmissao` faz hoje.

O que fica de fora é a carga por evento (rosto, roupa, placa, GFPGAN, foto):
ela só existe com gente em cena e dura segundos. A bancada mede o custo fixo,
o que a máquina paga 24 h com a vigilância ligada.

**Emular uma CPU menor.** `--nucleos 8` prende o processo aos 8 primeiros
processadores lógicos — no i5-13400F daqui, os 4 núcleos P com HT, o formato
de um i3-10100 (4C/8T). O torch e o OpenCV recebem o número de threads que
teriam naquela máquina. A velocidade por núcleo não se emula: ela entra como
fator na estimativa (docs/teste-performance.md).

    py -V:3.12 -m integrations.camera.bancada_cameras preparar
    py -V:3.12 -m integrations.camera.bancada_cameras medir --cameras 3 --nucleos 8
    py -V:3.12 -m integrations.camera.bancada_cameras tudo

Os clipes saem das gravações da raiz (ERROS.mp4, ERRO_2.mp4) e ficam em
`apps/api/dados/bancada/` — fora do Git: é imagem da casa.
"""

from __future__ import annotations

import argparse
import json
import os
import queue
import statistics
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from fractions import Fraction
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
PASTA_DOS_CLIPES = RAIZ / "apps" / "api" / "dados" / "bancada"
RESULTADOS = RAIZ / "docs" / "teste-performance" / "resultados"

# O que a Yoosee manda: HEVC 1080p a ~15 fps.
FPS_DA_CAMERA = 15
LARGURA, ALTURA = 1920, 1080

# (gravação, início em s, duração em s). Três trechos diferentes, para as
# câmeras simuladas não verem o mesmo quadro ao mesmo tempo.
TRECHOS = (
    ("ERROS.mp4", 0, 90),
    ("ERRO_2.mp4", 0, 90),
    ("ERROS.mp4", 150, 90),
)

AQUECIMENTO_S = 20.0

# Perfis de CPU emulados: processadores lógicos e núcleos físicos.
PERFIS = {
    "maquina": (None, None),  # o i5-13400F inteiro (16 lógicos)
    "i5": (12, 6),  # i5-10400: 6C/12T
    "i3": (8, 4),  # i3-10100: 4C/8T
}


# --- preparar --------------------------------------------------------------


def clipe(indice: int) -> Path:
    return PASTA_DOS_CLIPES / f"camera_{indice % len(TRECHOS)}.hevc"


def preparar() -> None:
    """Recorta o vídeo da câmera das gravações e grava HEVC 1080p a 15 fps."""
    import av
    import cv2

    from .depurar_video import achar_recorte

    PASTA_DOS_CLIPES.mkdir(parents=True, exist_ok=True)
    for indice, (nome, inicio, duracao) in enumerate(TRECHOS):
        origem = RAIZ / nome
        destino = clipe(indice)
        if destino.is_file():
            print(f"já existe: {destino.name}")
            continue
        x, y, w, h = achar_recorte(origem)
        print(f"{nome} [{inicio}s +{duracao}s] recorte {w}x{h} → {destino.name}")

        entrada = av.open(str(origem))
        fluxo = entrada.streams.video[0]
        taxa = float(fluxo.average_rate or 60)
        passo = max(1, round(taxa / FPS_DA_CAMERA))

        saida = av.open(str(destino), "w", format="hevc")
        codificado = saida.add_stream("hevc_nvenc", rate=FPS_DA_CAMERA)
        codificado.width, codificado.height = LARGURA, ALTURA
        codificado.pix_fmt = "yuv420p"
        codificado.bit_rate = 2_500_000
        codificado.gop_size = 30
        codificado.options = {"bf": "0", "preset": "p4"}

        entrada.seek(int(inicio / fluxo.time_base), stream=fluxo)
        contagem = escritos = 0
        for quadro in entrada.decode(fluxo):
            t = float(quadro.pts * fluxo.time_base)
            if t < inicio:
                continue
            if t > inicio + duracao:
                break
            contagem += 1
            if contagem % passo:
                continue
            bgr = quadro.to_ndarray(format="bgr24")[y : y + h, x : x + w]
            bgr = cv2.resize(bgr, (LARGURA, ALTURA), interpolation=cv2.INTER_AREA)
            novo = av.VideoFrame.from_ndarray(bgr, format="bgr24").reformat(format="yuv420p")
            novo.pts = escritos
            novo.time_base = Fraction(1, FPS_DA_CAMERA)
            for pacote in codificado.encode(novo):
                saida.mux(pacote)
            escritos += 1
        for pacote in codificado.encode(None):
            saida.mux(pacote)
        saida.close()
        entrada.close()
        print(f"  {escritos} quadros")


# --- medir -----------------------------------------------------------------


@dataclass
class Camera:
    indice: int
    decodificados: int = 0
    detectados: int = 0
    pessoas: int = 0
    inferencia_ms: list[float] = field(default_factory=list)
    pre_ms: list[float] = field(default_factory=list)
    gpu_ms: list[float] = field(default_factory=list)
    pos_ms: list[float] = field(default_factory=list)
    decodificador: str = ""
    codificador: str = ""
    # Por onde o YOLO rodou: "torch", "openvino em GPU", "openvino em CPU".
    yolo: str = ""
    pronta: threading.Event = field(default_factory=threading.Event)
    erro: str | None = None


class Simulada:
    """Uma câmera: leitor → decode/encode → YOLO, cada um na sua thread."""

    def __init__(
        self,
        indice: int,
        rodando: threading.Event,
        medindo: threading.Event,
        com_yolo: bool = True,
    ) -> None:
        self.camera = Camera(indice)
        self._com_yolo = com_yolo
        self._rodando = rodando
        self._medindo = medindo
        self._fila_de_decode: queue.Queue[bytes] = queue.Queue(maxsize=64)
        self._fila_de_deteccao: queue.Queue = queue.Queue(maxsize=1)

    def iniciar(self) -> list[threading.Thread]:
        threads = [
            threading.Thread(target=self._ler, daemon=True),
            threading.Thread(target=self._decodificar, daemon=True),
        ]
        if self._com_yolo:
            threads.append(threading.Thread(target=self._detectar, daemon=True))
        else:
            # Só o vídeo: quanto custa decodificar e codificar, sem detecção.
            self.camera.pronta.set()
        for thread in threads:
            thread.start()
        return threads

    def _ler(self) -> None:
        """Entrega os pacotes no ritmo da câmera, em laço, como a DLL entregaria."""
        import av

        caminho = clipe(self.camera.indice)
        # Câmeras com o mesmo clipe começam em pontos diferentes.
        pular = (self.camera.indice // len(TRECHOS)) * 17 * FPS_DA_CAMERA
        intervalo = 1 / FPS_DA_CAMERA
        proximo = time.monotonic()
        while self._rodando.is_set():
            with av.open(str(caminho), format="hevc") as arquivo:
                for numero, pacote in enumerate(arquivo.demux(video=0)):
                    if not self._rodando.is_set():
                        return
                    if numero < pular:
                        continue
                    proximo += intervalo
                    espera = proximo - time.monotonic()
                    if espera > 0:
                        time.sleep(espera)
                    try:
                        self._fila_de_decode.put_nowait(bytes(pacote))
                    except queue.Full:
                        pass  # a DLL também descarta quando ninguém consome
            pular = 0

    def _decodificar(self) -> None:
        from .transmissao import (
            FALHAS_PARA_TROCAR_DE_DECODIFICADOR,
            _criar_codificador,
            _criar_decodificador,
            _decodificadores,
        )

        # A fila da ponte para a placa desta máquina (`aceleracao.py`), com a
        # mesma regra de troca: quem falha em todo pacote sem dar um quadro
        # cede a vez ao próximo. `--sem-gpu` deixa só o software na fila.
        candidatos = _decodificadores()
        decodificador, nome = _criar_decodificador(candidatos)
        restantes = candidatos[candidatos.index(nome) + 1 :]
        falhas_seguidas = 0
        algum_quadro = False
        self.camera.decodificador = nome
        codificador = None
        inicio = time.monotonic()
        formato = "nv12"
        while self._rodando.is_set():
            try:
                payload = self._fila_de_decode.get(timeout=0.5)
            except queue.Empty:
                continue
            try:
                quadros = [q for p in decodificador.parse(payload) for q in decodificador.decode(p)]
            except Exception:  # noqa: BLE001 — como na ponte: pacote ruim não derruba
                falhas_seguidas += 1
                if (
                    not algum_quadro
                    and restantes
                    and falhas_seguidas >= FALHAS_PARA_TROCAR_DE_DECODIFICADOR
                ):
                    decodificador, nome = _criar_decodificador(restantes)
                    restantes = restantes[restantes.index(nome) + 1 :]
                    self.camera.decodificador = nome
                    falhas_seguidas = 0
                continue
            falhas_seguidas = 0
            algum_quadro = algum_quadro or bool(quadros)
            for quadro in quadros:
                if quadro.is_corrupt:
                    continue
                if codificador is None:
                    codificador, self.camera.codificador, formato = _criar_codificador(
                        quadro.width, quadro.height
                    )
                if self._medindo.is_set():
                    self.camera.decodificados += 1
                saida = quadro if quadro.format.name == formato else quadro.reformat(format=formato)
                saida.pts = int((time.monotonic() - inicio) * 1000)
                saida.time_base = Fraction(1, 1000)
                list(codificador.encode(saida))
                try:
                    self._fila_de_deteccao.put_nowait(quadro)
                except queue.Full:
                    try:
                        self._fila_de_deteccao.get_nowait()
                    except queue.Empty:
                        pass
                    try:
                        self._fila_de_deteccao.put_nowait(quadro)
                    except queue.Full:
                        pass

    def _detectar(self) -> None:
        from .aceleracao import forma_de_entrada, motor_do_yolo
        from .transmissao import (
            CLASSES_DE_VEICULO,
            CONFIANCA_DO_RASTREADOR,
            PESSOA_COCO,
            RASTREADOR,
            TAMANHO_DE_ENTRADA,
            _pegar_yolo,
        )

        try:
            # O YOLO que a ponte carregaria aqui: torch com CUDA, ou o
            # OpenVINO na placa Intel ou no processador.
            motor, aparelho = motor_do_yolo()
            forma = None
            while motor == "openvino" and forma is None and self._rodando.is_set():
                try:
                    primeiro = self._fila_de_deteccao.get(timeout=0.5)
                except queue.Empty:
                    continue
                forma = forma_de_entrada(primeiro.height, primeiro.width, TAMANHO_DE_ENTRADA)
                primeiro = None
            emprestado, _ = _pegar_yolo(motor, aparelho, forma)
        except Exception as erro:  # noqa: BLE001
            self.camera.erro = str(erro)
            self.camera.pronta.set()
            return
        modelo = emprestado.modelo
        self.camera.yolo = emprestado.motor + (
            f" em {emprestado.aparelho}" if emprestado.aparelho else ""
        )
        classes = [PESSOA_COCO, *CLASSES_DE_VEICULO]
        while self._rodando.is_set():
            try:
                quadro = self._fila_de_deteccao.get(timeout=0.5)
            except queue.Empty:
                continue
            bgr = quadro.to_ndarray(format="bgr24")
            quadro = None
            inicio = time.monotonic()
            resultado = modelo.track(
                bgr,
                persist=True,
                tracker=RASTREADOR,
                classes=classes,
                conf=CONFIANCA_DO_RASTREADOR,
                verbose=False,
                **{"imgsz": TAMANHO_DE_ENTRADA, **emprestado.argumentos},
            )[0]
            gasto = (time.monotonic() - inicio) * 1000
            self.camera.pronta.set()
            if not self._medindo.is_set():
                continue
            self.camera.detectados += 1
            self.camera.inferencia_ms.append(gasto)
            self.camera.pre_ms.append(resultado.speed.get("preprocess") or 0.0)
            self.camera.gpu_ms.append(resultado.speed.get("inference") or 0.0)
            self.camera.pos_ms.append(resultado.speed.get("postprocess") or 0.0)
            caixas = resultado.boxes
            if caixas is not None and len(caixas):
                self.camera.pessoas += int((caixas.cls == PESSOA_COCO).sum())


def _vram_do_processo(pid: int) -> float | None:
    """VRAM deste processo em MB, pelo contador do Windows.

    O `nvidia-smi` não separa por processo no Windows (memória
    como-rodar-o-agente); o contador `GPU Process Memory` separa.
    """
    comando = (
        f"(Get-Counter '\\GPU Process Memory(pid_{pid}_*)\\Local Usage')"
        ".CounterSamples | Measure-Object CookedValue -Sum | % Sum"
    )
    try:
        saida = subprocess.run(
            ["powershell", "-NoProfile", "-Command", comando],
            capture_output=True,
            text=True,
            timeout=15,
            creationflags=subprocess.CREATE_NO_WINDOW,
        ).stdout.strip()
        return round(float(saida.replace(",", ".")) / 2**20, 1)
    except Exception:  # noqa: BLE001 — sem número, campo ausente
        return None


def _placa() -> dict[str, float]:
    saida = subprocess.run(
        [
            "nvidia-smi",
            "--query-gpu=utilization.gpu,utilization.decoder,utilization.encoder,memory.used",
            "--format=csv,noheader,nounits",
        ],
        capture_output=True,
        text=True,
        timeout=5,
        creationflags=subprocess.CREATE_NO_WINDOW,
    ).stdout.strip()
    gpu, dec, enc, usada = (float(v) for v in saida.split(","))
    return {"gpu": gpu, "decoder": dec, "encoder": enc, "vram_total_mb": usada}


def _p(valores: list[float], q: float) -> float | None:
    if not valores:
        return None
    ordenados = sorted(valores)
    return round(ordenados[min(len(ordenados) - 1, int(q * len(ordenados)))], 1)


def medir(cameras: int, segundos: float, perfil: str, com_yolo: bool = True) -> dict:
    import psutil

    logicos, fisicos = PERFIS[perfil]
    processo = psutil.Process()
    if logicos is not None:
        # Antes de importar o torch: ele dimensiona o pool na primeira carga.
        processo.cpu_affinity(list(range(logicos)))
        import cv2
        import torch

        torch.set_num_threads(fisicos)
        cv2.setNumThreads(logicos)
    nucleos = logicos or psutil.cpu_count()

    rodando, medindo = threading.Event(), threading.Event()
    rodando.set()
    simuladas = [Simulada(i, rodando, medindo, com_yolo) for i in range(cameras)]
    for simulada in simuladas:
        simulada.iniciar()

    for simulada in simuladas:
        simulada.camera.pronta.wait(timeout=180)
    time.sleep(AQUECIMENTO_S)

    processo.cpu_percent(None)
    amostras_cpu: list[float] = []
    amostras_placa: list[dict[str, float]] = []
    vram: list[float] = []
    medindo.set()
    inicio = time.monotonic()
    proxima_vram = inicio + 5
    while time.monotonic() - inicio < segundos:
        time.sleep(1)
        amostras_cpu.append(processo.cpu_percent(None))
        try:
            amostras_placa.append(_placa())
        except Exception:  # noqa: BLE001
            pass
        if time.monotonic() >= proxima_vram:
            proxima_vram += 10
            valor = _vram_do_processo(processo.pid)
            if valor is not None:
                vram.append(valor)
    medindo.clear()
    duracao = time.monotonic() - inicio
    ram_mb = processo.memory_info().rss / 2**20
    rodando.clear()

    por_camera = []
    for simulada in simuladas:
        c = simulada.camera
        por_camera.append(
            {
                "camera": c.indice,
                "erro": c.erro,
                "decode": c.decodificador,
                "encode": c.codificador,
                "yolo": c.yolo,
                "fps_video": round(c.decodificados / duracao, 1),
                "fps_yolo": round(c.detectados / duracao, 1),
                "yolo_ms_p50": _p(c.inferencia_ms, 0.5),
                "yolo_ms_p95": _p(c.inferencia_ms, 0.95),
                "pre_ms_p50": _p(c.pre_ms, 0.5),
                "gpu_ms_p50": _p(c.gpu_ms, 0.5),
                "pos_ms_p50": _p(c.pos_ms, 0.5),
                "pessoas_por_deteccao": round(c.pessoas / c.detectados, 2) if c.detectados else 0,
            }
        )

    cpu_media = statistics.mean(amostras_cpu) if amostras_cpu else 0.0

    def media(chave: str) -> float | None:
        valores = [a[chave] for a in amostras_placa]
        return round(statistics.mean(valores), 1) if valores else None

    return {
        "perfil": perfil,
        "cameras": cameras,
        "segundos": round(duracao, 1),
        "nucleos_logicos": nucleos,
        "torch_threads": fisicos,
        # psutil soma os núcleos: 250% = dois núcleos e meio ocupados.
        "cpu_nucleos_ocupados": round(cpu_media / 100, 2),
        "cpu_pct_da_maquina": round(cpu_media / nucleos, 1),
        "ram_mb": round(ram_mb),
        "vram_processo_mb": max(vram) if vram else None,
        "gpu_pct": media("gpu"),
        "decoder_pct": media("decoder"),
        "encoder_pct": media("encoder"),
        "vram_placa_mb": max((a["vram_total_mb"] for a in amostras_placa), default=None),
        "com_yolo": com_yolo,
        "fps_yolo_por_camera": round(statistics.mean(c["fps_yolo"] for c in por_camera), 1),
        "fps_video_por_camera": round(statistics.mean(c["fps_video"] for c in por_camera), 1),
        "por_camera": por_camera,
    }


def tudo(
    maximo: int,
    segundos: float,
    perfis: list[str],
    sem_gpu: bool,
    sem_yolo: bool = False,
    minimo: int = 1,
) -> None:
    """Cada medição num processo novo: afinidade, VRAM e torch limpos."""
    RESULTADOS.mkdir(parents=True, exist_ok=True)
    sufixo = ("-semgpu" if sem_gpu else "") + ("-semyolo" if sem_yolo else "")
    for perfil in perfis:
        for cameras in range(minimo, maximo + 1):
            destino = RESULTADOS / f"cameras-{perfil}{sufixo}-{cameras}.json"
            print(f"== {perfil}{sufixo}, {cameras} câmera(s)", flush=True)
            subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "integrations.camera.bancada_cameras",
                    "medir",
                    "--cameras",
                    str(cameras),
                    "--perfil",
                    perfil,
                    "--segundos",
                    str(segundos),
                    "--saida",
                    str(destino),
                    *(["--sem-gpu"] if sem_gpu else []),
                    *(["--sem-yolo"] if sem_yolo else []),
                ],
                cwd=RAIZ,
                check=False,
            )


def main() -> None:
    os.environ.setdefault("YOLO_VERBOSE", "False")
    analisador = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = analisador.add_subparsers(dest="acao", required=True)
    sub.add_parser("preparar")
    um = sub.add_parser("medir")
    um.add_argument("--cameras", type=int, default=1)
    um.add_argument("--perfil", choices=PERFIS, default="maquina")
    um.add_argument("--segundos", type=float, default=45)
    um.add_argument("--saida", type=Path)
    um.add_argument("--sem-gpu", action="store_true")
    um.add_argument("--sem-yolo", action="store_true")
    todos = sub.add_parser("tudo")
    todos.add_argument("--maximo", type=int, default=5)
    todos.add_argument("--segundos", type=float, default=45)
    todos.add_argument("--perfis", nargs="+", default=list(PERFIS))
    todos.add_argument("--sem-gpu", action="store_true")
    todos.add_argument("--sem-yolo", action="store_true")
    todos.add_argument("--minimo", type=int, default=1)
    argumentos = analisador.parse_args()

    if getattr(argumentos, "sem_gpu", False) and argumentos.acao == "medir":
        # O cliente sem placa: o CUDA não vê dispositivo nenhum, e com ele
        # caem o YOLO (vai para a CPU), o NVDEC e o NVENC — a cadeia de
        # `transmissao.py` desce até o decode e o `libx264` em software.
        os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
        # E nem o Windows acelera: sem isto, o D3D11VA e o Media Foundation
        # ainda usariam a placa que o CUDA deixou de ver.
        os.environ["CAMERA_SEM_PLACA"] = "1"

    if argumentos.acao == "preparar":
        preparar()
    elif argumentos.acao == "medir":
        resultado = medir(
            argumentos.cameras,
            argumentos.segundos,
            argumentos.perfil,
            com_yolo=not argumentos.sem_yolo,
        )
        resultado["sem_gpu"] = argumentos.sem_gpu
        texto = json.dumps(resultado, ensure_ascii=False, indent=2)
        print(texto)
        if argumentos.saida:
            argumentos.saida.write_text(texto, encoding="utf-8")
    else:
        tudo(
            argumentos.maximo,
            argumentos.segundos,
            argumentos.perfis,
            argumentos.sem_gpu,
            argumentos.sem_yolo,
            argumentos.minimo,
        )


if __name__ == "__main__":
    main()
