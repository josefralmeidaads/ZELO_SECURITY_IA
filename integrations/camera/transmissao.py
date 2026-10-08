"""Câmera ao vivo: DLL → NVDEC → NVENC para o painel, e YOLO ao lado.

Mesma arquitetura de threads do SAFE_HOUSE (`live_video_stream.py`), sem nada
do que não é assistir e reconhecer pessoa — sem coletor, histórico de eventos,
segunda opinião, domínio visual, áudio, MJPEG nem MediaMTX:

    leitura (DLL) ──fila──► decode NVDEC ──► encode NVENC ──► espectadores
                                   └──fila de 1──► YOLO (só pessoa)

**Cada etapa na sua thread, e as filas descartam o mais antigo.** As três
regras vieram de defeitos medidos lá:

1. A leitura da DLL nunca espera ninguém. Consumidor lento faz o SDK descartar
   dado, e isso quebra a cadeia de referência do HEVC (§4l/§4t do MASTER_PLAN).
2. A detecção nunca segura o vídeo. Perder um quadro de detecção é invisível;
   atrasar o vídeo, não.
3. Nada que possa bloquear mora na thread de decode — nem a entrega ao
   espectador, que é uma fila curta e não uma escrita em socket.

**Hardware nas duas pontas.** O HEVC entra por `hevc_cuvid` (NVDEC): no
SAFE_HOUSE isso levou o decode de ~5% de sucesso em software para 99%+ contra
a mesma perda de rede. O H.264 sai por `h264_nvenc`, **dentro do processo**,
pelo PyAV — sem o subprocesso do ffmpeg e sem MediaMTX. O que pesou contra o
PyAV lá foi o muxer de RTSP; aqui não há muxer, só pacotes crus. O navegador
decodifica com WebCodecs, também em hardware.
"""

from __future__ import annotations

import base64
import contextlib
import gc
import os
import queue
import re
import threading
import time
import traceback
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from fractions import Fraction
from pathlib import Path

import av
from av.codec.context import Flags
from av.video.frame import PictureType

from . import protocolo
from .protocolo import (
    Chegada,
    EscolhaDoRosto,
    EsperaDaFoto,
    FimDoSeguir,
    Identidade,
    Pessoa,
    Saida,
    ZONA_DA_PORTA_PADRAO,
    Seguidor,
    VigiaDaPorta,
    VigiaDePessoa,
    coberta,
    herdar_identidade,
    ler_zona,
    encosta,
    pessoa_inteira,
    qualidade_da_foto,
    separar_adts,
)
from .aceleracao import (
    fabricantes_de_placa,
    forma_de_entrada,
    ligar_cache_do_openvino,
    modelo_openvino,
    motor_do_yolo,
    ordem_dos_codificadores,
    ordem_dos_decodificadores,
)
from .ancora import AncoraDaZona
from .veiculo import (
    CLASSES_DE_VEICULO,
    TIPO_DA_CLASSE,
    LeitorDePlacas,
    PassagemDeVeiculo,
    VigiaDeRelance,
    VigiaDeVeiculos,
    ampliar_placa,
    iou,
    ampliar_veiculo,
    cor_do_veiculo,
    rotulo_do_veiculo,
)
from .desempenho import (
    AgendaDeDeteccao,
    RitmoDoVideo,
    decodificadores_para,
    eh_partida,
    fps_valido,
    ligado,
    numero,
    tamanho_da_deteccao,
    url_do_substream,
)
from .fonte_rtsp import CanalRtsp
from .objetos_parados import FiltroDeVeiculoParado
from .sessao_yoosee import CanalDeVideo, Credencial, eh_video, tipo_nal_hevc

PASTA = Path(__file__).resolve().parent

# Com ela, o vídeo vem por RTSP (`fonte_rtsp.py`) e a DLL da Yoosee fica de
# fora — é o caminho de qualquer câmera IP. Ex.: rtsp://admin:<senha>@IP:554/onvif1
# (a senha vai com os caracteres especiais escapados: `@` vira `%40`).
RTSP_URL = os.environ.get("CAMERA_RTSP_URL", "")

# A miniatura de referência de cada zona (`ancora.py`): é ela que diz se a
# câmera está na posição em que a zona foi desenhada. Dentro de `dados/` da
# API — fora do Git, é imagem da casa.
PASTA_DE_ZONAS = Path(
    os.environ.get(
        "CAMERA_ZONAS", str(PASTA.parents[1] / "apps" / "api" / "dados" / "camera" / "zonas")
    )
)

# Quanto esperar a câmera assentar antes de tirar a referência que faltar.
ASSENTAR_S = 3.0
# A cada quanto a posição é conferida — barato (320x180), mas não por quadro.
INTERVALO_DA_ANCORA_S = 0.5
# Rever o rosto no meio da passagem (`_rever_rostos`): uma olhada por segundo,
# ~20 ms de CPU, e no máximo três rostos mandados por trilha.
INTERVALO_DE_REVISTA_S = 1.0
REVISTAS_POR_TRILHA = 10
# Sem rosto de frente, a roupa: até três olhadas por trilha sem nome nenhum.
ROUPAS_POR_TRILHA = 3

# O cadastro da tela Biometria (`coletar`): uma olhada a cada 0,35 s na pessoa
# mais perto. Rosto só a partir de 0,5 de qualidade — o mesmo piso de aprender
# sozinho —, e amostras parecidas demais com uma já coletada não contam: o que
# se quer é o mesmo rosto em ângulos e luzes diferentes, e a roupa de frente,
# de lado e de costas.
INTERVALO_DA_COLETA_S = 0.35
ROSTOS_NA_COLETA = 15
ROUPAS_NA_COLETA = 12
QUALIDADE_DA_COLETA = 0.5

# A foto do mosaico do console do `essencial` (spec E5): o último quadro da
# detecção, reduzido a esta largura, em JPEG. Quadro mais velho que isto não
# vale (a detecção parou): o console mostra "sem imagem" em vez de uma cena
# antiga como se fosse de agora.
LARGURA_DA_MINIATURA = 640
QUALIDADE_DA_MINIATURA = 70
MINIATURA_VALE_S = 15.0
ROSTO_PARECIDO = 0.9
ROUPA_PARECIDA = 0.93

# Uma linha de métricas por câmera a cada tanto no registro do `pnpm dev`
# (`docs/performance/auditoria-notebook.md`). Zero desliga.
INTERVALO_DAS_METRICAS_S = float(os.environ.get("CAMERA_METRICAS_S", "10") or 0)


class _Metricas:
    """Quanto cada etapa da thread de detecção custou — resumido, nunca por quadro.

    Auditoria de 2026-10-07 no notebook i5/Iris: o painel dizia 1.688 ms e
    1 detecção/s, mas só mostrava o `track`. O laço é serial — o rosto, a
    âncora e as vigias somam ao YOLO —, e sem saber quanto cada um leva não
    dá para escolher o que tirar dele. Só a thread de detecção escreve aqui.
    """

    def __init__(self) -> None:
        self._inicio = time.monotonic()
        self._etapas: dict[str, list[float]] = {}

    def anotar(self, etapa: str, inicio: float) -> float:
        """Anota o tempo desde `inicio` e devolve o agora, para encadear."""
        agora = time.perf_counter()
        self._etapas.setdefault(etapa, []).append((agora - inicio) * 1000)
        return agora

    def linha(self, camera: str) -> str | None:
        """A linha do período, se ele venceu — e começa outro."""
        decorrido = time.monotonic() - self._inicio
        if INTERVALO_DAS_METRICAS_S <= 0 or decorrido < INTERVALO_DAS_METRICAS_S:
            return None
        etapas, self._etapas, self._inicio = self._etapas, {}, time.monotonic()
        if not etapas:
            return None

        def resumo(valores: list[float]) -> str:
            ordenados = sorted(valores)
            p90 = ordenados[min(len(ordenados) - 1, int(0.9 * len(ordenados)))]
            return f"{ordenados[len(ordenados) // 2]:.0f}/{p90:.0f}"

        deteccoes = len(etapas.get("track", []))
        partes = [f"{deteccoes / decorrido:.1f} det/s"]
        for nome, valores in etapas.items():
            # Etapas raras (o rosto, a foto) mostram também quantas vezes.
            vezes = f" ×{len(valores)}" if len(valores) != deteccoes else ""
            partes.append(f"{nome} {resumo(valores)}ms{vezes}")
        try:
            import psutil

            partes.append(f"RAM livre {psutil.virtual_memory().available / 2**20:.0f} MB")
        except Exception:  # noqa: BLE001 — sem psutil, só não diz
            pass
        return f"[camera] métricas {camera}: " + " · ".join(partes) + " (p50/p90)"


@dataclass(slots=True)
class _Coleta:
    ate: float
    ultima: float = 0.0
    rostos: list = field(default_factory=list)
    roupas: list = field(default_factory=list)

# O modelo que o SAFE_HOUSE mediu como o certo para esta câmera: `yolo26s`
# genérico (COCO). Lá, 22 fine-tunings no quintal ficaram **piores** que ele, e
# o `yolo11n` inventou 11 carros em cena vazia onde o `26s` inventou zero.
MODELO = os.environ.get("CAMERA_YOLO_MODELO", str(PASTA / "modelos" / "yolo26s.pt"))

# 960 é o teto medido lá: a 640 aparecia `pessoa` em cima de planta; acima de
# 960 o `26s` (treinado a 640) começa a perder gente por escala.
TAMANHO_DE_ENTRADA = int(os.environ.get("CAMERA_YOLO_IMGSZ", "960"))

# --- Perfil da máquina (2026-10-03, `docs/teste-performance.md`) ----------
# Quem define é o `infra/dev.mjs`, pelo perfil escolhido no painel. Ausentes,
# tudo como sempre foi: vídeo na placa se houver, YOLO a cada quadro.

# Onde o vídeo é decodificado e codificado: `auto` (placa se houver), `gpu`
# (o mesmo, dito com todas as letras) ou `cpu` (só software).
VIDEO_NA = os.environ.get("CAMERA_VIDEO", "auto").strip().lower()

# Teto de detecções por segundo **somando as câmeras**. Sem placa, o YOLO
# tomava 96% da CPU (bancada); o teto deixa a API, a voz e o Windows
# respirarem. Dividido igualmente entre as câmeras que estão detectando.
DETECCOES_TOTAIS = float(os.environ.get("CAMERA_DETECCOES_TOTAIS", "0") or 0)

# Threads do torch para o YOLO na CPU. Vazio: o padrão dele (todos os núcleos).
THREADS_DO_YOLO = int(os.environ.get("CAMERA_YOLO_THREADS", "0") or 0)

# Rosto, roupa e placa. `desligado` no perfil `essencial` (2026-10-07, o
# notebook i5-1235U com Iris e 8 GB): os modelos nem carregam — ~280 MB a
# menos por câmera — e a thread do YOLO não para 0,5–2,4 s por análise. A
# foto continua saindo, só informativa; campainha e invasão iguais.
RECONHECIMENTO = os.environ.get("CAMERA_RECONHECIMENTO", "ligado").strip().lower() != "desligado"

# --- Branch aux (2026-10-07): tudo desligado por padrão ----------------------
# `desempenho.py` tem a tabela das variáveis; `docs/performance/aux-otimizacoes.md`,
# como ligar, medir e voltar atrás.

# O teto global dividido pela atividade de cada câmera, e não por igual.
DETECCAO_ADAPTATIVA = ligado("CAMERA_DETECCAO_ADAPTATIVA")
# Um YOLO por forma de imagem para todas as câmeras; cada uma com o próprio
# rastreador. Economiza a cópia do modelo compilado por câmera (8 GB, e a
# Iris sem memória própria) e serializa a inferência numa trava.
YOLO_COMPARTILHADO = ligado("CAMERA_YOLO_COMPARTILHADO")
# Quadros/s do vídeo para quem assiste; 0 = todos. O painel muda por câmera.
FPS_DO_VIDEO = fps_valido(int(numero("CAMERA_VIDEO_FPS", 0))) or 0
# A detecção pelo vídeo secundário do DVR. Só sem reconhecimento (o
# `essencial`): rosto e placa precisam do principal.
DETECCAO_PELO_SUBSTREAM = ligado("CAMERA_DETECCAO_SUBSTREAM") and not RECONHECIMENTO
# Veículo que nunca andou não vira passagem (a caixa da Garagem, 2026-10-07).
VEICULO_EXIGE_MOVIMENTO = ligado("CAMERA_VEICULO_EXIGE_MOVIMENTO")
# Câmera fechada não ocupa memória (spec E4, 2026-10-08): o YOLO que ficou sem
# câmera há este tanto de segundos sai da memória. 0 ou vazio: fica na reserva
# até a ponte fechar, como sempre foi.
RESERVA_S = numero("CAMERA_YOLO_RESERVA_S", 0)
# O YOLO do torch (CUDA) só é solto com esta ligada: a coleta dele, com outra
# câmera ao vivo, derrubou a ponte em 2026-10-03. Ligar só depois das 50
# aberturas no PC com a RTX (`docs/essencial/specs/E4-cameras-fechadas.md`).
RESERVA_SOLTA_TORCH = ligado("CAMERA_YOLO_RESERVA_TORCH")
# O quadro convertido direto no tamanho em que o YOLO o vê (E3.2): 640x360 em
# vez de 1280x720. A foto continua cheia (`_cheio`). Só sem reconhecimento —
# rosto e placa recortam do quadro cheio.
DETECCAO_NO_TAMANHO_DO_MODELO = (
    ligado("CAMERA_DETECCAO_NO_TAMANHO_DO_MODELO") and not RECONHECIMENTO
)
# Threads do torch **por cima do perfil** (o perfil grava `CAMERA_YOLO_THREADS`
# e ganha do `.env`). No notebook o perfil manda 5 — metade das 12 menos 1 —,
# pensando no YOLO no processador. Com o YOLO no OpenVINO, o torch só faz contas
# pequenas do pré e do pós-processamento, e o pool dele pode ficar girando à
# espera de trabalho entre uma detecção e outra (hipótese H1 do
# `docs/essencial/BRIEFING.md`: uma câmera ocupou 9,1 núcleos na bancada).
# 0 = o do perfil, como sempre. O teste de sábado (2026-10-10) usa 1.
TORCH_THREADS = int(numero("CAMERA_TORCH_THREADS", 0))

# Exceções seguidas, sem nenhum quadro ainda, para desistir de um
# decodificador. Sem NVIDIA, o `hevc_cuvid` é criado sem erro e só falha ao
# abrir, no primeiro pacote — e falha em todos. Medido também no `hevc_qsv` e
# no `hevc_amf` sem o hardware deles: exceção a cada pacote.
FALHAS_PARA_TROCAR_DE_DECODIFICADOR = 10
# Pacotes guardados desde o último VPS, para o decodificador seguinte começar
# sem esperar outro. Teto para a memória não crescer se o VPS sumir.
GUARDADOS_ATE_O_PRIMEIRO_QUADRO = 300

# As câmeras com YOLO carregado, para dividir o teto entre elas.
_DETECTANDO: set[object] = set()
_TRAVA_DO_TETO = threading.Lock()


# A divisão do teto pela atividade (`CAMERA_DETECCAO_ADAPTATIVA`).
_AGENDA = AgendaDeDeteccao.do_ambiente(DETECCOES_TOTAIS)


def _intervalo_de_deteccao(camera: object | None = None) -> float:
    """Segundos entre duas detecções de uma câmera. 0 = sem teto."""
    if DETECCOES_TOTAIS <= 0:
        return 0.0
    with _TRAVA_DO_TETO:
        # Só as que detectam de fato: a câmera aberta só com o vídeo (o
        # mosaico) não tira detecção das outras.
        detectando = [
            outra
            for outra in _DETECTANDO
            if getattr(outra, "_vigiar_pessoas", True)
            or getattr(outra, "_vigiar_veiculos", True)
        ]
        if DETECCAO_ADAPTATIVA and camera is not None:
            return _AGENDA.intervalo(camera, detectando, time.monotonic())
        return max(1, len(detectando)) / DETECCOES_TOTAIS


