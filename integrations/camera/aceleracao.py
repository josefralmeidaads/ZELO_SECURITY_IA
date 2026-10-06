"""Que placa a máquina tem, e por onde o vídeo e o YOLO passam nela.

Até 2026-10-06 a ponte só conhecia NVIDIA: tentava o `hevc_cuvid`, e o resto
era o processador. Pedido do Jose nesse dia: o Zelo num **notebook i5 com
Intel Iris**, no perfil só de YOLO. Três coisas mudam com a marca da placa:

- **Decode do HEVC.** NVIDIA: `hevc_cuvid`, como sempre. Qualquer placa do
  Windows — Intel, AMD, NVIDIA —: o decodificador `hevc` com **D3D11VA**, a
  aceleração do próprio Windows. Depois o da marca (`hevc_qsv`, `hevc_amf`) e,
  por último, o processador.
- **Encode do H.264.** O da marca (`h264_nvenc`, `h264_qsv`, `h264_amf`), o
  `h264_mf` (Media Foundation: o codificador de hardware que o driver registra
  no Windows) e, por último, o `libx264`.
- **YOLO.** NVIDIA: o torch com CUDA, como sempre. Placa Intel, com o
  OpenVINO instalado: o OpenVINO nela. Sem nenhuma das duas: o torch no
  processador, como sempre.

**O que foi medido, e onde** (2026-10-06, i5-13400F + RTX 5070 — **sem** vídeo
integrado Intel): D3D11VA decodifica 1080p em 1,7 ms por quadro (5,3 no
processador); o `h264_mf` entrega o 1º pacote no 1º quadro e o IDR pedido sai;
o OpenVINO dá as mesmas 120 caixas do torch em 70 fotos de passagens reais; e
a bancada, com a fila da Intel dita à mão (`CAMERA_PLACAS=intel`) e o OpenVINO
na placa daqui, fechou `hevc_d3d11va → h264_mf` a 15 fps com 15 detecções/s.
O `hevc_qsv`, o `h264_qsv` e o YOLO **numa placa Intel de verdade não foram
provados** — falta o notebook. Por isso nada aqui é caminho único: cada
escolha tem o próximo da fila, e o `.env` desliga qualquer uma.
"""

from __future__ import annotations

import functools
import math
import os
import shutil
import threading
from pathlib import Path

# Os fabricantes de placa pelo id PCI — o que o Windows guarda de cada driver.
_FABRICANTE_DO_ID = {"10DE": "nvidia", "8086": "intel", "1002": "amd", "1022": "amd"}
_CLASSE_DE_VIDEO = (
    r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
)


def ler_fabricantes(ids: list[str]) -> set[str]:
    """`PCI\\VEN_8086&DEV_9A49…` → `{"intel"}`. O que não é PCI (o monitor
    virtual do Parsec, o da área de trabalho remota) não é placa."""
    fabricantes: set[str] = set()
    for id_ in ids:
        marca = id_.upper().partition("VEN_")[2][:4]
        if marca in _FABRICANTE_DO_ID:
            fabricantes.add(_FABRICANTE_DO_ID[marca])
    return fabricantes


def fabricantes_de_placa() -> set[str] | None:
    """As marcas das placas de vídeo desta máquina. `None`: não deu para saber.

    Lido do registro, sem abrir processo: a ponte pergunta isso antes do
    primeiro quadro. O registro guarda também o driver de placa que já saiu da
    máquina — uma marca a mais só custa uma tentativa de decodificador, que a
    ponte já sabe trocar. `CAMERA_SEM_PLACA=1` (a emulação de máquina sem
    placa) responde vazio: nem o Windows acelera.
    """
    if os.environ.get("CAMERA_SEM_PLACA") == "1":
        return set()
    # Dito à mão no `.env` (`CAMERA_PLACAS=intel`): para o registro que mente,
    # e para provar a fila de uma marca numa máquina de outra.
    ditas = os.environ.get("CAMERA_PLACAS", "").strip().lower()
    if ditas:
        return {marca.strip() for marca in ditas.split(",") if marca.strip()} - {"nenhuma"}
    try:
        import winreg
    except ImportError:  # fora do Windows
        return None
    ids: list[str] = []
    try:
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, _CLASSE_DE_VIDEO) as classe:
            for indice in range(winreg.QueryInfoKey(classe)[0]):
                try:
                    with winreg.OpenKey(classe, winreg.EnumKey(classe, indice)) as placa:
                        ids.append(str(winreg.QueryValueEx(placa, "MatchingDeviceId")[0]))
                except OSError:
                    continue
    except OSError:
        return None
    return ler_fabricantes(ids)