class _YoloEmprestado:
    """Um YOLO carregado, que passa de uma câmera fechada para a próxima.

    **O modelo nunca vira lixo.** Medido em 2026-10-03: o que uma sessão
    parada deixa para a coleta cíclica do Python é só o YOLO — 192 parâmetros
    do torch na placa. E era nessa coleta que a ponte morria, com a outra
    câmera ao vivo: no `gc.collect()` do `parar` (19:10) e na coleta automática
    durante o carregamento do YOLO seguinte (19:08), as duas em
    `ponte-crash.log` — a "conexão cai ao trocar de câmera" do Jose.

    Devolvido à reserva em vez de solto, não há o que coletar; e a câmera
    reabre sem recarregar o modelo. O custo é a VRAM dele (~600 MB) ficar
    ocupada entre uma abertura e outra.
    """

    def __init__(
        self,
        motor: str = "torch",
        aparelho: str | None = None,
        forma: tuple[int, int] | None = None,
    ) -> None:
        from ultralytics import YOLO  # importa torch: segundos, só aqui

        # Compartilhado (`CAMERA_YOLO_COMPARTILHADO`): uma inferência por vez,
        # e quantas câmeras o usam agora.
        self.trava = threading.Lock()
        self.dividido = False
        self.usuarios = 0
        # Quando ficou sem câmera (`_devolver_yolo`); `None` enquanto alguma o
        # usa. É por ele que a reserva sabe o que soltar (`RESERVA_S`).
        self.devolvido_em: float | None = None
        # `torch` é o de sempre (CUDA, ou o processador). `openvino` é o da
        # máquina sem NVIDIA (`aceleracao.py`): o modelo exportado na forma da
        # imagem desta câmera, rodando em `aparelho` — a placa Intel ou o
        # processador.
        self.motor = motor
        self.aparelho = aparelho
        self.forma = forma
        # O que o `track` leva a mais. No torch, nada: tudo como sempre.
        self.argumentos: dict[str, object] = {}
        if motor == "openvino" and forma is not None:
            ligar_cache_do_openvino(Path(MODELO).with_name("cache_openvino"))
            self.modelo = YOLO(str(modelo_openvino(Path(MODELO), forma)), task="detect")
            self.argumentos = {
                "imgsz": list(forma),
                "device": f"intel:{(aparelho or 'CPU').lower()}",
            }
        else:
            self.modelo = YOLO(MODELO)
        self.dono: Transmissao | None = None
        # Antes do primeiro `track`: o ultralytics pendura o rastreador no
        # mesmo evento, depois, e os ganchos correm na ordem — este vê o
        # resultado cru, e o rastreador recebe o que sempre recebeu.
        self.modelo.add_callback("on_predict_postprocess_end", self._antes_do_rastreador)
        if self.argumentos:
            # O OpenVINO compila o modelo para o aparelho na primeira
            # inferência (~4 s na placa). Feita aqui, com uma imagem preta: se
            # o aparelho não serve, a falha aparece agora — e não como "a
            # detecção falhou" em cada quadro, para sempre.
            #
            # **Uma câmera por vez.** Duas compilando juntas na Iris, gravando
            # o mesmo cache, derrubaram a ponte com access violation dentro do
            # `compile_model` (2026-10-06). Em fila, a segunda lê o cache que a
            # primeira acabou de gravar e sobe em segundos.
            import numpy as np

            with _TRAVA_DA_COMPILACAO:
                self.modelo.predict(
                    np.zeros((forma[0], forma[1], 3), dtype=np.uint8),
                    verbose=False,
                    **self.argumentos,
                )

    def _antes_do_rastreador(self, preditor) -> None:  # noqa: ANN001
        dono = self.dono
        if dono is not None:
            dono._antes_do_rastreador(preditor)  # noqa: SLF001 — a câmera da vez

    def limpar(self) -> None:
        """Esquece as trilhas da câmera que fechou — a próxima começa sem elas.

        Não é o `reset()` do rastreador: ele zera o contador de ids **do
        processo**, e a câmera que segue ao vivo passaria a repetir ids.
        """
        self.dono = None
        preditor = getattr(self.modelo, "predictor", None)
        for rastreador in getattr(preditor, "trackers", None) or []:
            rastreador.tracked_stracks = []
            rastreador.lost_stracks = []
            rastreador.removed_stracks = []
            rastreador.frame_id = 0
            rastreador.kalman_filter = rastreador.get_kalmanfilter()
            compensador = getattr(rastreador, "gmc", None)
            if compensador is not None:
                compensador.reset_params()

    def soltar(self) -> None:
        """Desfaz o que prende o modelo, para ele sair da memória agora.

        O modelo e o gancho `_antes_do_rastreador` formam um ciclo (modelo →
        ganchos → este objeto → modelo): sem desfazê-lo, só a coleta cíclica o
        solta, na hora em que ela quiser — que foi o que derrubou a ponte em
        2026-10-03. Chamado por `_soltar_reserva_vencida`, sob a trava da
        compilação e com a coleta automática desligada.
        """
        self.dono = None
        modelo = getattr(self, "modelo", None)
        self.modelo = None
        if modelo is None:
            return
        try:
            ganchos = modelo.callbacks.get("on_predict_postprocess_end", [])
            modelo.callbacks["on_predict_postprocess_end"] = [
                gancho for gancho in ganchos if getattr(gancho, "__self__", None) is not self
            ]
        except Exception:  # noqa: BLE001 — soltar nunca derruba
            pass
        preditor = getattr(modelo, "predictor", None)
        if preditor is not None:
            # O backend (o modelo compilado do OpenVINO, ou os pesos do torch)
            # e os rastreadores moram no preditor.
            for nome in ("trackers", "model", "results", "batch"):
                try:
                    setattr(preditor, nome, None)
                except Exception:  # noqa: BLE001
                    pass
            try:
                modelo.predictor = None
            except Exception:  # noqa: BLE001
                pass


_RESERVA_DE_YOLOS: list[_YoloEmprestado] = []
_TRAVA_DA_RESERVA = threading.Lock()
# A compilação do OpenVINO na placa, uma de cada vez (ver `_YoloEmprestado`).
_TRAVA_DA_COMPILACAO = threading.Lock()
# Com a reserva com prazo (E4): a carga inteira de um YOLO (o `YOLO(...)`, o
# modelo do OpenVINO, a compilação) e a soltura dos vencidos nunca correm
# juntas — a coleta da soltura no meio da carga de outra câmera é o cenário
# que derrubou a ponte em 2026-10-03. Sem prazo, as cargas seguem em paralelo,
# como sempre. Ordem fixa: esta antes da `_TRAVA_DA_COMPILACAO`.
_TRAVA_DA_CARGA = threading.Lock()


def _trava_da_carga() -> contextlib.AbstractContextManager[object]:
    return _TRAVA_DA_CARGA if RESERVA_S > 0 else contextlib.nullcontext()


# Os aparelhos em que o OpenVINO não subiu nesta execução: não se tenta de
# novo a cada câmera que abre. Com `torch` aqui dentro, o OpenVINO inteiro
# ficou de fora e o YOLO é o torch de sempre.
_OPENVINO_NAO_SUBIU: set[str] = set()


# Os YOLOs compartilhados, um por (motor, forma). Ficam residentes, como os da
# reserva: nunca viram lixo (ver `_YoloEmprestado`).
_DIVIDIDOS: dict[tuple[str, tuple[int, int] | None], _YoloEmprestado] = {}
_TRAVA_DOS_DIVIDIDOS = threading.Lock()


def _pegar_yolo(
    motor: str = "torch",
    aparelho: str | None = None,
    forma: tuple[int, int] | None = None,
) -> tuple[_YoloEmprestado, bool]:
    """Um YOLO para esta câmera. O segundo valor: já estava carregado."""
    if YOLO_COMPARTILHADO:
        return _pegar_yolo_dividido(motor, aparelho, forma)
    return _pegar_yolo_proprio(motor, aparelho, forma)


def _pegar_yolo_dividido(
    motor: str, aparelho: str | None, forma: tuple[int, int] | None
) -> tuple[_YoloEmprestado, bool]:
    """O YOLO de todas as câmeras com esta forma de imagem.

    A trava fica presa durante a carga: a segunda câmera espera a primeira
    compilar e recebe o mesmo modelo, em vez de compilar outro igual.
    """
    with _TRAVA_DOS_DIVIDIDOS:
        if "torch" in _OPENVINO_NAO_SUBIU:
            motor, aparelho, forma = "torch", None, None
        pedido = (motor, forma)
        emprestado = _DIVIDIDOS.get(pedido)
        if emprestado is not None:
            emprestado.usuarios += 1
            emprestado.devolvido_em = None
            return emprestado, True
        emprestado, da_reserva = _pegar_yolo_proprio(motor, aparelho, forma)
        emprestado.dividido = True
        emprestado.usuarios = 1
        # Pela forma pedida e pela que subiu: sem OpenVINO, cai no torch.
        _DIVIDIDOS[pedido] = emprestado
        _DIVIDIDOS[(emprestado.motor, emprestado.forma)] = emprestado
        print(
            f"[camera] YOLO compartilhado entre as câmeras ({emprestado.motor}"
            + (f", {forma[0]}x{forma[1]}" if forma else "")
            + ")"
        )
        return emprestado, da_reserva


def _pegar_yolo_proprio(
    motor: str = "torch",
    aparelho: str | None = None,
    forma: tuple[int, int] | None = None,
) -> tuple[_YoloEmprestado, bool]:
    """Um YOLO da reserva, ou um novo. O segundo valor: veio da reserva.

    O da reserva tem de ser do mesmo motor e da mesma forma de imagem — o
    modelo do OpenVINO é exportado para uma forma só. Sem o OpenVINO subir no
    aparelho escolhido, tenta o processador; sem ele também, o torch.
    """
    if "torch" in _OPENVINO_NAO_SUBIU:
        motor, aparelho, forma = "torch", None, None
    with _TRAVA_DA_RESERVA:
        for indice, guardado in enumerate(_RESERVA_DE_YOLOS):
            if (guardado.motor, guardado.forma) == (motor, forma):
                guardado.devolvido_em = None
                return _RESERVA_DE_YOLOS.pop(indice), True
    with _trava_da_carga():
        if motor == "openvino":
            for tentativa in dict.fromkeys((aparelho or "CPU", "CPU")):
                if tentativa in _OPENVINO_NAO_SUBIU:
                    continue
                try:
                    return _YoloEmprestado("openvino", tentativa, forma), False
                except Exception as erro:  # noqa: BLE001 — o próximo da fila
                    _OPENVINO_NAO_SUBIU.add(tentativa)
                    print(f"[camera] o YOLO pelo OpenVINO não subiu em {tentativa}: {erro}")
            _OPENVINO_NAO_SUBIU.add("torch")
            print("[camera] sem OpenVINO: o YOLO segue pelo torch")
        return _YoloEmprestado(), False


def _devolver_yolo(emprestado: _YoloEmprestado) -> None:
    if emprestado.dividido:
        # As trilhas são de cada câmera (`Transmissao._trilhas`): não há o que
        # limpar no modelo. Ele fica para a próxima.
        with _TRAVA_DOS_DIVIDIDOS:
            emprestado.usuarios = max(0, emprestado.usuarios - 1)
            if emprestado.usuarios == 0:
                emprestado.devolvido_em = time.monotonic()
        _garantir_vigia_da_reserva()
        return
    emprestado.limpar()
    with _TRAVA_DA_RESERVA:
        emprestado.devolvido_em = time.monotonic()
        _RESERVA_DE_YOLOS.append(emprestado)
    _garantir_vigia_da_reserva()


def _pode_soltar(emprestado: _YoloEmprestado) -> bool:
    """O do OpenVINO sempre; o do torch só com `CAMERA_YOLO_RESERVA_TORCH`."""
    return emprestado.motor == "openvino" or RESERVA_SOLTA_TORCH


def _memoria_do_processo_mb() -> float | None:
    try:
        import psutil

        return psutil.Process().memory_info().rss / 2**20
    except Exception:  # noqa: BLE001 — sem psutil, só não diz
        return None


def _soltar_reserva_vencida(agora: float | None = None) -> int:
    """Solta os YOLOs sem câmera há `RESERVA_S` segundos. Devolve quantos.

    **Como** soltar é o que importa (spec E4): o que solta sai das listas sob
    as travas delas; depois, **sob as travas da carga e da compilação** —
    nenhuma câmera carregando ou compilando ao mesmo tempo —, com a coleta automática
    desligada, cada modelo desfaz as próprias referências e uma coleta
    explícita leva o resto ali mesmo, e não no meio da carga de outra câmera.
    """
    if RESERVA_S <= 0:
        return 0
    agora = time.monotonic() if agora is None else agora

    def venceu(emprestado: _YoloEmprestado) -> bool:
        return (
            emprestado.devolvido_em is not None
            and agora - emprestado.devolvido_em >= RESERVA_S
            and _pode_soltar(emprestado)
        )

    with _TRAVA_DA_RESERVA:
        vencidos = [emprestado for emprestado in _RESERVA_DE_YOLOS if venceu(emprestado)]
        _RESERVA_DE_YOLOS[:] = [
            emprestado for emprestado in _RESERVA_DE_YOLOS if not venceu(emprestado)
        ]
    with _TRAVA_DOS_DIVIDIDOS:
        chaves = [
            chave
            for chave, emprestado in _DIVIDIDOS.items()
            if emprestado.usuarios == 0 and venceu(emprestado)
        ]
        for chave in chaves:
            sem_dono = _DIVIDIDOS.pop(chave)
            if not any(sem_dono is outro for outro in vencidos):
                vencidos.append(sem_dono)
        sem_dono = None
    if not vencidos:
        return 0

    quantos = len(vencidos)
    antes = _memoria_do_processo_mb()
    with _TRAVA_DA_CARGA, _TRAVA_DA_COMPILACAO:
        coletor_ligado = gc.isenabled()
        gc.disable()
        try:
            while vencidos:
                vencidos.pop().soltar()
            gc.collect()
        finally:
            if coletor_ligado:
                gc.enable()
        _soltar_gpu()
    depois = _memoria_do_processo_mb()
    print(
        f"[camera] {quantos} YOLO(s) sem câmera há {RESERVA_S:g} s soltos da memória"
        + (
            f" · processo {antes:.0f} → {depois:.0f} MB"
            if antes is not None and depois is not None
            else ""
        )
    )
    return quantos


_VIGIA_DA_RESERVA: threading.Thread | None = None
_TRAVA_DO_VIGIA = threading.Lock()


def _vigiar_reserva() -> None:
    while True:
        time.sleep(max(1.0, min(10.0, RESERVA_S / 4)))
        try:
            _soltar_reserva_vencida()
        except Exception:  # noqa: BLE001 — o vigia não pode morrer calado
            traceback.print_exc()


def _garantir_vigia_da_reserva() -> None:
    """Sobe, uma vez, a thread que olha a reserva — só com `RESERVA_S`."""
    global _VIGIA_DA_RESERVA
    if RESERVA_S <= 0:
        return
    with _TRAVA_DO_VIGIA:
        if _VIGIA_DA_RESERVA is not None and _VIGIA_DA_RESERVA.is_alive():
            return
        _VIGIA_DA_RESERVA = threading.Thread(
            target=_vigiar_reserva, name="camera-reserva", daemon=True
        )
        _VIGIA_DA_RESERVA.start()


# Piso para desenhar e avisar. O vaso de flor do quintal saiu `pessoa` a
# 41–42% no SAFE_HOUSE; 45% o deixa de fora. O custo é real e conhecido: pessoa
# no infravermelho, à noite, pontua mais baixo que de dia.
CONFIANCA_MINIMA = float(os.environ.get("CAMERA_PESSOA_CONF", "0.45"))

# O rastreador vê abaixo do piso de propósito: o BoT-SORT associa caixas
# fracas a trilhas que já existem, e cortá-las antes dele quebra a trilha de
# quem está meio encoberto.
CONFIANCA_DO_RASTREADOR = 0.25

# BoT-SORT e não ByteTrack: a câmera gira, e só ele compensa o movimento dela.
# A compensação custa ~20 ms de CPU por quadro (bancada de 2026-10-03), e por
# isso dá para trocar: `CAMERA_RASTREADOR=bytetrack.yaml`.
RASTREADOR = os.environ.get("CAMERA_RASTREADOR", "botsort.yaml")

PESSOA_COCO = 0

# Piso do veículo, como o da pessoa. O `26s` não inventou carro em cena vazia
# no SAFE_HOUSE; 45% deixa de fora a moto pela metade atrás do muro.
CONFIANCA_DO_VEICULO = float(os.environ.get("CAMERA_VEICULO_CONF", "0.45"))

# A foto do veículo espera a placa ser lida com certeza e o veículo inteiro no
# quadro — no máximo isto. Vencido, vai o melhor quadro e a melhor leitura.
PRAZO_DA_FOTO_DO_VEICULO_S = 6.0
# O OCR da placa: uma leitura a cada 0,25 s (~100 ms de CPU cada, na thread
# dele). Por veículo, até `LEITURAS_POR_VEICULO`; com a placa certa, para em
# `LEITURAS_DEPOIS_DE_CERTA` — o carro estacionado não lê a placa o dia todo.
INTERVALO_DE_PLACA_S = 0.25
LEITURAS_POR_VEICULO = 60
LEITURAS_DEPOIS_DE_CERTA = 6

# O chão junto à grade da varanda (`protocolo.ZONA_DA_PORTA_PADRAO`): quem
# chega nele vindo da rua faz o Zelo tocar a campainha. Vazio desliga.
# Vale para o enquadramento de sempre — com a câmera girada, o chão é outro.
ZONA_DA_PORTA = ler_zona(os.environ.get("CAMERA_ZONA_DA_PORTA", ZONA_DA_PORTA_PADRAO))

# Quadro-chave a cada 2s na câmera de ~15 fps (medido nesta ponte). Quem entra
# no meio não espera por ele: pede um (`pedir_quadro_chave`).
GOP = 30

FILA_DE_DECODE = 15

# Quantas pessoas da foto ganham caixa e análise própria (`_pessoas_da_foto`).
PESSOAS_NA_FOTO = 6

# A vazão do H.264 que vai ao painel, para 1080p — o tamanho das Yoosee.
TAXA_DE_BITS = 5_000_000
# Imagem maior leva mais, na mesma proporção: a XM de duas lentes manda
# 2304x2592 (quase 3x os pixels do 1080p), e com os 5 Mbps de sempre o vídeo
# principal dela chegava em blocos (2026-10-05). Imagem menor não leva menos:
# nada do que já funcionava muda.
TAXA_DE_BITS_MAXIMA = 16_000_000
PIXELS_DE_REFERENCIA = 1920 * 1080


def taxa_de_bits(largura: int, altura: int) -> int:
    """A vazão do encode para este tamanho de imagem."""
    proporcional = TAXA_DE_BITS * largura * altura // PIXELS_DE_REFERENCIA
    return max(TAXA_DE_BITS, min(TAXA_DE_BITS_MAXIMA, proporcional))

# O mesmo espaço que o SAFE_HOUSE deixa entre mensagens de PTZ (80ms): a câmera
# não gosta de rajada. O painel pede a cada 200ms enquanto a tecla está presa.
INTERVALO_MINIMO_DE_PTZ_S = 0.08

# O giro pedido por voz ("mova a câmera para a direita") é o mesmo passo do
# botão, repetido no ritmo de quem segura a tecla no painel.
INTERVALO_DO_GIRO_S = 0.2
MAXIMO_DE_PASSOS = 40

# A DLL leva ~6s e o RTSP ~3s para abrir (medidos). Passou disto, travou.
PRAZO_PARA_ABRIR_S = 45.0