# Sem saber a marca, todos na ordem de sempre — com o do Windows antes do
# processador.
_DECODIFICADORES = ("hevc_cuvid", "hevc_d3d11va", "hevc_qsv", "hevc_amf", "hevc")
_CODIFICADORES = ("h264_nvenc", "h264_qsv", "h264_amf", "h264_mf", "libx264")


def ordem_dos_decodificadores(fabricantes: set[str] | None, video_na: str) -> tuple[str, ...]:
    """A fila de decodificadores HEVC para esta máquina.

    Só entram os que a máquina pode ter: sem NVIDIA, o `hevc_cuvid` era criado
    sem erro e falhava em cada pacote, e a ponte gastava 10 pacotes para
    desistir dele (defeito A1, `docs/teste-performance.md`).
    """
    if video_na == "cpu":
        return ("hevc",)
    if fabricantes is None:
        return _DECODIFICADORES
    fila: list[str] = []
    if "nvidia" in fabricantes:
        fila.append("hevc_cuvid")
    if fabricantes:
        fila.append("hevc_d3d11va")
    if "intel" in fabricantes:
        fila.append("hevc_qsv")
    if "amd" in fabricantes:
        fila.append("hevc_amf")
    return (*fila, "hevc")


def ordem_dos_codificadores(fabricantes: set[str] | None, video_na: str) -> tuple[str, ...]:
    """A fila de codificadores H.264 para esta máquina — o da marca primeiro."""
    if video_na == "cpu":
        return ("libx264",)
    if fabricantes is None:
        return _CODIFICADORES
    fila: list[str] = []
    if "nvidia" in fabricantes:
        fila.append("h264_nvenc")
    if "intel" in fabricantes:
        fila.append("h264_qsv")
    if "amd" in fabricantes:
        fila.append("h264_amf")
    if fabricantes:
        fila.append("h264_mf")
    return (*fila, "libx264")


# --- YOLO -------------------------------------------------------------------

# `auto` (CUDA se houver; senão o OpenVINO na placa Intel, se os dois
# existirem; senão o torch no processador), `torch` ou `openvino`. É a saída
# de emergência se o OpenVINO se comportar mal num cliente: troca-se no
# `.env`, sem editar código.
MOTOR = os.environ.get("CAMERA_YOLO_MOTOR", "auto").strip().lower()
# O aparelho do OpenVINO, dito à mão: `GPU`, `GPU.1`, `CPU`. Vazio: a placa
# Intel se houver, senão o processador.
APARELHO = os.environ.get("CAMERA_YOLO_APARELHO", "").strip().upper()


def escolher_aparelho(aparelhos: dict[str, str], pedido: str = "", sem_placa: bool = False) -> str:
    """O aparelho do OpenVINO: `{"CPU": nome, "GPU": nome…}` → `"GPU"` ou `"CPU"`.

    Só a placa **Intel** entra sozinha. O OpenVINO lista como `GPU` qualquer
    placa com OpenCL — nesta máquina, a RTX 5070 —, mas é para a Intel que ele
    é feito; a NVIDIA tem o CUDA, que é o caminho medido.
    """
    if pedido and pedido in aparelhos:
        return pedido
    if not sem_placa:
        for nome, descricao in aparelhos.items():
            if nome.startswith("GPU") and "intel" in descricao.lower():
                return nome
    return "CPU"