# Ao vivo e sem quadro novo por isto: a câmera parou, mesmo que nada tenha
# reclamado. O vigia derruba a sessão e a API abre outra (`_vigiar_fluxo`).
SEM_VIDEO_S = 20.0

# Depois de um passo de PTZ, quanto tempo a âncora ainda pode concluir que a
# câmera saiu do lugar. Fora desta janela, cena diferente é gente na frente.
JANELA_DO_GIRO_S = 15.0

# Secundário que não abriu ou caiu: a detecção volta ao principal, e ele é
# tentado de novo depois disto.
ESPERA_DO_SECUNDARIO_S = 30.0

# Entre dois avisos de invasão: a sirene é longa, e repetir a cada passo
# da mesma pessoa vira barulho, não aviso.
INTERVALO_DA_INVASAO_S = 15.0

# "Abaixada 100%" (o Quintal): mais passos do que o curso inteiro da
# inclinação, para chegar ao fim saindo de qualquer posição.
PASSOS_PARA_ABAIXAR = 40


class Espectador:
    """Quem está assistindo. A mídia descarta em vez de esperar; evento, nunca.

    Descartar um quadro delta quebra o decode de quem vem depois dele — então,
    depois de um descarte, só volta a receber a partir do próximo quadro-chave.

    **Só a mídia tem a fila curta** (auditoria de 2026-10-07). Antes, os 30
    lugares eram de todos, e com a API atrasada (o notebook paginando) a foto
    da passagem ou a saída eram descartadas junto com o vídeo — um aviso
    perdido em silêncio. Quadro velho pode cair; evento, não. O teto dos
    eventos só existe para um espectador morto não crescer sem fim.

    **`quer_video`**: quem só vigia (a vigilância contínua da API, com o painel
    fechado) não assiste, e diz isso — vídeo e áudio não entram na fila dele,
    e a transmissão nem codifica enquanto ninguém quiser (2026-10-07).
    """

    MIDIA_NA_FILA = 30
    EVENTOS_NA_FILA = 500

    def __init__(self) -> None:
        self.fila: queue.Queue[bytes | str | None] = queue.Queue()
        self._esperando_chave = False
        self._trava = threading.Lock()
        self._midia = 0
        self._eventos = 0
        self.quer_video = True

    def entregar(
        self, mensagem: bytes | str, *, video: bool = False, chave: bool = False
    ) -> bool:
        """Devolve `True` quando este espectador precisa de um quadro-chave."""
        if video:
            if self._esperando_chave and not chave:
                return True
            self._esperando_chave = False
        midia = isinstance(mensagem, bytes)
        with self._trava:
            if midia and self._midia >= self.MIDIA_NA_FILA:
                if video:
                    self._esperando_chave = True
                    return True
                return False  # áudio velho: cai, como sempre
            if not midia and self._eventos >= self.EVENTOS_NA_FILA:
                return False
            if midia:
                self._midia += 1
            else:
                self._eventos += 1
        self.fila.put_nowait(mensagem)
        return False

    def pegar(self, timeout: float) -> bytes | str | None:
        """A próxima mensagem, na ordem em que chegou. `queue.Empty` no prazo."""
        mensagem = self.fila.get(timeout=timeout)
        if mensagem is not None:
            with self._trava:
                if isinstance(mensagem, bytes):
                    self._midia -= 1
                else:
                    self._eventos -= 1
        return mensagem

    def encerrar(self) -> None:
        self.fila.put_nowait(None)


# As placas desta máquina, lidas uma vez: é por elas que a fila de vídeo se
# monta (`aceleracao.py`). `None` = não deu para saber, e a fila é a inteira.
_FABRICANTES = fabricantes_de_placa()


def _decodificadores() -> tuple[str, ...]:
    """A ordem de tentativa, pela placa da máquina e pela escolha do perfil."""
    return ordem_dos_decodificadores(_FABRICANTES, VIDEO_NA)


def _criar_decodificador(
    candidatos: tuple[str, ...] | None = None,
) -> tuple[av.CodecContext, str]:
    """O da placa primeiro, e software só se nenhum de hardware subir.

    "Subir" aqui é só ser **criado**: o codec abre no primeiro pacote. Quem
    desiste de um que não abre é o `_decodificar`, que chama de novo com os
    candidatos que sobraram.
    """
    for nome in candidatos if candidatos is not None else _decodificadores():
        try:
            if nome.endswith("_d3d11va"):
                # O decodificador de sempre, com a placa do Windows por baixo:
                # serve a Intel, a AMD e a NVIDIA. Sem volta calada para o
                # software — se a placa não decodifica HEVC, a fila anda.
                # (`h264_d3d11va`: o mesmo, para o secundário do DVR.)
                from av.codec.hwaccel import HWAccel

                contexto = av.CodecContext.create(
                    nome.split("_", 1)[0],
                    "r",
                    hwaccel=HWAccel(device_type="d3d11va", allow_software_fallback=False),
                )
            else:
                contexto = av.CodecContext.create(nome, "r")
        except Exception:  # noqa: BLE001 — próximo candidato
            continue
        # Sem LOW_DELAY o cuvid segura até 4 quadros antes de entregar o
        # primeiro (`ulMaxDisplayDelay`). Nesta câmera de ~10 fps, 400ms.
        contexto.flags |= Flags.low_delay
        # Perda de rede é rotina nesta câmera (medida no SAFE_HOUSE): o
        # decodificador tolera e esconde em vez de recusar o quadro.
        contexto.options = {
            "err_detect": "ignore_err",
            # O Quick Sync enfileira 4 quadros por padrão; 1 é o ao vivo.
            **({"async_depth": "1"} if nome == "hevc_qsv" else {}),
        }
        return contexto, nome
    raise RuntimeError("nenhum decodificador disponível")


_CODIFICADORES: tuple[tuple[str, str, dict[str, str]], ...] = (
    (
        "h264_nvenc",
        "nv12",
        {
            # `delay=0` é o que tira os dois quadros de atraso que o NVENC
            # segura por padrão — medido aqui: sem ele, o 1º pacote só saía no
            # 3º quadro. `forced-idr` faz o I pedido virar IDR de verdade, que
            # é o que um espectador novo precisa para começar.
            "preset": "p5",
            "tune": "ll",
            "zerolatency": "1",
            "delay": "0",
            "forced-idr": "1",
            "profile": "high",
            # AQ espacial e temporal: no SAFE_HOUSE cortaram ~64% do dano do
            # encode em cena com movimento, sem custo de vazão a 1080p.
            "spatial-aq": "1",
            "temporal-aq": "1",
            "aq-strength": "12",
        },
    ),
    (
        "h264_qsv",
        "nv12",
        # O Quick Sync da Intel. `async_depth=1` e sem `look_ahead`: um quadro
        # entra, um pacote sai — os padrões dele enfileiram quadros. Não
        # provado em placa Intel (2026-10-06): se não abrir, vem o `h264_mf`.
        {"preset": "veryfast", "forced_idr": "1", "async_depth": "1", "look_ahead": "0"},
    ),
    ("h264_amf", "nv12", {"usage": "ultralowlatency"}),
    (
        "h264_mf",
        "nv12",
        # O codificador de hardware que o driver registra no Windows — serve a
        # Intel, a AMD e a NVIDIA. `display_remoting` é o cenário de tela ao
        # vivo: medido aqui (na RTX), 1º pacote no 1º quadro e o IDR pedido sai.
        {"hw_encoding": "1", "scenario": "display_remoting", "rate_control": "cbr"},
    ),
    ("libx264", "yuv420p", {"preset": "veryfast", "tune": "zerolatency"}),
)


def _codificadores() -> tuple[tuple[str, str, dict[str, str]], ...]:
    """Os codificadores desta máquina, na ordem de tentativa."""
    por_nome = {nome: (nome, formato, opcoes) for nome, formato, opcoes in _CODIFICADORES}
    return tuple(
        por_nome[nome]
        for nome in ordem_dos_codificadores(_FABRICANTES, VIDEO_NA)
        if nome in por_nome
    )


def _criar_codificador(largura: int, altura: int) -> tuple[av.CodecContext, str, str]:
    """Hardware primeiro; `libx264` só se nenhum codificador de GPU abrir."""
    for nome, formato, opcoes in _codificadores():
        try:
            contexto = av.CodecContext.create(nome, "w")
            contexto.width = largura
            contexto.height = altura
            contexto.pix_fmt = formato
            contexto.time_base = Fraction(1, 1000)
            contexto.framerate = Fraction(15, 1)
            contexto.gop_size = GOP
            contexto.max_b_frames = 0
            contexto.bit_rate = taxa_de_bits(largura, altura)
            contexto.options = dict(opcoes)
            if nome == "h264_mf":
                # É a marca de baixo atraso que o Media Foundation lê.
                contexto.flags |= Flags.low_delay
            contexto.open()
        except Exception:  # noqa: BLE001 — próximo candidato
            continue
        return contexto, nome, formato
    raise RuntimeError("nenhum codificador H.264 disponível")


def sem_senha(texto: str) -> str:
    """O texto sem a senha da câmera, para a tela e para o log.

    O erro do FFmpeg traz o endereço inteiro (`rtsp://admin:senha@ip…`), e as
    XM levam a delas no caminho (`…password=xxxx…`). Visto em 2026-10-05: "a
    leitura da câmera parou" mostrava a senha do DVR no painel.
    """
    texto = re.sub(r"(rtsp://[^:@/\s]+):[^@/\s]*@", r"\1:•••@", texto)
    return re.sub(r"(password=)[^&_\s']+", r"\1•••", texto, flags=re.IGNORECASE)


def _seguro(chave: str) -> str:
    """O id da câmera como nome de arquivo: só letras, números, `-` e `_`."""
    return "".join(c for c in chave if c.isalnum() or c in "-_")[:64] or "padrao"