@functools.cache
def motor_do_yolo() -> tuple[str, str | None]:
    """`("torch", None)` ou `("openvino", aparelho)` — o que roda o YOLO aqui.

    Perguntado uma vez por execução: a placa não muda com a ponte no ar.
    """
    if MOTOR == "torch":
        return "torch", None
    if MOTOR != "openvino":
        try:
            import torch

            if torch.cuda.is_available():
                return "torch", None
        except Exception:  # noqa: BLE001 — sem torch, segue para o OpenVINO
            pass
        # Presa a alguns processadores (a emulação de i3/i5), o OpenVINO ficou
        # mais lento que o torch: 187 ms contra 108 em 8 lógicos (2026-10-06).
        if int(os.environ.get("CAMERA_NUCLEOS", "0") or 0) > 0:
            return "torch", None
    try:
        import openvino

        nucleo = openvino.Core()
        aparelhos = {
            nome: str(nucleo.get_property(nome, "FULL_DEVICE_NAME"))
            for nome in nucleo.available_devices
        }
    except Exception:  # noqa: BLE001 — OpenVINO não instalado: o torch de sempre
        return "torch", None
    aparelho = escolher_aparelho(aparelhos, APARELHO, os.environ.get("CAMERA_SEM_PLACA") == "1")
    # Sem placa Intel, o OpenVINO só entra pedido: no processador ele não
    # rende mais por núcleo que o torch (bancada de 2026-10-06, 1 câmera sem
    # placa: 8,1 detecções/s com 12,2 núcleos, contra 7,2/s com 8,2) e não
    # obedece ao teto de threads do perfil.
    if aparelho == "CPU" and MOTOR != "openvino":
        return "torch", None
    return "openvino", aparelho


def ligar_cache_do_openvino(pasta: Path) -> None:
    """Guarda em disco o modelo já compilado para a placa — uma vez por processo.

    O OpenVINO compila o modelo para a placa Intel na primeira inferência, e
    no notebook i5 com Iris isso levou **40 s** com o Zelo no ar (2026-10-06):
    o painel mostrava o vídeo e a detecção só aparecia quase um minuto depois,
    a cada vez que a ponte subia. Lido do cache, 3 s.

    O ultralytics cria o próprio `openvino.Core` sem dar como passar o
    `CACHE_DIR`; a classe trocada no módulo é o jeito de ele levar a
    propriedade sem editar a biblioteca. O cache é por modelo, aparelho e
    driver: driver novo compila de novo, sozinho.
    """
    import openvino

    if getattr(openvino.Core, "_zelo_cache", None) is not None:
        return
    pasta.mkdir(parents=True, exist_ok=True)
    original = openvino.Core

    class CoreComCache(original):  # type: ignore[misc, valid-type]
        _zelo_cache = str(pasta)

        def __init__(self, *args, **kwargs) -> None:  # noqa: ANN002, ANN003
            super().__init__(*args, **kwargs)
            try:
                self.set_property({"CACHE_DIR": self._zelo_cache})
            except Exception as erro:  # noqa: BLE001 — sem cache, compila como antes
                print(f"[camera] cache do OpenVINO indisponível: {erro}")

    openvino.Core = CoreComCache


def forma_de_entrada(altura: int, largura: int, tamanho: int, passo: int = 32) -> tuple[int, int]:
    """A forma (altura, largura) em que o YOLO vê esta imagem.

    A mesma conta do ultralytics com o modelo `.pt`: o lado maior vira
    `tamanho` e os dois sobem ao múltiplo de 32. 1280x720 a 960 → 544x960.
    O modelo do OpenVINO é exportado **nessa forma**: fixa, a placa rodou a
    43 ms; dinâmica, a 77 (2026-10-06).
    """
    escala = tamanho / max(altura, largura)
    return (
        int(math.ceil(round(altura * escala) / passo) * passo),
        int(math.ceil(round(largura * escala) / passo) * passo),
    )


_TRAVA_DA_EXPORTACAO = threading.Lock()


def modelo_openvino(pesos: Path, forma: tuple[int, int]) -> Path:
    """A pasta do modelo exportado para esta forma — exporta se ainda não há.

    Fica ao lado dos pesos (`modelos/`, fora do Git), uma pasta por forma: a
    câmera 16:9 e a de duas lentes não dividem o mesmo modelo. A exportação
    leva ~2 s e acontece uma vez por forma, na primeira vez que uma câmera
    daquele formato abre.
    """
    nome = f"{pesos.stem}_{forma[0]}x{forma[1]}"
    pasta = pesos.with_name(f"{nome}_openvino_model")
    with _TRAVA_DA_EXPORTACAO:
        if (pasta / f"{nome}.xml").is_file():
            return pasta
        from ultralytics import YOLO

        # O ultralytics dá à pasta o nome do arquivo de pesos: uma cópia com a
        # forma no nome, que sai depois.
        copia = pesos.with_name(f"{nome}.pt")
        shutil.copyfile(pesos, copia)
        try:
            print(f"[camera] exportando o YOLO para o OpenVINO em {forma[0]}x{forma[1]}…")
            YOLO(str(copia)).export(format="openvino", imgsz=list(forma), verbose=False)
        finally:
            copia.unlink(missing_ok=True)
    return pasta