class Transmissao:
    """Uma sessão ao vivo com a câmera. Nasce, transmite, e morre inteira.

    Reabrir é criar outra: a resolução, o rastreador e o estado do decode são
    todos da sessão, e reaproveitar qualquer um deles entre sessões é pedir um
    defeito que só aparece na segunda vez que se abre a câmera.
    """

    def __init__(
        self,
        obter_credencial: Callable[[], Credencial],
        device_id: str,
        nome: str,
        rtsp_url: str = RTSP_URL,
        zona: str | None = None,
        abaixar: bool = False,
        chave: str = "padrao",
        zona_de_invasao: str = "",
        pessoas: bool = True,
        veiculos: bool = True,
        rtsp_transporte: str = "",
        zona_de_ignorar: str = "",
    ) -> None:
        self._obter_credencial = obter_credencial
        # "udp" ou "tcp", o desta câmera; vazio = o do `.env` (`fonte_rtsp`).
        self._rtsp_transporte = rtsp_transporte
        # O que esta câmera vigia — escolha do dono, por câmera (2026-10-02).
        self._vigiar_pessoas = pessoas
        self._vigiar_veiculos = veiculos
        self._device_id = device_id
        self._nome = nome
        self._rtsp_url = rtsp_url
        self._ultimo_ptz = 0.0

        self._rodando = True
        self._canal: CanalDeVideo | None = None
        self._threads: list[threading.Thread] = []
        self._trava = threading.Lock()

        self._espectadores: set[Espectador] = set()
        # Alguém assiste? Sem ninguém, o decode alimenta só a detecção: o
        # encode H.264 por câmera era a placa e o processador trabalhando para
        # a vigilância jogar fora (medido em 2026-10-07: duas câmeras vigiadas
        # e o painel fechado enchiam o processador, 5 detecções/s cada).
        self._alguem_assiste = False
        self._fila_de_decode: queue.Queue[bytes] = queue.Queue(maxsize=FILA_DE_DECODE)
        self._fila_de_deteccao: queue.Queue[av.VideoFrame] = queue.Queue(maxsize=1)

        self._pessoas: list[Pessoa] = []
        self._vigia = VigiaDePessoa()
        # Veículos: uma passagem por veículo (`VigiaDeVeiculos`), o OCR da
        # placa numa thread só dele, e o que o overlay escreve em cada um.
        self._veiculos: list[Pessoa] = []
        self._vigia_de_veiculos = VigiaDeVeiculos()
        # O veículo que o YOLO só vê de relance (noite, farol, borrão): as
        # caixas abaixo do piso, guardadas antes de o rastreador as descartar.
        self._relance = VigiaDeRelance()
        self._fracos: list[Pessoa] = []
        self._capta_fracos = False
        self._leitor: LeitorDePlacas | None = None
        self._ultima_placa_pedida = 0.0
        self._rotulos_de_veiculos: dict[int, protocolo.RotuloDeVeiculo] = {}
        self._rostos = None  # carregado junto com o YOLO, em _detectar
        self._espera = EsperaDaFoto()
        self._candidato: tuple[float, object, list[Pessoa]] | None = None
        # A pessoa já está inteira: daqui a foto espera o rosto assentar, e
        # guarda o melhor quadro — o quadro, as pessoas, a fotografada e a
        # análise do rosto dela, que não se refaz.
        self._escolha = EscolhaDoRosto()
        self._melhor: tuple[object, list[Pessoa], Pessoa, object] | None = None
        # Trilha do rastreador → quem a API reconheceu nela. Trocado inteiro,
        # nunca alterado no lugar: a thread do encode lê sem trava.
        self._identidades: dict[int, Identidade] = {}
        # Última vez e última caixa da trilha nomeada (`herdar_identidade`).
        self._nomeada_vista: tuple[float, Pessoa] | None = None
        # Trilhas nomeadas pelo rosto (não se revê) e quantos rostos já foram
        # mandados de cada uma (`_rever_rostos`). Trocados inteiros, como acima.
        self._com_rosto: set[int] = set()
        self._revistas: dict[int, int] = {}
        self._roupas_revistas: dict[int, int] = {}
        self._ultima_revista = 0.0
        self._coleta: _Coleta | None = None
        # Fotos do navegador (`analisar_foto`): um detector só delas — o da
        # detecção roda noutra thread, e o YuNet não é seguro entre threads.
        self._rostos_das_fotos = None
        self._trava_das_fotos = threading.Lock()
        self._seguidor = Seguidor()
        # `None`: a do `.env` (a fonte sem painel). Vazia: nenhuma — apagada.
        zona_da_camera = ZONA_DA_PORTA if zona is None else ler_zona(zona) if zona else None
        self._porta = VigiaDaPorta(zona_da_camera) if zona_da_camera else None
        # A zona de invasão (2026-10-02): mesma regra de "pisou", outro aviso —
        # sirene em vez de campainha, e um intervalo maior entre dois.
        zona_invadida = ler_zona(zona_de_invasao) if zona_de_invasao else None
        self._invasao = (
            VigiaDaPorta(zona_invadida, intervalo_s=INTERVALO_DA_INVASAO_S)
            if zona_invadida
            else None
        )
        # A zona de ignorar (spec E3.6): caixa quase inteira dentro dela some
        # da detecção — nem aviso, nem atividade, nem overlay. Sem desenho, nada.
        self._ignorar = ler_zona(zona_de_ignorar) if zona_de_ignorar else None
        self._ignoradas = 0
        self._abaixar = abaixar
        # A detecção pelo secundário do DVR (`CAMERA_DETECCAO_SUBSTREAM`): o
        # endereço dele, se esta câmera tiver um; e se ele já está entregando
        # quadros — até lá, quem alimenta a detecção é o principal.
        self._url_do_secundario = (
            url_do_substream(rtsp_url) if DETECCAO_PELO_SUBSTREAM and rtsp_url else None
        )
        self._secundario_ativo = False
        self._canal_secundario: CanalRtsp | None = None
        self._quadros_do_secundario: deque[float] = deque(maxlen=60)
        self.resolucao_da_deteccao: str | None = None
        # A zona presa ao chão: some quando a câmera gira, volta com ela. Com o
        # secundário, a referência é tirada dele — outra imagem, outro arquivo.
        sufixo = "-secundario" if self._url_do_secundario else ""
        self._ancora = AncoraDaZona(PASTA_DE_ZONAS / f"{_seguro(chave)}{sufixo}.png")
        self._fixar_em: float | None = None
        self._ultima_ancora = 0.0
        if self._tem_zona() and self._ancora.referencia is None:
            # Sem referência ainda: tira quando a câmera assentar — depois de
            # abaixar até o fim, se for o caso.
            espera = ASSENTAR_S + (PASSOS_PARA_ABAIXAR * INTERVALO_DO_GIRO_S if abaixar else 0)
            self._fixar_em = time.monotonic() + espera
        self._forcar_chave = threading.Event()

        self._inicio = time.monotonic()
        self._ultimo_instante = -1
        self._quadros: deque[float] = deque(maxlen=60)
        self._deteccoes: deque[float] = deque(maxlen=60)
        self._descartados = 0
        self._inferencia_ms = 0.0
        self._metricas = _Metricas()
        self.yolo_na: str | None = None
        # Branch aux: o ritmo do vídeo para quem assiste, o YOLO compartilhado
        # (com as trilhas desta câmera guardadas fora dele) e o filtro do
        # veículo que nunca andou.
        self._ritmo = RitmoDoVideo(FPS_DO_VIDEO)
        self._emprestado: _YoloEmprestado | None = None
        self._trilhas: list | None = None
        self._parados = FiltroDeVeiculoParado() if VEICULO_EXIGE_MOVIMENTO else None
        self._teto_atual = 0.0
        # A detecção no tamanho do modelo (E3.2): o quadro original do
        # momento, para virar foto cheia só se for preciso (`_cheio`).
        self._quadro_da_foto: av.VideoFrame | None = None
        self._bgr_cheio = None
        # Marcado enquanto não há quadro guardado: os decodificadores esperam
        # por ele antes de morrer (`_esperar_quadro_da_foto`).
        self._quadro_da_foto_solto = threading.Event()
        self._quadro_da_foto_solto.set()
        # O último quadro que a detecção viu, para a foto do mosaico (E5). É o
        # mesmo array que o laço da detecção já segura até o próximo quadro:
        # não custa memória a mais, e sai junto com a detecção.
        self._ultimo_bgr = None
        self._ultimo_bgr_em = 0.0

        self.fase = "conectando"
        self.mensagem = f"conectando à câmera {nome}…"
        self.decodificador: str | None = None
        self.codificador: str | None = None
        self.modelo: str | None = None
        self.resolucao: str | None = None

    # --- ciclo de vida -------------------------------------------------------

    def iniciar(self) -> None:
        self._nova_thread(self._conectar, "camera-conexao")

    @property
    def ativa(self) -> bool:
        return self._rodando and self.fase != "erro"

    @property
    def fonte_yoosee(self) -> bool:
        return not self._rtsp_url

    def parar(self) -> None:
        self._rodando = False
        for thread in self._threads:
            if thread is not threading.current_thread():
                thread.join(timeout=5)
        self._esvaziar_filas()
        # Sem `gc.collect()` aqui. Ele existia para o lixo desta sessão — o
        # YOLO — não ser coletado no meio do carregamento do YOLO seguinte; mas
        # a própria coleta, com outra câmera ao vivo, derrubava a ponte. O YOLO
        # agora volta à reserva (`_YoloEmprestado`) e não há lixo dele.
        self._pessoas = []
        self._veiculos = []
        self._vigia_de_veiculos.esquecer()
        self._relance.esquecer()
        self._fracos = []
        self._candidato = None
        canal = self._canal
        self._canal = None
        if canal is not None:
            try:
                canal.fechar()
            except Exception as erro:  # noqa: BLE001 — encerrar nunca trava
                print(f"[camera] fechar o canal falhou: {erro}")
        self._fechar_secundario()
        if self._parados is not None:
            self._parados.esquecer()
        with self._trava:
            espectadores = list(self._espectadores)
            self._espectadores.clear()
        for espectador in espectadores:
            espectador.encerrar()
        self.fase = "parada"
        if self._leitor is not None:
            self._leitor.colher(self)  # descarta o que sobrou desta sessão
        _soltar_gpu()

    def _esvaziar_filas(self) -> None:
        for fila in (self._fila_de_deteccao, self._fila_de_decode):
            while True:
                try:
                    fila.get_nowait()
                except queue.Empty:
                    break

    def _nova_thread(self, alvo: Callable[[], None], nome: str) -> None:
        def protegida() -> None:
            # Uma thread que morre calada deixa a câmera "ao vivo" sem vídeo
            # (2026-10-02: o `numpy.bool` no estado matou o decode e o YOLO, e
            # o Quintal ficou congelado até o reiniciar). Morreu: é erro, e a
            # API reconecta sozinha.
            try:
                alvo()
            except Exception as erro:  # noqa: BLE001 — vira estado, e o traceback fica no log
                traceback.print_exc()
                if self._rodando:
                    self._falhar(f"{nome} parou: {type(erro).__name__}: {erro}")

        thread = threading.Thread(target=protegida, name=nome, daemon=True)
        self._threads.append(thread)
        thread.start()

    def _falhar(self, mensagem: str) -> None:
        mensagem = sem_senha(mensagem)
        print(f"[camera] {mensagem}")
        self.fase = "erro"
        self.mensagem = mensagem
        self._publicar_estado()
        self._rodando = False
        with self._trava:
            espectadores = list(self._espectadores)
        for espectador in espectadores:
            espectador.encerrar()

    def _etapa(self, mensagem: str) -> None:
        """Diz ao painel em que pé a conexão está — ele mostra a cada passo."""
        print(f"[camera] {mensagem}")
        self.mensagem = mensagem
        self._publicar_estado()

    def _vigiar_abertura(self) -> None:
        """Desiste da câmera que não abre — a DLL da Yoosee pode travar calada.

        Visto em 2026-10-01: com a Entrada no hotspot do PC, a nuvem da Yoosee
        não a alcançava, e o painel ficava em "conectando" para sempre.
        """
        prazo = time.monotonic() + PRAZO_PARA_ABRIR_S
        while self._rodando and time.monotonic() < prazo:
            if self._canal is not None:
                return
            time.sleep(0.5)
        if self._rodando and self._canal is None:
            self._falhar(
                f"a câmera não respondeu em {PRAZO_PARA_ABRIR_S:.0f}s. "
                + (
                    "Ela está na mesma rede do PC e com a senha certa?"
                    if self._rtsp_url
                    else "Ela aparece online no app Yoosee? Fora da rede de "
                    "sempre (no hotspot do PC, por exemplo), a nuvem da Yoosee "
                    "não a alcança."
                )
            )

    def _conectar(self) -> None:
        self._nova_thread(self._vigiar_abertura, "camera-prazo")
        try:
            canal: CanalDeVideo | CanalRtsp
            if self._rtsp_url:
                # As XM levam a senha no caminho (`…password=xxxx…`): na tela
                # e no log ela não aparece.
                endereco = sem_senha(self._rtsp_url.split("@")[-1])
                self._etapa(f"abrindo o vídeo por RTSP em {endereco}…")
                canal = CanalRtsp(self._rtsp_url, self._rtsp_transporte)
            else:
                self._etapa("entrando na conta Yoosee…")
                credencial = self._obter_credencial()
                self._etapa(
                    f"procurando a câmera {self._nome} (ID {self._device_id}) "
                    "na rede e na nuvem da Yoosee…"
                )
                canal = CanalDeVideo(credencial, self._device_id)
            canal.abrir()
        except Exception as erro:  # noqa: BLE001 — vira estado, não traceback
            self._falhar(f"não consegui abrir a câmera: {erro}")
            return

        if not self._rodando:
            canal.fechar()
            return

        self._canal = canal
        if self._abaixar:
            # Até o fim do curso: a zona da porta foi desenhada nessa posição.
            # Passo além do limite não faz mal — o motor só para.
            self.girar("BAIXO", PASSOS_PARA_ABAIXAR)
        self.mensagem = "câmera conectada, esperando o primeiro quadro…"
        self._publicar_estado()
        self._nova_thread(self._ler, "camera-leitura")
        self._nova_thread(self._decodificar, "camera-decode")
        self._nova_thread(self._detectar, "camera-yolo")
        self._nova_thread(self._vigiar_fluxo, "camera-vigia")
        if self._url_do_secundario:
            # Fora das `principais` do vigia: se o secundário cair, a detecção
            # volta ao principal e a câmera segue — não é motivo de reabrir.
            self._nova_thread(self._detectar_pelo_secundario, "camera-secundario")

    def _vigiar_fluxo(self) -> None:
        """Ao vivo sem quadro novo há `SEM_VIDEO_S`: a sessão caiu.

        Não depende de nenhuma das threads do vídeo — é justamente a que morre
        ou trava que não consegue avisar. Também confere se elas estão vivas.
        """
        principais = {"camera-leitura", "camera-decode", "camera-yolo"}
        while self._rodando:
            time.sleep(2.0)
            if not self._rodando or self.fase != "ao_vivo":
                continue
            mortas = [
                t.name for t in self._threads if t.name in principais and not t.is_alive()
            ]
            if mortas:
                self._falhar(f"{', '.join(mortas)} parou sem avisar")
                return
            ultimo = max(
                self._quadros[-1] if self._quadros else self._inicio,
                # Sem ninguém assistindo e com o secundário detectando, o
                # principal nem é decodificado: quem diz que a câmera vive é ele.
                self._quadros_do_secundario[-1]
                if self._secundario_ativo and self._quadros_do_secundario
                else self._inicio,
            )
            if time.monotonic() - ultimo > SEM_VIDEO_S:
                self._falhar(f"a câmera parou de mandar vídeo há {SEM_VIDEO_S:.0f}s")
                return

    # --- espectadores -------------------------------------------------------

    def assinar(self) -> Espectador:
        espectador = Espectador()
        with self._trava:
            self._espectadores.add(espectador)
            self._alguem_assiste = True
        espectador.entregar(protocolo.evento(self.estado()))
        # Quem chega no meio só consegue decodificar a partir de um IDR.
        self._forcar_chave.set()
        return espectador

    def desassinar(self, espectador: Espectador) -> int:
        with self._trava:
            self._espectadores.discard(espectador)
            self._alguem_assiste = any(e.quer_video for e in self._espectadores)
            return len(self._espectadores)

    def querer_video(self, espectador: Espectador, quer: bool) -> None:
        """Este espectador assiste, ou só vigia? Sem ninguém assistindo, o
        encode para; o primeiro que volta a assistir começa num quadro-chave."""
        with self._trava:
            espectador.quer_video = quer
            antes = self._alguem_assiste
            self._alguem_assiste = any(e.quer_video for e in self._espectadores)
            agora = self._alguem_assiste
        if agora and not antes:
            print(f"[camera] {self._nome}: alguém assiste — vídeo de volta")
        elif antes and not agora:
            print(f"[camera] {self._nome}: ninguém assiste — só a detecção, sem codificar vídeo")
        if quer:
            self._forcar_chave.set()

    def pedir_quadro_chave(self) -> None:
        self._forcar_chave.set()

    def definir_fps_do_video(self, fps: int) -> None:
        """Quadros/s do vídeo para quem assiste (0 = todos). A detecção não muda."""
        if fps == self._ritmo.fps:
            return
        self._ritmo.definir(fps)
        print(f"[camera] {self._nome}: vídeo a {fps or 'todos os'} quadros/s")
        self._forcar_chave.set()
        self._publicar_estado()

    def mover(self, direcao: str) -> None:
        """Um passo de PTZ pelo canal do vídeo, como o botão do Yoosee.exe.

        Pedido que chega antes do intervalo mínimo é **descartado**, não
        enfileirado: segurar a tecla não pode acumular passos que continuam
        girando a câmera depois de soltar, e esta câmera já parou de responder
        a tudo sob rajada (MASTER_PLAN §1).
        """
        agora = time.monotonic()
        if agora - self._ultimo_ptz < INTERVALO_MINIMO_DE_PTZ_S:
            return
        canal = self._canal
        if canal is None:
            return
        self._ultimo_ptz = agora
        try:
            canal.mover(direcao)
        except Exception as erro:  # noqa: BLE001 — um passo que falha não derruba o vídeo
            print(f"[camera] PTZ {direcao} falhou: {erro}")

    def girar(self, direcao: str, passos: int) -> None:
        """Vários passos seguidos — o giro pedido por voz.

        Numa thread própria, porque pode chegar com a sessão ainda abrindo (o
        pedido por voz é o que acorda a câmera): espera o canal subir antes do
        primeiro passo.
        """
        passos = max(1, min(passos, MAXIMO_DE_PASSOS))

        def executar() -> None:
            prazo = time.monotonic() + 20
            while self._rodando and self._canal is None and time.monotonic() < prazo:
                time.sleep(0.2)
            for _ in range(passos):
                if not self._rodando:
                    return
                self.mover(direcao)
                time.sleep(INTERVALO_DO_GIRO_S)

        threading.Thread(target=executar, name="camera-giro", daemon=True).start()

    def seguir(self, ligar: bool) -> None:
        if ligar:
            self._seguidor.ligar(time.monotonic())
            print("[camera] seguindo a pessoa")
        else:
            self._seguidor.desligar()
            print("[camera] parou de seguir")
        self._publicar_estado()

    def definir_alvos(self, pessoas: bool, veiculos: bool) -> None:
        """Pessoas, veículos ou os dois — na hora, sem reabrir a câmera."""
        if (pessoas, veiculos) == (self._vigiar_pessoas, self._vigiar_veiculos):
            return
        self._vigiar_pessoas = pessoas
        self._vigiar_veiculos = veiculos
        alvos = [n for n, sim in (("pessoas", pessoas), ("veículos", veiculos)) if sim]
        print(f"[camera] {self._nome}: vigiando {' e '.join(alvos) or 'nada'}")
        if not pessoas:
            self._pessoas = []
        if not veiculos:
            self._veiculos = []
            self._vigia_de_veiculos.esquecer()
            self._rotulos_de_veiculos = {}
        self._publicar_estado()

    def rotular_veiculo(self, passagem: int, rotulo: dict[str, str]) -> None:
        """A API identificou o veículo pela placa: nome, modelo, ano, cor e
        situação no overlay. Soma ao que já havia — não apaga a placa lida."""
        atual = self._vigia_de_veiculos.passagens.get(passagem)
        if atual is None:
            return
        base = atual.rotulo or ({"o": atual.cor} if atual.cor else {})
        atual.rotulo = {**base, **{k: v for k, v in rotulo.items() if v}}

    def definir_zona(self, texto: str, qual: str = "porta") -> None:
        """A zona desenhada no painel, na hora. Vazia: a zona deixa de existir
        — as duas. (A da porta voltava à do `.env`, e apagar não apagava.)

        Desenhada agora, sobre o vídeo de agora: esta é a posição dela — de
        todas, que dividem a mesma câmera. A referência sai do próximo quadro.
        `qual`: `porta`, `invasao` ou `ignorar` (spec E3.6).
        """
        zona = ler_zona(texto) if texto else None
        if qual == "invasao":
            self._invasao = (
                VigiaDaPorta(zona, intervalo_s=INTERVALO_DA_INVASAO_S)
                if zona
                else None
            )
        elif qual == "ignorar":
            self._ignorar = zona
        else:
            self._porta = VigiaDaPorta(zona) if zona else None
        self._ancora.esquecer()
        self._fixar_em = time.monotonic() if self._tem_zona() else None
        nome = {"invasao": "de invasão", "ignorar": "de ignorar"}.get(qual, "da porta")
        print(f"[camera] zona {nome}: {len(zona) if zona else 0} pontos")
        self._publicar_estado()

    def _tem_zona(self) -> bool:
        """Alguma zona desenhada — é o que liga a âncora."""
        return any(z is not None for z in (self._porta, self._invasao, self._ignorar))

    def _tirar_ignorados(self, caixas: list[Pessoa]) -> list[Pessoa]:
        """Tira o que está quase inteiro na zona de ignorar (spec E3.6).

        Com a câmera girada — ou seguindo alguém — a zona não vale, como as
        outras: nada some. No lugar, com o pequeno desvio do motor, a caixa
        volta ao chão do desenho.
        """
        zona = self._ignorar  # lida uma vez: o painel pode trocá-la agora
        if zona is None or not caixas:
            return caixas
        # Seguindo alguém, a câmera gira antes de a âncora acusar: a zona
        # cairia noutro chão e poderia tirar a própria pessoa seguida.
        if self._seguidor.ligado:
            return caixas
        if self._ancora.referencia is not None and not self._ancora.alinhada:
            return caixas
        dx, dy = self._ancora.dx, self._ancora.dy

        def no_chao(caixa: Pessoa) -> Pessoa:
            return replace(caixa, x=caixa.x - dx, y=caixa.y - dy) if dx or dy else caixa

        return [caixa for caixa in caixas if not coberta(no_chao(caixa), zona)]

    def _conferir_posicao(self, bgr, agora: float) -> None:  # noqa: ANN001
        """A câmera está onde a zona foi desenhada? Meio em meio segundo."""
        if not self._tem_zona():
            return
        if self._fixar_em is not None:
            if agora >= self._fixar_em and self._ancora.fixar(bgr):
                self._fixar_em = None
                print("[camera] posição da zona guardada")
                self._publicar_estado()
            return
        if agora - self._ultima_ancora < INTERVALO_DA_ANCORA_S:
            return
        self._ultima_ancora = agora
        antes = self._ancora.alinhada
        # A câmera só sai do lugar quando alguém manda o PTZ. Sem PTZ recente,
        # uma cena diferente é gente na frente, não câmera girada: no
        # ERRO_2.mp4 o Jose de perto cobria 25% da imagem, a correlação caía de
        # 0,84 para 0,2 e a zona sumia bem quando ele pisava nela (2026-10-02).
        girou_agora = agora - self._ultimo_ptz <= JANELA_DO_GIRO_S
        self._ancora.observar(bgr, pode_desalinhar=girou_agora)
        if self._ancora.alinhada != antes:
            print(
                "[camera] zona "
                + ("de volta no lugar" if self._ancora.alinhada else "fora do lugar — câmera girada")
            )
            self._publicar_estado()

    def rotular(self, trilha: int, nome: str, semelhanca: float, por: str = "") -> None:
        """A API reconheceu a pessoa desta trilha: o overlay passa a dizer quem.

        `por` é `rosto` ou `aparencia`. Pelo rosto, a trilha não é revista:
        não há o que confirmar.
        """
        self._identidades = {trilha: (nome, semelhanca)}
        self._nomeada_vista = None
        if por == "rosto":
            self._com_rosto = self._com_rosto | {trilha}

    # --- o cadastro da tela Biometria -------------------------------------------

    def coletar(self, segundos: float) -> None:
        """Junta rostos e roupas da pessoa à frente por `segundos` — o cadastro."""
        self._coleta = _Coleta(time.monotonic() + max(3.0, min(segundos, 60.0)))
        print(f"[camera] coleta da biometria por {segundos:.0f}s")

    def _coletar(self, bgr, pessoas: list[Pessoa], agora: float) -> None:  # noqa: ANN001
        from .rosto import semelhanca

        coleta = self._coleta
        if coleta is None:
            return
        cheia = (
            len(coleta.rostos) >= ROSTOS_NA_COLETA and len(coleta.roupas) >= ROUPAS_NA_COLETA
        )
        if agora >= coleta.ate or cheia:
            self._coleta = None
            print(f"[camera] coleta: {len(coleta.rostos)} rostos, {len(coleta.roupas)} roupas")
            self._transmitir(
                protocolo.evento(
                    {
                        "tipo": "coleta_fim",
                        "rostos": len(coleta.rostos),
                        "roupas": len(coleta.roupas),
                    }
                )
            )
            return
        if self._rostos is None or not pessoas or agora - coleta.ultima < INTERVALO_DA_COLETA_S:
            return
        coleta.ultima = agora
        # A mais perto da câmera: a de caixa mais alta.
        pessoa = max(pessoas, key=lambda p: p.h)
        try:
            analise = self._rostos.analisar(bgr, pessoa)
        except Exception as erro:  # noqa: BLE001 — um quadro ruim não para a coleta
            print(f"[camera] coleta: análise falhou ({erro})")
            return

        evento: dict[str, object] = {"tipo": "coleta_amostra"}
        if (
            analise.assinatura is not None
            and (analise.qualidade or 0) >= QUALIDADE_DA_COLETA
            and len(coleta.rostos) < ROSTOS_NA_COLETA
            and all(semelhanca(analise.assinatura, r) < ROSTO_PARECIDO for r in coleta.rostos)
        ):
            coleta.rostos.append(analise.assinatura)
            evento["rosto"] = {
                "vetor": analise.assinatura,
                "qualidade": analise.qualidade,
                "foto": _b64(analise.miniatura),
            }
        if (
            analise.aparencia is not None
            and len(coleta.roupas) < ROUPAS_NA_COLETA
            and all(semelhanca(analise.aparencia, r) < ROUPA_PARECIDA for r in coleta.roupas)
        ):
            coleta.roupas.append(analise.aparencia)
            evento["roupa"] = {"vetor": analise.aparencia, "foto": _b64(analise.corpo)}
        if len(evento) > 1:
            self._transmitir(protocolo.evento(evento))

    def analisar_foto(self, pedido: str, jpeg: bytes) -> None:
        """Uma foto da câmera do navegador: acha o rosto e devolve a amostra."""
        threading.Thread(
            target=self._analisar_foto, args=(pedido, jpeg), name="camera-foto", daemon=True
        ).start()

    def _analisar_foto(self, pedido: str, jpeg: bytes) -> None:
        import cv2
        import numpy as np

        from .rosto import Rostos

        resposta: dict[str, object] = {"tipo": "analise", "id": pedido}
        if not RECONHECIMENTO:
            resposta["motivo"] = "o perfil essencial não reconhece pessoas — escolha o baixo"
            self._transmitir(protocolo.evento(resposta))
            return
        try:
            bgr = cv2.imdecode(np.frombuffer(jpeg, dtype=np.uint8), cv2.IMREAD_COLOR)
            if bgr is None:
                raise ValueError("a foto não abriu")
            with self._trava_das_fotos:
                if self._rostos_das_fotos is None:
                    self._rostos_das_fotos = Rostos()
                # A foto inteira é a "pessoa": no navegador não há YOLO, e o
                # rosto é o de quem está diante da câmera do aparelho.
                analise = self._rostos_das_fotos.analisar(
                    bgr, Pessoa(0.0, 0.0, 1.0, 1.0, 1.0)
                )
        except Exception as erro:  # noqa: BLE001
            resposta["motivo"] = f"não deu para analisar a foto ({erro})"
            self._transmitir(protocolo.evento(resposta))
            return
        if analise.assinatura is None:
            resposta["motivo"] = "nenhum rosto de frente na foto"
        elif (analise.qualidade or 0) < QUALIDADE_DA_COLETA:
            resposta["motivo"] = (
                f"rosto com qualidade {analise.qualidade:.0%} — chegue mais perto, de frente e com luz"
            )
        else:
            resposta["rosto"] = {
                "vetor": analise.assinatura,
                "qualidade": analise.qualidade,
                "foto": _b64(analise.miniatura),
            }
        self._transmitir(protocolo.evento(resposta))

    def _lembrar_onde_sumiu(self, agora: float) -> None:
        """A última caixa da trilha nomeada: a herança só vale perto dela."""
        trilha = next(iter(self._identidades)) if len(self._identidades) == 1 else None
        for pessoa in self._pessoas:
            if pessoa.id == trilha:
                self._nomeada_vista = (agora, pessoa)
                return

    def _rever_rostos(self, bgr, pessoas: list[Pessoa], agora: float) -> None:  # noqa: ANN001
        """Reconhece de novo no meio da passagem, quando o rosto aparece.

        Pedido do Jose em 2026-10-01: o Bruno saiu de costas ("pela roupa") e
        voltou de frente segundos depois — na mesma passagem, sem foto nova, e
        o Zelo calado. Agora a trilha sem nome, ou nomeada só pela roupa, é
        olhada de novo a cada `INTERVALO_DE_REVISTA_S`; com rosto de frente, a
        assinatura vai à API, que reconhece, fala e devolve o nome.

        Até `REVISTAS_POR_TRILHA` rostos por trilha: um desconhecido não vira
        uma consulta por segundo enquanto estiver em cena. Eram 3, e medido em
        2026-10-01: quando o rosto aparece, o reconhecimento acerta (14 de 14
        entre José e Bruno); o que faltava era tentar até o rosto aparecer.

        **Sem rosto e sem nome**, vai a roupa (`ROUPAS_POR_TRILHA` vezes): a
        API compara com a roupa do dia, a que um rosto já confirmou hoje. É o
        que dá nome a quem passa longe ou de costas depois de ter sido visto
        de perto uma vez.
        """
        if self._rostos is None or not pessoas:
            return
        if agora - self._ultima_revista < INTERVALO_DE_REVISTA_S:
            return
        candidatas = [
            p
            for p in pessoas
            if p.id is not None
            and p.id not in self._com_rosto
            and self._revistas.get(p.id, 0) < REVISTAS_POR_TRILHA
        ]
        if not candidatas:
            return
        self._ultima_revista = agora
        # A de menos revistas primeiro (e, empatando, a maior): era sempre a
        # maior, e com duas pessoas atrás do balcão uma juntava 10 rostos e a
        # outra 1 (2026-10-05). Agora a vez gira entre todas.
        pessoa = min(
            candidatas,
            key=lambda p: (
                self._revistas.get(p.id, 0) + self._roupas_revistas.get(p.id, 0),
                -p.h,
            ),
        )
        try:
            analise = self._rostos.analisar(bgr, pessoa)
        except Exception as erro:  # noqa: BLE001 — rever é bônus, nunca derruba
            print(f"[camera] rever o rosto falhou: {erro}")
            return
        if analise.assinatura is None:
            roupas = self._roupas_revistas.get(pessoa.id, 0)
            if (
                analise.aparencia is None
                or pessoa.id in self._identidades
                or roupas >= ROUPAS_POR_TRILHA
            ):
                return
            self._roupas_revistas = {**self._roupas_revistas, pessoa.id: roupas + 1}
            self._transmitir(
                protocolo.evento(
                    {
                        "tipo": "pessoa_rosto",
                        "trilha": pessoa.id,
                        "assinatura": None,
                        "aparencia": analise.aparencia,
                        **self._na_zona(pessoa),
                    }
                )
            )
            return
        self._revistas = {**self._revistas, pessoa.id: self._revistas.get(pessoa.id, 0) + 1}
        print(
            f"[camera] rosto visto de novo na trilha {pessoa.id}"
            f" (qualidade {analise.qualidade or 0:.2f})"
        )
        self._transmitir(
            protocolo.evento(
                {
                    "tipo": "pessoa_rosto",
                    "trilha": pessoa.id,
                    "assinatura": analise.assinatura,
                    "aparencia": analise.aparencia,
                    **_biometria(analise),
                    **self._na_zona(pessoa),
                }
            )
        )

    def estado(self) -> dict[str, object]:
        agora = time.monotonic()
        recentes = [t for t in self._quadros if agora - t <= 3.0]
        return {
            "tipo": "estado",
            "camera": self._nome,
            "fase": self.fase,
            "mensagem": self.mensagem,
            "decodificador": self.decodificador,
            "codificador": self.codificador,
            "modelo": self.modelo,
            "resolucao": self.resolucao,
            "fps": round(len(recentes) / 3.0, 1),
            "descartados": self._descartados,
            "inferenciaMs": round(self._inferencia_ms, 1),
            # O que o perfil da máquina faz com o YOLO, à vista no painel.
            "deteccoesPorSegundo": round(
                len([t for t in self._deteccoes if agora - t <= 3.0]) / 3.0, 1
            ),
            "yoloNa": self.yolo_na,
            # Branch aux: o FPS do vídeo escolhido (0 = todos) e de onde a
            # detecção vem — o secundário, quando ligado e entregando.
            "fpsDoVideo": self._ritmo.fps,
            "deteccaoPeloSecundario": self._secundario_ativo,
            "resolucaoDaDeteccao": self.resolucao_da_deteccao,
            "seguindo": self._seguidor.ligado,
            "vigiaPessoas": self._vigiar_pessoas,
            "vigiaVeiculos": self._vigiar_veiculos,
            "leitorDePlacas": (
                None
                if self._leitor is None
                else ("erro" if self._leitor.erro else "pronto")
            ),
            "fonte": "rtsp" if self._rtsp_url else "yoosee",
            # O painel desenha a zona por cima do vídeo: é como o dono confere
            # se ela ainda cai na grade.
            "zonaDaPorta": [list(p) for p in self._porta.zona] if self._porta else None,
            # Desenhada em vermelho: quem pisa nela dispara a sirene.
            "zonaDeInvasao": (
                [list(p) for p in self._invasao.zona] if self._invasao else None
            ),
            # Cinza: o que fica quase inteiro dentro dela não conta (E3.6).
            "zonaDeIgnorar": [list(p) for p in self._ignorar] if self._ignorar else None,
            # A câmera está na posição em que a zona foi desenhada? `None`
            # enquanto não há referência. O deslocamento é quanto a cena andou
            # — o painel desenha a zona acompanhando.
            "zonaNoLugar": (
                self._ancora.alinhada if self._ancora.referencia is not None else None
            ),
            "zonaDeslocamento": [round(self._ancora.dx, 4), round(self._ancora.dy, 4)],
        }

    def _publicar_estado(self) -> None:
        # Nunca derruba quem chamou: publicar o estado é dizer, não fazer.
        try:
            self._transmitir(protocolo.evento(self.estado()))
        except Exception:  # noqa: BLE001
            traceback.print_exc()

    def _transmitir(
        self, mensagem: bytes | str, *, video: bool = False, chave: bool = False
    ) -> None:
        with self._trava:
            espectadores = list(self._espectadores)
        midia = isinstance(mensagem, bytes)
        for espectador in espectadores:
            # Vídeo e áudio só para quem assiste; evento, para todos.
            if midia and not espectador.quer_video:
                continue
            if espectador.entregar(mensagem, video=video, chave=chave):
                self._forcar_chave.set()

    # --- leitura da DLL ------------------------------------------------------

    def _ler(self) -> None:
        """Só lê e repassa. Ver regra 1 no topo do módulo."""
        try:
            while self._rodando:
                canal = self._canal
                if canal is None:
                    return
                lidos, registros = canal.ler()
                if lidos == 0:
                    time.sleep(0.01)
                    continue
                for payload in registros:
                    if not eh_video(payload):
                        # Áudio: AAC-LC 16 kHz mono em ADTS, repassado como
                        # veio. Não há o que decodificar aqui — quem toca é o
                        # navegador, e só se o dono ligar o som.
                        instante = int((time.monotonic() - self._inicio) * 1000)
                        for quadro in separar_adts(payload):
                            self._transmitir(protocolo.quadro_de_audio(quadro, instante))
                        continue
                    try:
                        self._fila_de_decode.put_nowait(payload)
                    except queue.Full:
                        try:
                            self._fila_de_decode.get_nowait()
                        except queue.Empty:
                            pass
                        self._fila_de_decode.put_nowait(payload)
                        self._descartados += 1
        except Exception as erro:  # noqa: BLE001
            self._falhar(f"a leitura da câmera parou: {erro}")

    # --- decode + encode -----------------------------------------------------

    def _decodificar(self) -> None:
        try:
            decodificador, nome = _criar_decodificador()
        except Exception as erro:  # noqa: BLE001
            self._falhar(str(erro))
            return
        self.decodificador = nome
        print(f"[camera] decode HEVC: {nome}{'' if nome != 'hevc' else ' (SOFTWARE)'}")
        # Os que ainda dá para tentar, se este não abrir (A1, bancada de
        # 2026-10-03: sem NVIDIA a câmera ficava muda com o `hevc_cuvid`).
        candidatos = _decodificadores()
        restantes = candidatos[candidatos.index(nome) + 1 :]
        falhas_seguidas = 0
        algum_quadro = False
        desde_o_vps: list[bytes] = []

        codificador: av.CodecContext | None = None
        formato = "nv12"
        ao_vivo = False
        sincronizado = False
        ultimo_estado = 0.0
        ultimo_quadro = time.monotonic()

        pulando = False
        try:
            while self._rodando:
                try:
                    payload = self._fila_de_decode.get(timeout=0.5)
                except queue.Empty:
                    if time.monotonic() - ultimo_quadro > 15 and self.fase == "ao_vivo":
                        self._falhar("a câmera parou de mandar vídeo")
                        return
                    continue

                # Secundário detectando e ninguém assistindo: o principal nem
                # é decodificado — a leitura segue (a sessão RTSP fica de pé).
                # Quem voltar a assistir começa de um decodificador novo, no
                # próximo VPS: o que veio antes dele referencia o que se pulou.
                if self._secundario_ativo and not self._alguem_assiste and algum_quadro:
                    pulando = True
                    ultimo_quadro = time.monotonic()
                    continue
                if pulando:
                    pulando = False
                    try:
                        decodificador, nome = _criar_decodificador((nome,))
                    except Exception as erro:  # noqa: BLE001
                        self._falhar(str(erro))
                        return
                    sincronizado = False
                    print(f"[camera] {self._nome}: alguém assiste — principal decodificado de novo")

                # Nada entra no decodificador antes do primeiro VPS. Fatia que
                # chega antes dele deixava o parser num estado de onde o IDR
                # seguinte já não o tirava (medido no SAFE_HOUSE).
                if not sincronizado:
                    if tipo_nal_hevc(payload) != 32:
                        continue
                    sincronizado = True

                if not algum_quadro:
                    # Guardado até o primeiro quadro sair: se este decodificador
                    # não abrir, o próximo recomeça daqui, sem esperar outro VPS.
                    if tipo_nal_hevc(payload) == 32:
                        desde_o_vps = []
                    if len(desde_o_vps) < GUARDADOS_ATE_O_PRIMEIRO_QUADRO:
                        desde_o_vps.append(payload)

                try:
                    quadros = [q for p in decodificador.parse(payload) for q in decodificador.decode(p)]
                except Exception as erro:  # noqa: BLE001 — um pacote ruim não derruba o fluxo
                    falhas_seguidas += 1
                    if (
                        not algum_quadro
                        and restantes
                        and falhas_seguidas >= FALHAS_PARA_TROCAR_DE_DECODIFICADOR
                    ):
                        # Nunca deu um quadro e falha em todo pacote: não é
                        # pacote ruim, é decodificador que não abre nesta
                        # máquina. Próximo da lista — o software no fim.
                        anterior = nome
                        try:
                            decodificador, nome = _criar_decodificador(restantes)
                        except Exception as falha:  # noqa: BLE001
                            self._falhar(str(falha))
                            return
                        restantes = restantes[restantes.index(nome) + 1 :]
                        self.decodificador = nome
                        falhas_seguidas = 0
                        # O novo recebe o que chegou desde o último VPS, e não
                        # espera o próximo: numa câmera de intra-refresh, VPS
                        # pode demorar segundos, e cada candidato custaria isso.
                        for guardado in desde_o_vps:
                            try:
                                if [q for p in decodificador.parse(guardado) for q in decodificador.decode(p)]:
                                    algum_quadro = True
                            except Exception:  # noqa: BLE001 — conta como falha deste
                                falhas_seguidas += 1
                        print(
                            f"[camera] decode {anterior} não abriu ({erro}) — usando {nome}"
                            f"{'' if nome != 'hevc' else ' (SOFTWARE)'}"
                        )
                        self._publicar_estado()
                    continue
                falhas_seguidas = 0
                if quadros:
                    algum_quadro = True

                for quadro in quadros:
                    if quadro.is_corrupt:
                        continue
                    ultimo_quadro = time.monotonic()

                    if not ao_vivo:
                        ao_vivo = True
                        self.resolucao = f"{quadro.width}x{quadro.height}"
                        self.fase = "ao_vivo"
                        self.mensagem = "ao vivo"
                        self._publicar_estado()

                    # O vídeo é só para quem assiste. Na vigilância, com o
                    # painel fechado, o quadro decodificado vai direto à
                    # detecção — sem conversão de formato e sem H.264. O
                    # codificador nasce com o primeiro espectador de verdade.
                    # O FPS escolhido no painel (`RitmoDoVideo`): os outros
                    # quadros vão só para a detecção.
                    if self._alguem_assiste and self._ritmo.deixa_passar(
                        ultimo_quadro, forcar=self._forcar_chave.is_set()
                    ):
                        if codificador is None:
                            try:
                                codificador, nome_enc, formato = _criar_codificador(
                                    quadro.width, quadro.height
                                )
                            except Exception as erro:  # noqa: BLE001
                                self._falhar(str(erro))
                                return
                            self.codificador = nome_enc
                            print(
                                f"[camera] encode H.264: {nome_enc}"
                                f"{'' if nome_enc != 'libx264' else ' (SOFTWARE)'} · {self.resolucao}"
                            )
                            self._publicar_estado()
                        self._codificar(codificador, quadro, formato)
                    self._quadros.append(ultimo_quadro)

                    # Com o secundário entregando, a detecção é dele.
                    if self._secundario_ativo:
                        continue
                    # Fila de 1: a detecção sempre pega o quadro mais novo.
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

                agora = time.monotonic()
                if agora - ultimo_estado >= 2.0:
                    ultimo_estado = agora
                    self._publicar_estado()
        finally:
            # Os quadros da GPU (NVDEC) que sobraram nas filas morrem **aqui**,
            # antes do decodificador: soltos depois, pela coleta de lixo de
            # outra thread, apontavam para memória de vídeo já liberada — o
            # access violation que derrubava a ponte inteira ao reabrir uma
            # câmera (ponte-crash.log, 2026-10-02: 6 quedas, todas em
            # "Garbage-collecting").
            self._esvaziar_filas()
            self._esperar_quadro_da_foto()
            quadros = quadro = None  # noqa: F841 — soltos antes do decodificador

    def _codificar(self, codificador: av.CodecContext, quadro: av.VideoFrame, formato: str) -> None:
        if quadro.format.name != formato:
            quadro = quadro.reformat(format=formato)

        instante = int((time.monotonic() - self._inicio) * 1000)
        if instante <= self._ultimo_instante:
            instante = self._ultimo_instante + 1
        self._ultimo_instante = instante

        quadro.pts = instante
        quadro.time_base = Fraction(1, 1000)
        # O tipo de imagem que veio do HEVC não vale para o H.264: a câmera faz
        # intra-refresh e raramente manda I. Quem decide o IDR aqui é o GOP e
        # o pedido de quem acabou de chegar.
        if self._forcar_chave.is_set():
            self._forcar_chave.clear()
            quadro.pict_type = PictureType.I
        else:
            quadro.pict_type = PictureType.NONE

        pessoas = self._pessoas
        identidades = self._identidades
        veiculos = self._veiculos
        rotulos = self._rotulos_de_veiculos
        for pacote in codificador.encode(quadro):
            chave = bool(pacote.is_keyframe)
            self._transmitir(
                protocolo.quadro_de_video(
                    bytes(pacote), instante, chave, pessoas, identidades, veiculos, rotulos
                ),
                video=True,
                chave=chave,
            )

    # --- YOLO ---------------------------------------------------------------

    def _detectar(self) -> None:
        # Só o vídeo (o azulejo do mosaico além do teto do perfil, ou a câmera
        # com o reconhecimento desligado): o YOLO nem é carregado — ~600 MB de
        # placa e o processador dele ficam livres. Carrega quando alguém ligar.
        while self._rodando and not (self._vigiar_pessoas or self._vigiar_veiculos):
            try:
                self._fila_de_deteccao.get(timeout=0.5)
            except queue.Empty:
                pass
        if not self._rodando:
            return
        try:
            motor, aparelho = motor_do_yolo()
            forma = None
            # O modelo do OpenVINO é exportado na forma da imagem: o primeiro
            # quadro diz qual é. O torch não precisa, e carrega já.
            while motor == "openvino" and forma is None and self._rodando:
                try:
                    primeiro = self._fila_de_deteccao.get(timeout=0.5)
                except queue.Empty:
                    continue
                forma = forma_de_entrada(primeiro.height, primeiro.width, TAMANHO_DE_ENTRADA)
                primeiro = None
            if not self._rodando:
                return
            emprestado, da_reserva = _pegar_yolo(motor, aparelho, forma)
        except Exception as erro:  # noqa: BLE001 — sem detecção o vídeo segue
            print(f"[camera] YOLO indisponível ({erro}) — seguindo só com vídeo")
            self.modelo = None
            self._publicar_estado()
            return
        emprestado.dono = self
        self._emprestado = emprestado
        self._trilhas = None
        modelo = emprestado.modelo
        self._argumentos_do_yolo = emprestado.argumentos
        pelo_openvino = emprestado.motor == "openvino"
        self.modelo = Path(MODELO).stem + (" · OpenVINO" if pelo_openvino else "")
        self._capta_fracos = True
        try:
            import torch

            threads = TORCH_THREADS or THREADS_DO_YOLO
            if threads > 0:
                torch.set_num_threads(threads)
            if TORCH_THREADS:
                print(f"[camera] torch com {threads} thread(s) (CAMERA_TORCH_THREADS)")
            if pelo_openvino:
                na_placa = (emprestado.aparelho or "").startswith("GPU")
            else:
                na_placa = torch.cuda.is_available()
            self.yolo_na = "placa" if na_placa else "processador"
        except Exception:  # noqa: BLE001 — só informativo
            self.yolo_na = None
        print(
            f"[camera] YOLO {'reaproveitado' if da_reserva else 'carregado'}: "
            f"{self.modelo} · pessoa ≥ {CONFIANCA_MINIMA:.0%}"
            f" · na {self.yolo_na or '?'}"
            + (f" ({emprestado.aparelho}, {forma[0]}x{forma[1]})" if pelo_openvino and forma else "")
            + (f" · teto {DETECCOES_TOTAIS:g}/s somando as câmeras" if DETECCOES_TOTAIS > 0 else "")
        )
        with _TRAVA_DO_TETO:
            _DETECTANDO.add(self)
        self._publicar_estado()

        if not RECONHECIMENTO:
            # O `essencial`: sem os modelos, todo caminho que reconhece já
            # sabe seguir — a foto cheia sai, sem rosto, roupa nem nome.
            print("[camera] sem reconhecimento (perfil essencial): rosto, roupa e placa desligados")
            self._rostos = None
        else:
            try:
                from .rosto import Rostos

                self._rostos = Rostos()
            except Exception as erro:  # noqa: BLE001 — sem rosto, a foto cheia ainda sai
                print(f"[camera] reconhecimento de rosto indisponível ({erro})")
                self._rostos = None

        falhas = 0
        ultima_deteccao = 0.0
        try:
            while self._rodando:
                try:
                    quadro = self._fila_de_deteccao.get(timeout=0.5)
                except queue.Empty:
                    continue
                # Detecção desligada com o YOLO já carregado: nada a inferir.
                # Um quadro por segundo ainda passa, para a vigia fechar a
                # passagem de quem estava em cena; os outros nem são copiados.
                if (
                    not (self._vigiar_pessoas or self._vigiar_veiculos)
                    and time.monotonic() - ultima_deteccao < 1.0
                ):
                    quadro = None
                    continue
                # O teto do perfil: abaixo do intervalo, o quadro passa sem
                # detecção — o vídeo segue a 15 fps, só o YOLO espera.
                intervalo = _intervalo_de_deteccao(self)
                self._teto_atual = 1.0 / intervalo if intervalo else 0.0
                if intervalo and time.monotonic() - ultima_deteccao < intervalo:
                    quadro = None
                    continue
                ultima_deteccao = time.monotonic()
                try:
                    marca = time.perf_counter()
                    tamanho = (
                        tamanho_da_deteccao(quadro.width, quadro.height, TAMANHO_DE_ENTRADA)
                        if DETECCAO_NO_TAMANHO_DO_MODELO
                        else None
                    )
                    if tamanho is None:
                        bgr = quadro.to_ndarray(format="bgr24")
                    else:
                        # Numa passada: converte e reduz ao tamanho do modelo.
                        # O original fica até o fim deste quadro, para a foto.
                        bgr = quadro.to_ndarray(
                            width=tamanho[0], height=tamanho[1], format="bgr24"
                        )
                        self._quadro_da_foto_solto.clear()
                        self._quadro_da_foto = quadro
                    # A cópia em `bgr` é tudo o que a detecção usa: o quadro da
                    # GPU sai agora, na thread em que o decodificador vive.
                    quadro = None
                    marca = self._metricas.anotar("bgr", marca)
                    self._ultimo_bgr, self._ultimo_bgr_em = bgr, time.monotonic()
                    pessoas, veiculos = self._inferir(modelo, bgr)
                    self._metricas.anotar("track", marca)
                    self._deteccoes.append(time.monotonic())
                except Exception as erro:  # noqa: BLE001 — um quadro ruim não encerra
                    print(f"[camera] detecção falhou num quadro: {erro}")
                    self._soltar_quadro_da_foto()
                    continue
                # Os filtros antes de publicar: a thread do encode desenha o
                # que estiver em `_pessoas`/`_veiculos`, e não pode ver a caixa
                # que vai sumir.
                if self._ignorar is not None:
                    vistas = len(pessoas) + len(veiculos)
                    pessoas = self._tirar_ignorados(pessoas)
                    veiculos = self._tirar_ignorados(veiculos)
                    self._fracos = self._tirar_ignorados(self._fracos)
                    self._ignoradas = vistas - len(pessoas) - len(veiculos)
                else:
                    self._ignoradas = 0
                if self._parados is not None and veiculos:
                    veiculos = self._filtrar_parados(veiculos)
                self._pessoas, self._veiculos = pessoas, veiculos
                if DETECCAO_ADAPTATIVA:
                    # Só o que passou pelos pisos e pelo filtro do parado. As
                    # caixas fracas ficam de fora: a caixa da Garagem, oscilando
                    # em volta de 0,45, deixaria a câmera "ativa" o dia todo.
                    _AGENDA.observar(
                        self, bool(self._pessoas or self._veiculos), time.monotonic()
                    )

                agora = time.monotonic()
                marca = time.perf_counter()
                try:
                    self._depois_da_deteccao(bgr, agora)
                except Exception:  # noqa: BLE001 — um defeito aqui não pode calar o YOLO
                    falhas += 1
                    if falhas <= 3 or falhas % 100 == 0:
                        print(f"[camera] o pós-detecção falhou ({falhas}x):")
                        traceback.print_exc()
                self._metricas.anotar("pós", marca)
                self._soltar_quadro_da_foto()
                linha = self._metricas.linha(self._nome)
                if linha is not None:
                    # À vista na medição: este período foi sem codificar vídeo?
                    # E, na branch aux, o que estava ligado — para a medição
                    # dizer sozinha com o que foi feita.
                    extras = [
                        *(["sem vídeo"] if not self._alguem_assiste else []),
                        *(
                            [f"vídeo {self._ritmo.fps}/s"]
                            if self._alguem_assiste and self._ritmo.fps
                            else []
                        ),
                        *(
                            [f"teto {self._teto_atual:.1f}/s adaptativo"]
                            if DETECCAO_ADAPTATIVA
                            else []
                        ),
                        *(
                            [f"secundário {self.resolucao_da_deteccao}"]
                            if self._secundario_ativo
                            else []
                        ),
                        *(["YOLO compartilhado"] if emprestado.dividido else []),
                        *(
                            [f"{self._parados.retidos} parado(s) ignorado(s)"]
                            if self._parados is not None and self._parados.retidos
                            else []
                        ),
                        *(
                            [f"{self._ignoradas} na zona de ignorar"]
                            if self._ignoradas
                            else []
                        ),
                    ]
                    print(" · ".join([linha, *extras]))
        finally:
            with _TRAVA_DO_TETO:
                _DETECTANDO.discard(self)
            _AGENDA.esquecer(self)
            self._soltar_quadro_da_foto()
            self._ultimo_bgr = None
            self._pessoas = []
            self._veiculos = []
            self._trilhas = None
            self._emprestado = None
            # De volta à reserva, e não solto: ver `_YoloEmprestado`.
            del modelo
            _devolver_yolo(emprestado)

    def miniatura(self, agora: float | None = None) -> bytes | None:
        """O último quadro da detecção em JPEG pequeno — a foto do mosaico do
        console do `essencial` (spec E5), pedida pela API a cada poucos
        segundos, e só com o mosaico na tela.

        Sem detecção rodando (câmera só com vídeo, ou parada) ou com o quadro
        velho, nada: a foto nunca liga a câmera nem o YOLO. Chamada da thread
        dos pedidos; o array não é alterado por ninguém depois de pronto.
        """
        bgr = self._ultimo_bgr
        agora = time.monotonic() if agora is None else agora
        if bgr is None or agora - self._ultimo_bgr_em > MINIATURA_VALE_S:
            return None
        import cv2

        altura, largura = bgr.shape[:2]
        if largura > LARGURA_DA_MINIATURA:
            nova_altura = max(2, round(altura * LARGURA_DA_MINIATURA / largura))
            bgr = cv2.resize(
                bgr, (LARGURA_DA_MINIATURA, nova_altura), interpolation=cv2.INTER_AREA
            )
        ok, jpeg = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, QUALIDADE_DA_MINIATURA])
        return jpeg.tobytes() if ok else None

    def _cheio(self, bgr):  # noqa: ANN001, ANN202
        """O quadro em tamanho original, para virar foto (E3.2).

        Com a detecção no tamanho do modelo, o `bgr` da detecção é pequeno
        (640x360). A foto do aviso continua cheia: o quadro original é
        convertido aqui, uma vez por quadro, e só quando ele vai ser guardado
        como candidato a foto. Sem a variável, devolve o próprio `bgr`.
        """
        quadro = self._quadro_da_foto
        if quadro is None:
            return bgr
        if self._bgr_cheio is None:
            marca = time.perf_counter()
            self._bgr_cheio = quadro.to_ndarray(format="bgr24")
            self._metricas.anotar("bgr cheio", marca)
        return self._bgr_cheio

    def _soltar_quadro_da_foto(self) -> None:
        """O quadro original sai na thread da detecção, ao fim de cada quadro."""
        self._quadro_da_foto = None
        self._bgr_cheio = None
        self._quadro_da_foto_solto.set()

    def _esperar_quadro_da_foto(self, prazo_s: float = 2.0) -> bool:
        """Antes de um decodificador morrer: o quadro original guardado para a
        foto (E3.2) é dele, e não pode sobreviver a ele — a regra do
        `_decodificar` (2026-10-02). A detecção o solta ao fim de cada quadro;
        aqui só se espera, com prazo. Sem a variável, nada é guardado e volta
        na hora.
        """
        return self._quadro_da_foto_solto.wait(prazo_s)

    def _filtrar_parados(self, veiculos: list[Pessoa]) -> list[Pessoa]:
        """Tira o "veículo" que nunca andou (`objetos_parados.py`)."""
        parados = self._parados
        if parados is None:
            return veiculos
        soltos = parados.filtrar(veiculos, time.monotonic())
        for caixa in parados.novos_retidos:
            print(
                f"[camera] {self._nome}: {rotulo_do_veiculo(caixa)} parado desde que apareceu "
                f"(x={caixa.x:.2f}, y={caixa.y:.2f}) — ignorado até se mexer"
            )
        return soltos

    def _antes_do_rastreador(self, preditor) -> None:  # noqa: ANN001
        """Guarda os veículos abaixo do piso e devolve ao rastreador só o de sempre.

        O `track` roda com o piso do relance (0,10) para o YOLO entregar o
        carro borrado da noite; daqui para baixo, tudo que está abaixo de
        `CONFIANCA_DO_RASTREADOR` sai do resultado — o rastreador, as trilhas e
        as pessoas ficam exatamente como eram com o piso de 0,25.
        """
        resultado = preditor.results[0]
        caixas = resultado.boxes
        fracos: list[Pessoa] = []
        if caixas is not None and len(caixas):
            altura, largura = resultado.orig_shape
            for (x1, y1, x2, y2), confianca, classe in zip(
                caixas.xyxy.tolist(), caixas.conf.tolist(), caixas.cls.tolist(), strict=False
            ):
                if int(classe) in CLASSES_DE_VEICULO and confianca < CONFIANCA_DO_VEICULO:
                    fracos.append(
                        Pessoa(
                            x=x1 / largura,
                            y=y1 / altura,
                            w=(x2 - x1) / largura,
                            h=(y2 - y1) / altura,
                            confianca=float(confianca),
                            classe=TIPO_DA_CLASSE[int(classe)],
                        )
                    )
            fortes = caixas.conf >= CONFIANCA_DO_RASTREADOR
            if not bool(fortes.all()):
                preditor.results[0] = resultado[fortes]
        self._fracos = fracos

    def _espera_da_saida(self, pessoas: list[Pessoa]) -> float | None:
        """Quanto esperar para dizer que saíram, se sumirem **daqui**.

        Todos na zona da porta: entraram em casa, 2 s — é o que faz a frase
        "saiu da entrada" vir na hora, e não 10 s depois (pedido do Jose em
        2026-10-03). Todos na porta ou na borda da imagem: 3 s. Alguém no meio
        da cena: `None`, a espera longa do `VigiaDePessoa`.
        """
        if not pessoas:
            return None
        na_porta = [self._na_zona(p)["naPorta"] for p in pessoas]
        if all(na_porta):
            return VigiaDePessoa.SAIDA_PELA_PORTA_S
        if all(porta or not pessoa_inteira(p) for porta, p in zip(na_porta, pessoas, strict=True)):
            return VigiaDePessoa.SAIDA_PELA_BORDA_S
        return None

    def _depois_da_deteccao(self, bgr, agora: float) -> None:  # noqa: ANN001
        """Nomes, seguir, zona, campainha, fotos e saída — a cada quadro detectado."""
        if self._identidades:
            self._lembrar_onde_sumiu(agora)
            antes = self._identidades
            self._identidades = herdar_identidade(
                antes, self._pessoas, self._nomeada_vista, agora
            )
            if self._identidades is not antes and antes.keys() & self._com_rosto:
                # O nome pelo rosto passou de trilha: a certeza vai junto.
                self._com_rosto = self._com_rosto | self._identidades.keys()
        self._seguir(self._pessoas, agora)
        self._conferir_posicao(bgr, agora)
        if self._coleta is not None:
            # O dono parado na porta para o cadastro: a campainha cala.
            self._coletar(bgr, self._pessoas, agora)
        else:
            self._vigiar_porta(self._pessoas, agora)
        mudanca = self._vigia.observar(
            bool(self._pessoas), agora, espera_s=self._espera_da_saida(self._pessoas)
        )
        if isinstance(mudanca, Chegada):
            # A detecção sai na hora — é o push imediato. A foto espera.
            self._avisar_chegada(self._pessoas)
            self._espera.comecar(agora)
            self._candidato = None
            self._escolha.concluir()
            self._melhor = None

        marca = time.perf_counter()
        if self._espera.pendente:
            self._talvez_fotografar(bgr, self._pessoas, agora)
            # Só quando houve trabalho: o p50 do rosto não se dilui em zeros.
            if time.perf_counter() - marca > 0.005:
                self._metricas.anotar("foto", marca)
        else:
            self._rever_rostos(bgr, self._pessoas, agora)
            if time.perf_counter() - marca > 0.005:
                self._metricas.anotar("rosto", marca)

        if isinstance(mudanca, Saida):
            # Saiu antes de entrar por inteiro: a foto é a melhor que houve.
            if self._espera.pendente:
                self._fotografar_melhor()
            # A próxima passagem começa sem nome: pode ser outra pessoa.
            self._identidades = {}
            self._nomeada_vista = None
            self._com_rosto = set()
            self._revistas = {}
            self._roupas_revistas = {}
            print(f"[camera] a pessoa saiu depois de {mudanca.duracao_s:.0f}s")
            self._transmitir(
                protocolo.evento(
                    {"tipo": "pessoa_saiu", "duracaoS": round(mudanca.duracao_s, 1)}
                )
            )

        marca = time.perf_counter()
        self._acompanhar_veiculos(bgr, agora)
        if time.perf_counter() - marca > 0.005:
            self._metricas.anotar("veículos", marca)

    # --- veículos -----------------------------------------------------------

    def _acompanhar_veiculos(self, bgr, agora: float) -> None:  # noqa: ANN001
        """Chegada, placa, foto e saída de cada veículo — a cada quadro detectado.

        1. **Chegou** (`veiculo`): o push sai na hora, sem placa.
        2. **Foto** (`veiculo_foto`): quando a placa foi lida com certeza e o
           veículo está inteiro no quadro, ou no prazo com o melhor que houve.
           Leva a foto, a placa ampliada, a placa lida e a cor.
        3. **Placa depois da foto** (`veiculo_placa`): o carro que entra de
           lado e só mostra a placa depois.
        4. **Saiu** (`veiculo_saiu`), com quanto tempo ficou.
        """
        if not self._vigiar_veiculos:
            return
        # Perfil `essencial`: nem o leitor de placas (fast-alpr, ~100 ms de
        # CPU por leitura) sobe. O veículo é avisado e fotografado sem placa.
        if self._leitor is None and RECONHECIMENTO:
            self._leitor = LeitorDePlacas.do_processo()
        vigia = self._vigia_de_veiculos

        for leitura, veiculo, quadro in self._leitor.colher(self) if self._leitor else ():
            passagem = vigia.da_trilha(veiculo.id)
            if passagem is None or leitura is None:
                continue
            passagem.votacao.votar(leitura)
            vencedora = passagem.votacao.vencedora()
            melhor = passagem.melhor_leitura
            if (
                vencedora is not None
                and leitura.placa == vencedora[0]
                and (
                    melhor is None
                    or melhor[0].placa != vencedora[0]
                    or leitura.confianca > melhor[0].confianca
                )
            ):
                passagem.melhor_leitura = (leitura, quadro)

        chegadas, saidas = vigia.observar(self._veiculos, agora)

        # O veículo de relance: confirmado pela soma de nota fraca e movimento.
        de_relance = [p for p in vigia.passagens.values() if p.de_relance]
        if self._fracos:
            for passagem in de_relance:
                passagem.ultima_vista = agora  # ainda passando: a saída espera
        passou = None if de_relance else self._relance.observar(self._fracos, agora)
        if passou is not None:
            caixa, primeira_vista = passou
            passagem = vigia.de_relance(caixa, primeira_vista, agora)
            passagem.candidato = (qualidade_da_foto(caixa), self._cheio(bgr), [caixa], caixa)
            print(
                f"[camera] {rotulo_do_veiculo(caixa)} de relance — "
                "nota fraca, mas atravessando a cena"
            )
            self._transmitir(
                protocolo.evento(
                    {
                        "tipo": "veiculo",
                        "passagem": passagem.numero,
                        "classe": caixa.classe,
                        "confianca": round(caixa.confianca, 3),
                        "trilha": None,
                        "deRelance": True,
                    }
                )
            )
            self._fotografar_veiculo(passagem)

        for passagem in chegadas:
            caixa = passagem.caixa
            print(
                f"[camera] {rotulo_do_veiculo(caixa)} identificado"
                + (" — lendo a placa" if self._leitor else "")
            )
            self._transmitir(
                protocolo.evento(
                    {
                        "tipo": "veiculo",
                        "passagem": passagem.numero,
                        "classe": caixa.classe,
                        "confianca": round(caixa.confianca, 3),
                        "trilha": caixa.id,
                    }
                )
            )

        presentes: dict[int, Pessoa] = {v.id: v for v in self._veiculos if v.id is not None}
        rotulos: dict[int, protocolo.RotuloDeVeiculo] = {}
        pedir: list[tuple[PassagemDeVeiculo, Pessoa]] = []
        for passagem in list(vigia.passagens.values()):
            if not passagem.confirmada:
                continue
            caixa = next((presentes[t] for t in passagem.trilhas if t in presentes), None)
            if caixa is not None:
                nota = qualidade_da_foto(caixa)
                if passagem.candidato is None or nota > passagem.candidato[0]:
                    passagem.candidato = (nota, self._cheio(bgr), self._veiculos, caixa)
                certa = passagem.votacao.certa()
                limite = LEITURAS_DEPOIS_DE_CERTA if certa else LEITURAS_POR_VEICULO
                if self._leitor is not None and passagem.leituras_pedidas < limite:
                    pedir.append((passagem, caixa))
                if passagem.rotulo is not None and caixa.id is not None:
                    rotulos[caixa.id] = passagem.rotulo
            if not passagem.fotografada:
                # Sem leitor, não há placa a esperar: a foto sai quando o
                # veículo está inteiro no quadro.
                pronta = (
                    caixa is not None
                    and (passagem.votacao.certa() or self._leitor is None)
                    and pessoa_inteira(caixa)
                )
                if pronta or agora - passagem.inicio >= PRAZO_DA_FOTO_DO_VEICULO_S:
                    self._fotografar_veiculo(passagem)
            elif passagem.votacao.certa():
                vencedora = passagem.votacao.vencedora()
                if vencedora is not None and vencedora[0] != passagem.placa_avisada:
                    self._avisar_placa(passagem)
        self._rotulos_de_veiculos = rotulos

        # Um pedido de OCR por vez, para o veículo esperando há mais tempo.
        if (
            self._leitor is not None
            and pedir
            and agora - self._ultima_placa_pedida >= INTERVALO_DE_PLACA_S
        ):
            passagem, caixa = min(pedir, key=lambda par: par[0].ultima_leitura_pedida)
            self._ultima_placa_pedida = agora
            passagem.ultima_leitura_pedida = agora
            passagem.leituras_pedidas += 1
            self._leitor.pedir(self, bgr, caixa)

        for passagem, duracao in saidas:
            if not passagem.fotografada:
                self._fotografar_veiculo(passagem)
            vencedora = passagem.votacao.vencedora()
            print(f"[camera] o veículo {passagem.numero} saiu depois de {duracao:.0f}s")
            self._transmitir(
                protocolo.evento(
                    {
                        "tipo": "veiculo_saiu",
                        "passagem": passagem.numero,
                        "duracaoS": round(duracao, 1),
                        "placa": vencedora[0] if vencedora else None,
                    }
                )
            )

    def _fotografar_veiculo(self, passagem: PassagemDeVeiculo) -> None:
        """As duas fotos do veículo — **uma vez** — com a placa e a cor."""
        passagem.fotografada = True
        if passagem.candidato is None:
            return
        _, bgr, veiculos, alvo = passagem.candidato
        foto = ampliada = None
        ampliada_e_placa = False
        try:
            foto = base64.b64encode(fotografar(bgr, list(veiculos))).decode("ascii")
        except Exception as erro:  # noqa: BLE001 — sem foto o aviso ainda sai
            print(f"[camera] a foto do veículo falhou: {erro}")
        cor = None
        # Perfil `essencial` (pedido do Jose em 2026-10-07): só a foto do
        # quadro com a caixa — sem a ampliada e sem a cor (k-médias), que são
        # descrição e custam processador. "Carro identificado" basta.
        if RECONHECIMENTO:
            try:
                if passagem.melhor_leitura is not None:
                    leitura, quadro = passagem.melhor_leitura
                    ampliada = _b64(ampliar_placa(quadro, leitura.caixa))
                    ampliada_e_placa = True
                else:
                    ampliada = _b64(ampliar_veiculo(bgr, alvo))
            except Exception as erro:  # noqa: BLE001
                print(f"[camera] a ampliada do veículo falhou: {erro}")
            try:
                cor = cor_do_veiculo(bgr, alvo)
            except Exception:  # noqa: BLE001 — a cor é descrição, não pode derrubar o aviso
                cor = None
        vencedora = passagem.votacao.vencedora()
        certa = passagem.votacao.certa()
        passagem.cor = cor
        if certa and vencedora is not None:
            passagem.placa_avisada = vencedora[0]
            passagem.rotulo = {
                **(passagem.rotulo or {}),
                "p": vencedora[0],
                **({"o": cor} if cor else {}),
            }
        print(
            f"[camera] foto do veículo {passagem.numero}: "
            f"{vencedora[0] if vencedora else 'placa ilegível'}"
            f"{'' if certa or vencedora is None else ' (incerta)'}, {cor or 'cor ?'}"
        )
        self._transmitir(
            protocolo.evento(
                {
                    "tipo": "veiculo_foto",
                    "passagem": passagem.numero,
                    "classe": alvo.classe,
                    "confianca": round(alvo.confianca, 3),
                    "trilha": alvo.id,
                    "foto": foto,
                    "ampliada": ampliada,
                    "ampliadaEPlaca": ampliada_e_placa,
                    "placa": vencedora[0] if vencedora else None,
                    "placaCerta": certa,
                    "certezaDaPlaca": vencedora[1] if vencedora else None,
                    "leituras": vencedora[2] if vencedora else 0,
                    "cor": cor,
                    # Todos os veículos desta foto, pelo número da passagem de
                    # cada um: o dono dá nome a cada um, e não só ao da foto
                    # (2026-10-05: o caminhão e o Palio no mesmo quadro).
                    "veiculos": self._veiculos_da_foto(veiculos),
                }
            )
        )

    def _veiculos_da_foto(self, veiculos) -> list[dict]:  # noqa: ANN001
        lista: list[dict] = []
        for veiculo in veiculos:
            dono = self._vigia_de_veiculos.da_trilha(veiculo.id)
            if dono is None:
                continue
            lista.append(
                {
                    "passagem": dono.numero,
                    "x": round(veiculo.x, 4),
                    "y": round(veiculo.y, 4),
                    "w": round(veiculo.w, 4),
                    "h": round(veiculo.h, 4),
                    "confianca": round(veiculo.confianca, 3),
                }
            )
        return lista

    def _avisar_placa(self, passagem: PassagemDeVeiculo) -> None:
        """A placa ficou certa depois da foto: vai à API com a ampliada dela."""
        vencedora = passagem.votacao.vencedora()
        if vencedora is None:
            return
        passagem.placa_avisada = vencedora[0]
        passagem.rotulo = {
            **(passagem.rotulo or ({"o": passagem.cor} if passagem.cor else {})),
            "p": vencedora[0],
        }
        ampliada = None
        if passagem.melhor_leitura is not None:
            leitura, quadro = passagem.melhor_leitura
            try:
                ampliada = _b64(ampliar_placa(quadro, leitura.caixa))
            except Exception:  # noqa: BLE001
                ampliada = None
        print(f"[camera] placa do veículo {passagem.numero} lida depois da foto: {vencedora[0]}")
        self._transmitir(
            protocolo.evento(
                {
                    "tipo": "veiculo_placa",
                    "passagem": passagem.numero,
                    "placa": vencedora[0],
                    "certezaDaPlaca": vencedora[1],
                    "leituras": vencedora[2],
                    "ampliada": ampliada,
                }
            )
        )

    def _seguir(self, pessoas: list[Pessoa], agora: float) -> None:
        decisao = self._seguidor.decidir(pessoas, agora)
        if isinstance(decisao, FimDoSeguir):
            print(f"[camera] parou de seguir: {decisao.motivo}")
            self._transmitir(
                protocolo.evento(
                    {"tipo": "seguindo", "ligado": False, "motivo": decisao.motivo}
                )
            )
            self._publicar_estado()
        elif decisao is not None:
            self.mover(decisao)

    def _vigiar_porta(self, pessoas: list[Pessoa], agora: float) -> None:
        """A campainha: alguém chegou à grade da varanda vindo da rua.

        Calada enquanto segue alguém — com a câmera girada, a zona desenhada no
        enquadramento de sempre cai em outro chão.
        """
        if (self._porta is None and self._invasao is None) or self._seguidor.ligado:
            return
        # Câmera girada: a zona cairia em outro chão. Calada até voltar.
        if self._ancora.referencia is not None and not self._ancora.alinhada:
            return
        # No lugar, mas com o pequeno desvio do motor: os pés voltam ao chão
        # em que a zona foi desenhada.
        dx, dy = self._ancora.dx, self._ancora.dy
        if dx or dy:
            pessoas = [replace(p, x=p.x - dx, y=p.y - dy) for p in pessoas]
        for vigia, tipo, onde in (
            (self._porta, "pessoa_na_porta", "na porta"),
            (self._invasao, "pessoa_invadiu", "na zona de invasão"),
        ):
            if vigia is None:
                continue
            pisou = vigia.observar(pessoas, agora)
            if pisou is None:
                continue
            identidade = self._identidades.get(pisou.trilha)
            print(
                f"[camera] {'invasão' if tipo == 'pessoa_invadiu' else 'campainha'}: "
                f"{identidade[0] if identidade else 'alguém'} {onde} ({pisou.motivo})"
            )
            self._transmitir(
                protocolo.evento(
                    {
                        "tipo": tipo,
                        "trilha": pisou.trilha,
                        "motivo": pisou.motivo,
                        # Quem o overlay já chama pelo nome nesta trilha, se alguém.
                        "nome": identidade[0] if identidade else None,
                    }
                )
            )

    def _na_zona(self, pessoa: Pessoa) -> dict[str, bool]:
        """Se a pessoa está **agora** na zona da campainha e na da invasão.

        Vai junto da foto e do rosto revisto: o nome que chega com ela ainda na
        zona é dito com a frase da campainha — "José Francisco está na
        entrada" (pedido do Jose em 2026-10-03, MELHORIA_3.mp4). Com a câmera
        girada, a zona não vale, e a resposta é não.
        """
        if self._ancora.referencia is not None and not self._ancora.alinhada:
            return {"naPorta": False, "naInvasao": False}
        dx, dy = self._ancora.dx, self._ancora.dy
        no_lugar = replace(pessoa, x=pessoa.x - dx, y=pessoa.y - dy) if dx or dy else pessoa
        return {
            "naPorta": bool(self._porta and encosta(no_lugar, self._porta.zona)),
            "naInvasao": bool(self._invasao and encosta(no_lugar, self._invasao.zona)),
        }

    def _avisar_chegada(self, pessoas: list[Pessoa]) -> None:
        """A detecção, na hora: é ela que vira o push imediato."""
        mais_certa = max(pessoas, key=lambda p: p.confianca)
        print(f"[camera] pessoa identificada ({mais_certa.confianca:.0%}) — esperando a foto")
        self._transmitir(
            protocolo.evento(
                {
                    "tipo": "pessoa",
                    "confianca": round(mais_certa.confianca, 3),
                    "quantidade": len(pessoas),
                }
            )
        )

    def _talvez_fotografar(self, bgr, pessoas: list[Pessoa], agora: float) -> None:  # noqa: ANN001
        """Guarda o melhor quadro e fotografa quando a pessoa está inteira.

        O `bgr` de cada quadro já é um array novo (`to_ndarray`), então guardar
        a referência não copia 6MB por quadro.
        """
        if pessoas:
            mais_certa = max(pessoas, key=lambda p: p.confianca)
            nota = qualidade_da_foto(mais_certa)
            if self._candidato is None or nota > self._candidato[0]:
                self._candidato = (nota, self._cheio(bgr), pessoas)
            # Sem modelos de rosto não há rosto a esperar assentar: a foto sai
            # assim que a pessoa está inteira no quadro.
            if self._rostos is None and self._espera.pronta(pessoas):
                self._fotografar(self._cheio(bgr), pessoas, mais_certa)
                return
            # Inteira no quadro: a foto ainda espera o rosto assentar — até 2 s,
            # ou meio segundo se ninguém mostra o rosto (`EscolhaDoRosto`).
            if self._escolha.aberta or self._espera.pronta(pessoas):
                analise = None
                if self._rostos is not None:
                    try:
                        analise = self._rostos.analisar(bgr, mais_certa)
                    except Exception as erro:  # noqa: BLE001 — sem rosto, a foto ainda sai
                        print(f"[camera] o recorte da pessoa falhou: {erro}")
                melhorou, fotografar_agora = self._escolha.observar(
                    agora,
                    mais_certa,
                    analise.qualidade if analise is not None else None,
                    analise.assinatura if analise is not None else None,
                )
                if melhorou or self._melhor is None:
                    self._melhor = (self._cheio(bgr), pessoas, mais_certa, analise)
                if fotografar_agora:
                    self._fotografar_melhor()
                    return
        if self._espera.vencida(agora):
            self._fotografar_melhor()

    def _fotografar_melhor(self) -> None:
        if self._melhor is not None:
            bgr, pessoas, fotografada, analise = self._melhor
            self._fotografar(
                bgr, pessoas, fotografada, analise, self._escolha.firmeza_do_melhor
            )
        elif self._candidato is not None:
            _, bgr, pessoas = self._candidato
            self._fotografar(bgr, pessoas)
        else:
            self._espera.concluir()

    def _fotografar(  # noqa: PLR0913
        self,
        bgr,  # noqa: ANN001
        pessoas: list[Pessoa],
        fotografada: Pessoa | None = None,
        analise=None,  # noqa: ANN001 — rosto.Rosto, já feita pela escolha do quadro
        firmeza: float = 0.0,
    ) -> None:
        """As duas fotos da passagem — **uma vez** — e as assinaturas.

        A original com as caixas desenhadas; a segunda é o rosto de perto ou, sem
        rosto de frente, a pessoa inteira ampliada. As assinaturas (rosto e
        aparência) seguem para a API, que é quem reconhece.

        `firmeza` é a do quadro escolhido (rosto parado e igual ao anterior): só
        com ela alta a foto vai para a IA que redesenha o rosto.
        """
        self._espera.concluir()
        self._escolha.concluir()
        self._candidato = None
        self._melhor = None
        mais_certa = fotografada or max(pessoas, key=lambda p: p.confianca)
        # Quem está no quadro sem número do rastreador (ele ainda não firmou a
        # trilha) ganha um número negativo, só desta foto: sem ele, a pessoa
        # não tinha caixa nem cartão — o motociclista de 67% do Canal 1
        # (2026-10-05). Negativo nunca colide com uma trilha de verdade.
        numerados: list[Pessoa] = []
        for indice, pessoa in enumerate(pessoas):
            numerados.append(
                pessoa if pessoa.id is not None else replace(pessoa, id=-(indice + 1))
            )
        mais_certa = next(
            (n for p, n in zip(pessoas, numerados, strict=True) if p is mais_certa),
            mais_certa,
        )
        pessoas = numerados
        foto = None
        try:
            foto = base64.b64encode(fotografar(bgr, pessoas)).decode("ascii")
        except Exception as erro:  # noqa: BLE001 — sem foto o aviso ainda sai
            print(f"[camera] a foto falhou: {erro}")

        rosto = None
        assinatura = None
        aparencia = None
        if analise is None and self._rostos is not None:
            try:
                analise = self._rostos.analisar(bgr, mais_certa)
            except Exception as erro:  # noqa: BLE001 — sem recorte o aviso ainda sai
                print(f"[camera] o recorte da pessoa falhou: {erro}")
        if analise is not None:
            rosto = base64.b64encode(analise.jpeg).decode("ascii")
            assinatura = analise.assinatura
            aparencia = analise.aparencia

        print(
            f"[camera] foto tirada ({'inteira' if pessoa_inteira(mais_certa) else 'melhor quadro'}"
            f"{', rosto visível' if assinatura is not None else ', sem rosto de frente'}"
            f"{f', qualidade {analise.qualidade:.2f}' if analise and analise.qualidade is not None else ''}"
            f", firmeza {firmeza:.2f})"
        )
        self._transmitir(
            protocolo.evento(
                {
                    "tipo": "pessoa_foto",
                    "foto": foto,
                    "rosto": rosto,
                    "assinatura": assinatura,
                    "aparencia": aparencia,
                    **_biometria(analise),
                    # A trilha do fotografado: é nela que a API pendura o nome,
                    # se reconhecer.
                    "trilha": mais_certa.id,
                    **self._na_zona(mais_certa),
                    # Sem reconhecimento não há quem nomear: a lista não sai.
                    "pessoas": (
                        self._pessoas_da_foto(bgr, pessoas, mais_certa) if RECONHECIMENTO else []
                    ),
                }
            )
        )
        from .rosto import FIRMEZA_PARA_MELHORAR, MELHORADOR_LIGADO, QUALIDADE_PARA_MELHORAR

        if (
            MELHORADOR_LIGADO
            and analise is not None
            and analise.marcos is not None
            and (analise.qualidade or 0) >= QUALIDADE_PARA_MELHORAR
            and firmeza >= FIRMEZA_PARA_MELHORAR
        ):
            # ~1 s de CPU: fora da thread da detecção, que é a da campainha.
            marcos = analise.marcos
            threading.Thread(
                target=self._melhorar_rosto, args=(bgr, marcos), name="camera-ia", daemon=True
            ).start()

    def _pessoas_da_foto(self, bgr, pessoas: list[Pessoa], fotografada: Pessoa) -> list[dict]:  # noqa: ANN001
        """Todos os que estão na foto — para o dono dar nome a cada um.

        Pedido do Jose em 2026-10-05: com duas pessoas atrás do balcão, a foto
        só deixava nomear uma. De cada pessoa vai a caixa (é onde a tela deixa
        clicar) e, dos que não são o fotografado — esse já vai no evento —, o
        rosto e a roupa tirados **deste mesmo quadro** (~20 ms cada).

        Até `PESSOAS_NA_FOTO`, as de maior confiança: uma multidão não vira
        dezenas de análises na thread da detecção.
        """
        lista: list[dict] = []
        for pessoa in sorted(pessoas, key=lambda p: -p.confianca)[:PESSOAS_NA_FOTO]:
            if pessoa.id is None:
                continue
            item: dict = {
                "trilha": pessoa.id,
                "x": round(pessoa.x, 4),
                "y": round(pessoa.y, 4),
                "w": round(pessoa.w, 4),
                "h": round(pessoa.h, 4),
                # A confiança que a foto escreve na caixa: o cartão repete
                # ("Pessoa 85%") para o dono achar quem é quem.
                "confianca": round(pessoa.confianca, 3),
            }
            if pessoa.id != fotografada.id and self._rostos is not None:
                try:
                    analise = self._rostos.analisar(bgr, pessoa)
                except Exception as erro:  # noqa: BLE001 — a caixa ainda vai
                    print(f"[camera] o recorte de outra pessoa da foto falhou: {erro}")
                    analise = None
                if analise is not None:
                    item |= {
                        "assinatura": analise.assinatura,
                        "aparencia": analise.aparencia,
                        **_biometria(analise),
                    }
            lista.append(item)
        return lista

    def _melhorar_rosto(self, bgr, marcos) -> None:  # noqa: ANN001
        """O rosto da foto refeito pelo GFPGAN — só para ver (`rosto.melhorar`)."""
        from .rosto import melhorar

        inicio = time.monotonic()
        try:
            jpeg = melhorar(bgr, marcos)
        except Exception as erro:  # noqa: BLE001 — a foto normal já saiu
            print(f"[camera] o rosto melhorado falhou: {erro}")
            return
        if jpeg is None:
            return
        print(f"[camera] rosto melhorado por IA em {time.monotonic() - inicio:.1f}s")
        self._transmitir(
            protocolo.evento(
                {"tipo": "pessoa_rosto_ia", "jpeg": base64.b64encode(jpeg).decode("ascii")}
            )
        )

    def _vestir_trilhas(self, modelo) -> None:  # noqa: ANN001
        """Põe no preditor compartilhado o rastreador desta câmera.

        Sem rastreador ainda (a primeira detecção da câmera), tira o da câmera
        anterior: o `on_predict_start` do ultralytics só cria um novo quando o
        preditor não tem nenhum (`hasattr(predictor, "trackers")` com
        `persist=True`). O primeiro `track` do processo ainda não tem preditor —
        ele nasce dentro da chamada, já com o rastreador certo.
        """
        preditor = getattr(modelo, "predictor", None)
        if preditor is None:
            return
        if self._trilhas is None:
            if hasattr(preditor, "trackers"):
                del preditor.trackers
        else:
            preditor.trackers = self._trilhas

    # --- secundário do DVR (branch aux) --------------------------------------

    def _fechar_secundario(self) -> None:
        canal = self._canal_secundario
        self._canal_secundario = None
        self._secundario_ativo = False
        if canal is not None:
            try:
                canal.fechar()
            except Exception as erro:  # noqa: BLE001 — encerrar nunca trava
                print(f"[camera] fechar o secundário falhou: {erro}")

    def _detectar_pelo_secundario(self) -> None:
        """Lê e decodifica o secundário do DVR, e alimenta só a detecção.

        Sobe depois do principal e fica à parte dele: qualquer falha aqui
        devolve a detecção ao principal (`_secundario_ativo` falso) e tenta de
        novo em `ESPERA_DO_SECUNDARIO_S`. O vídeo de quem assiste nunca passa
        por aqui.
        """
        url = self._url_do_secundario
        if not url:
            return
        while self._rodando:
            try:
                self._rodar_secundario(url)
            except Exception as erro:  # noqa: BLE001 — volta ao principal, não derruba a câmera
                if self._rodando:
                    print(
                        f"[camera] {self._nome}: secundário indisponível "
                        f"({sem_senha(str(erro))}) — detecção pelo principal"
                    )
            finally:
                self._fechar_secundario()
                self._publicar_estado()
            prazo = time.monotonic() + ESPERA_DO_SECUNDARIO_S
            while self._rodando and time.monotonic() < prazo:
                time.sleep(0.5)

    def _rodar_secundario(self, url: str) -> None:
        try:
            self._decodificar_secundario(url)
        finally:
            # Antes do decodificador morrer: quadro dele parado na fila da
            # detecção não pode sobreviver a ele (a regra do `_decodificar`).
            if self._secundario_ativo or self._quadros_do_secundario:
                try:
                    self._fila_de_deteccao.get_nowait()
                except queue.Empty:
                    pass
                self._esperar_quadro_da_foto()

    def _decodificar_secundario(self, url: str) -> None:
        canal = CanalRtsp(url, self._rtsp_transporte, codecs=("hevc", "h264"))
        canal.abrir()
        if not self._rodando:
            canal.fechar()
            return
        self._canal_secundario = canal
        codec = canal.codec
        candidatos = decodificadores_para(codec, _decodificadores())
        decodificador, nome = _criar_decodificador(candidatos)
        restantes = candidatos[candidatos.index(nome) + 1 :]
        sincronizado = False
        falhas = 0
        algum = False
        ultimo = time.monotonic()
        print(f"[camera] {self._nome}: secundário aberto ({codec}, decode {nome})")
        while self._rodando and self._canal_secundario is canal:
            lidos, registros = canal.ler()
            if lidos == 0:
                if time.monotonic() - ultimo > SEM_VIDEO_S:
                    raise RuntimeError(f"sem quadro do secundário há {SEM_VIDEO_S:.0f}s")
                time.sleep(0.01)
                continue
            for payload in registros:
                if not sincronizado:
                    if not eh_partida(payload, codec):
                        continue
                    sincronizado = True
                try:
                    quadros = [q for p in decodificador.parse(payload) for q in decodificador.decode(p)]
                except Exception:  # noqa: BLE001 — um pacote ruim não derruba
                    falhas += 1
                    if not algum and falhas >= FALHAS_PARA_TROCAR_DE_DECODIFICADOR:
                        if not restantes:
                            raise
                        decodificador, nome = _criar_decodificador(restantes)
                        restantes = restantes[restantes.index(nome) + 1 :]
                        falhas = 0
                        sincronizado = False
                        print(f"[camera] {self._nome}: secundário — usando {nome}")
                    continue
                falhas = 0
                for quadro in quadros:
                    if quadro.is_corrupt:
                        continue
                    ultimo = time.monotonic()
                    self._quadros_do_secundario.append(ultimo)
                    if not algum:
                        algum = True
                        self.resolucao_da_deteccao = f"{quadro.width}x{quadro.height}"
                        self._secundario_ativo = True
                        print(
                            f"[camera] {self._nome}: detecção pelo secundário "
                            f"({self.resolucao_da_deteccao}); o principal só para quem assiste"
                        )
                        self._publicar_estado()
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
                quadros = quadro = None  # noqa: F841 — soltos antes do decodificador

    def _inferir(self, modelo, bgr) -> tuple[list[Pessoa], list[Pessoa]]:  # noqa: ANN001
        """As pessoas e os veículos do quadro — a mesma inferência para os dois.

        Um rastreador só para todas as classes: os ids não se repetem entre
        pessoa e carro, e o BoT-SORT compensa o giro da câmera para os dois.
        """
        classes = ([PESSOA_COCO] if self._vigiar_pessoas else []) + (
            list(CLASSES_DE_VEICULO) if self._vigiar_veiculos else []
        )
        if not classes:
            return [], []
        # Com o gancho pendurado (`_preparar_modelo`) e veículos ligados, o
        # YOLO entrega também as caixas fracas; o rastreador não as vê.
        relance = self._vigiar_veiculos and getattr(self, "_capta_fracos", False)
        if relance:
            self._fracos = []
        argumentos = {
            "persist": True,
            "tracker": RASTREADOR,
            "classes": classes,
            "conf": self._relance.piso if relance else CONFIANCA_DO_RASTREADOR,
            "verbose": False,
            # Pelo OpenVINO, a forma fixa do modelo e o aparelho (`_pegar_yolo`).
            **{"imgsz": TAMANHO_DE_ENTRADA, **getattr(self, "_argumentos_do_yolo", {})},
        }
        emprestado = self._emprestado
        if emprestado is not None and emprestado.dividido:
            # Um modelo para todas as câmeras: a vez é de uma por vez, e o
            # rastreador que o ultralytics usa é **o desta câmera** — trocado
            # no preditor antes, guardado de volta depois. Sem isso, as trilhas
            # da Garagem continuariam nas caixas do Canal 1.
            with emprestado.trava:
                inicio = time.monotonic()
                emprestado.dono = self
                self._vestir_trilhas(modelo)
                resultado = modelo.track(bgr, **argumentos)[0]
                preditor = getattr(modelo, "predictor", None)
                self._trilhas = getattr(preditor, "trackers", None)
                self._inferencia_ms = (time.monotonic() - inicio) * 1000
        else:
            inicio = time.monotonic()
            resultado = modelo.track(bgr, **argumentos)[0]
            self._inferencia_ms = (time.monotonic() - inicio) * 1000

        caixas = resultado.boxes
        if caixas is None or len(caixas) == 0:
            return [], []
        altura, largura = resultado.orig_shape
        ids = caixas.id.tolist() if caixas.id is not None else [None] * len(caixas)

        pessoas: list[Pessoa] = []
        veiculos: list[Pessoa] = []
        for (x1, y1, x2, y2), confianca, classe, id_ in zip(
            caixas.xyxy.tolist(), caixas.conf.tolist(), caixas.cls.tolist(), ids, strict=False
        ):
            classe = int(classe)
            veiculo = classe in CLASSES_DE_VEICULO
            if confianca < (CONFIANCA_DO_VEICULO if veiculo else CONFIANCA_MINIMA):
                continue
            caixa = Pessoa(
                x=x1 / largura,
                y=y1 / altura,
                w=(x2 - x1) / largura,
                h=(y2 - y1) / altura,
                confianca=float(confianca),
                id=int(id_) if id_ is not None else None,
                classe=TIPO_DA_CLASSE[classe] if veiculo else "pessoa",
            )
            (veiculos if veiculo else pessoas).append(caixa)
        if relance and veiculos:
            # A caixa fraca em cima de um veículo já visto com certeza é ele.
            self._fracos = [
                fraco for fraco in self._fracos if all(iou(fraco, v) < 0.3 for v in veiculos)
            ]
        return pessoas, veiculos


def _b64(dados: bytes | None) -> str | None:
    return base64.b64encode(dados).decode("ascii") if dados else None


def _biometria(analise) -> dict[str, object]:  # noqa: ANN001 — rosto.Rosto | None
    """Qualidade e miniaturas da análise, para a API decidir e a Biometria mostrar."""
    if analise is None:
        return {}
    return {
        "qualidade": analise.qualidade,
        "miniatura": (
            base64.b64encode(analise.miniatura).decode("ascii") if analise.miniatura else None
        ),
        "corpo": base64.b64encode(analise.corpo).decode("ascii") if analise.corpo else None,
    }


AZUL_BGR = (235, 99, 37)  # #2563eb, o mesmo azul do overlay do painel


def fotografar(bgr, pessoas: list[Pessoa]) -> bytes:  # noqa: ANN001
    """JPEG do quadro com as pessoas marcadas, reduzido a 1280 de largura.

    1080p inteiro passaria de 300KB; no WhatsApp a foto é vista num celular,
    e 1280 guarda o rosto de quem está perto sem pesar no envio.
    """
    import cv2

    imagem = bgr.copy()
    altura, largura = imagem.shape[:2]
    escala = altura / 540
    for pessoa in pessoas:
        x1, y1 = int(pessoa.x * largura), int(pessoa.y * altura)
        x2, y2 = int((pessoa.x + pessoa.w) * largura), int((pessoa.y + pessoa.h) * altura)
        cv2.rectangle(imagem, (x1, y1), (x2, y2), AZUL_BGR, max(2, int(2 * escala)))
        rotulo = (
            f"Pessoa {pessoa.confianca:.0%}"
            if pessoa.classe == "pessoa"
            else rotulo_do_veiculo(pessoa)
        )
        fonte = cv2.FONT_HERSHEY_SIMPLEX
        tamanho = 0.55 * escala
        espessura = max(1, int(1.2 * escala))
        (lt, at), base = cv2.getTextSize(rotulo, fonte, tamanho, espessura)
        topo = y1 - at - base - 8 if y1 - at - base - 8 >= 0 else y1
        # Preso dentro da imagem: quem está na borda direita teria o rótulo cortado.
        esquerda = max(0, min(x1, largura - lt - 10))
        cv2.rectangle(
            imagem, (esquerda, topo), (esquerda + lt + 10, topo + at + base + 8), AZUL_BGR, -1
        )
        cv2.putText(imagem, rotulo, (esquerda + 5, topo + at + 4), fonte, tamanho,
                    (255, 255, 255), espessura, cv2.LINE_AA)

    if largura > 1280:
        imagem = cv2.resize(imagem, (1280, int(altura * 1280 / largura)),
                            interpolation=cv2.INTER_AREA)
    ok, jpeg = cv2.imencode(".jpg", imagem, [cv2.IMWRITE_JPEG_QUALITY, 85])
    if not ok:
        raise RuntimeError("cv2.imencode falhou")
    return jpeg.tobytes()


def _soltar_gpu() -> None:
    """Devolve a VRAM do YOLO ao fechar a câmera.

    A placa é dividida com o Ollama (5,2GB) e o Whisper; um detector parado
    segurando memória é o que faz a próxima resposta do agente demorar.
    """
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:  # noqa: BLE001 — sem torch não há o que soltar
        pass
