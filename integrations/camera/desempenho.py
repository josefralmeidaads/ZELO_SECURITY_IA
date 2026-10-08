"""As otimizações do perfil `essencial` (branch `mr_despachante_teste_performance_aux`).

Tudo aqui é **desligado por padrão** e só muda o comportamento da ponte quando
a variável dela está no `.env`. Sem nenhuma, a ponte é a mesma da branch do
cliente. Medição e rollback: `docs/performance/aux-otimizacoes.md`.

Só stdlib: este módulo é testado sem PyAV, torch nem OpenCV
(`test_desempenho.py`).

| Variável                        | Padrão     | O que faz                                    |
| ------------------------------- | ---------- | -------------------------------------------- |
| `CAMERA_DETECCAO_ADAPTATIVA`    | desligada  | teto por câmera pela atividade (§21, §69–70) |
| `CAMERA_DETECCAO_REPOUSO`       | 3          | detecções/s da câmera sem ninguém em cena    |
| `CAMERA_DETECCAO_ATIVA`         | 8          | teto da câmera com alguém em cena            |
| `CAMERA_DETECCAO_FOLGA_S`       | 5          | quanto a câmera segue "ativa" depois do alvo |
| `CAMERA_YOLO_COMPARTILHADO`     | desligado  | um YOLO para todas as câmeras (§31)          |
| `CAMERA_TORCH_THREADS`          | 0 (perfil) | threads do torch por cima do perfil (H1)     |
| `CAMERA_VEICULO_EXIGE_MOVIMENTO`| desligado  | veículo que nunca andou não avisa            |
| `CAMERA_VIDEO_FPS`              | 0 (todos)  | quadros/s do vídeo para quem assiste (§41)   |
| `CAMERA_DETECCAO_SUBSTREAM`     | desligado  | detecção pelo secundário do DVR (§35)        |
| `CAMERA_DETECCAO_NO_TAMANHO_DO_MODELO` | desligado | quadro já no tamanho do YOLO (E3.2) |
| `CAMERA_YOLO_RESERVA_S`         | 0 (nunca)  | YOLO sem câmera sai da memória (E4)          |
| `CAMERA_YOLO_RESERVA_TORCH`     | desligado  | inclui o YOLO do torch/CUDA na soltura (E4)  |
"""

from __future__ import annotations

import os
import re
from collections.abc import Hashable, Iterable
from dataclasses import dataclass, field

_LIGADO = {"1", "ligado", "ligada", "sim", "true", "on"}


def ligado(nome: str, ambiente: dict[str, str] | None = None) -> bool:
    """A variável está ligada? Ausente, vazia ou qualquer outra coisa: não."""
    valor = (ambiente if ambiente is not None else os.environ).get(nome, "")
    return valor.strip().lower() in _LIGADO


def numero(nome: str, padrao: float, ambiente: dict[str, str] | None = None) -> float:
    """A variável como número; ausente ou ilegível vale o padrão."""
    valor = (ambiente if ambiente is not None else os.environ).get(nome, "")
    try:
        return float(valor) if valor.strip() else padrao
    except ValueError:
        return padrao


# --- Detecção adaptativa com prioridade (§21, §69–70) ------------------------


@dataclass(slots=True)
class AgendaDeDeteccao:
    """Divide o teto global de detecções/s pela atividade de cada câmera.

    Hoje o teto (`CAMERA_DETECCOES_TOTAIS`) é dividido por igual: duas câmeras
    vigiadas detectam 5/s cada **com a rua vazia**, e a máquina fica a 89%.
    Aqui:

    - **Repouso** (ninguém em cena há mais de `folga_s`): `repouso`/s — o
      mínimo da campainha (`DETECCOES_MINIMAS`, 3/s). O que sobra do teto não
      é gasto: é processador de volta para o resto do Zelo e para o Windows.
    - **Ativa** (alguém em cena, ou visto há menos de `folga_s`): o repouso
      mais a sua parte do que sobrou, até `ativa`/s.
    - **Teto pequeno demais** para dar o repouso a todas: todas dividem por
      igual, como hoje — nunca menos do que a regra antiga daria.

    A folga existe para a taxa não oscilar quadro a quadro (§21: "não criar
    oscilações agressivas"): quem acabou de sumir pode voltar no próximo
    passo, e a saída da `VigiaDePessoa` espera de 2 a 5 s de qualquer jeito.
    """

    total: float
    repouso: float = 3.0
    ativa: float = 8.0
    folga_s: float = 5.0
    _ultimo_alvo: dict[Hashable, float] = field(default_factory=dict)

    def observar(self, camera: Hashable, com_alvo: bool, agora: float) -> None:
        """Depois de cada detecção: havia pessoa ou veículo no quadro?"""
        if com_alvo:
            self._ultimo_alvo[camera] = agora

    def esquecer(self, camera: Hashable) -> None:
        self._ultimo_alvo.pop(camera, None)

    def ativa_agora(self, camera: Hashable, agora: float) -> bool:
        ultimo = self._ultimo_alvo.get(camera)
        return ultimo is not None and agora - ultimo <= self.folga_s

    def taxas(self, participantes: Iterable[Hashable], agora: float) -> dict[Hashable, float]:
        """Detecções/s de cada câmera que detecta agora."""
        cameras = list(dict.fromkeys(participantes))
        if not cameras or self.total <= 0:
            return {}
        igual = self.total / len(cameras)
        piso = min(self.repouso, igual)
        ativas = [c for c in cameras if self.ativa_agora(c, agora)]
        taxas = {c: piso for c in cameras}
        if ativas:
            sobra = self.total - piso * len(cameras)
            parte = sobra / len(ativas)
            teto = max(self.ativa, piso)
            for camera in ativas:
                taxas[camera] = min(teto, piso + parte)
        return taxas

    def intervalo(self, camera: Hashable, participantes: Iterable[Hashable], agora: float) -> float:
        """Segundos entre duas detecções desta câmera. 0 = sem teto."""
        if self.total <= 0:
            return 0.0
        taxa = self.taxas([*participantes, camera], agora).get(camera, 0.0)
        return 1.0 / taxa if taxa > 0 else 0.0

    @classmethod
    def do_ambiente(cls, total: float, ambiente: dict[str, str] | None = None) -> AgendaDeDeteccao:
        return cls(
            total=total,
            repouso=max(0.5, numero("CAMERA_DETECCAO_REPOUSO", 3.0, ambiente)),
            ativa=max(0.5, numero("CAMERA_DETECCAO_ATIVA", 8.0, ambiente)),
            folga_s=max(0.0, numero("CAMERA_DETECCAO_FOLGA_S", 5.0, ambiente)),
        )


# --- O quadro no tamanho do modelo (E3.2) -------------------------------------


def tamanho_da_deteccao(largura: int, altura: int, lado_maior: int) -> tuple[int, int] | None:
    """(largura, altura) em que o quadro já chega ao YOLO; `None` = o próprio.

    O YOLO reduz o quadro até o lado maior caber em `lado_maior` (640 no
    notebook) antes de inferir. Convertido direto nesse tamanho, numa passada
    do swscale, o quadro de 1280x720 vira 640x360: a conversão para BGR
    trabalha com 1/4 dos pixels, e o redimensionamento do ultralytics não
    acontece — a entrada da rede é a mesma. Lados pares, como o swscale gosta.
    Quadro menor que o modelo não cresce.
    """
    maior = max(largura, altura)
    if lado_maior <= 0 or maior <= lado_maior:
        return None
    escala = lado_maior / maior
    return (
        max(2, round(largura * escala / 2) * 2),
        max(2, round(altura * escala / 2) * 2),
    )


# --- Vídeo do painel com menos quadros (§41) ----------------------------------

FPS_ACEITOS = (0, 5, 10, 15, 20, 25, 30)


def fps_valido(fps: object) -> int | None:
    """O FPS pedido, se for um dos aceitos. 0 = todos os quadros da câmera."""
    if isinstance(fps, bool) or not isinstance(fps, int | float):
        return None
    inteiro = int(fps)
    return inteiro if inteiro == fps and inteiro in FPS_ACEITOS else None


@dataclass(slots=True)
class RitmoDoVideo:
    """Quais quadros decodificados viram vídeo para quem assiste.

    A detecção continua recebendo **todos** os quadros (a fila de 1 pega o
    mais novo); só o encode H.264 e o desenho no navegador ficam a `fps`.
    Na linha de base, o painel aberto dobrava o `track` (27 → 54 ms): desenhar
    720p a 20/s dividia a Iris e os 15 W com o processador.

    O tempo é o da chegada do quadro, não um contador: a câmera de 12 fps e a
    de 20 fps saem as duas perto do pedido. Uma folga de 15% do intervalo evita
    que o jitter da rede derrube um quadro sim, outro não.
    """

    fps: int = 0
    _ultimo: float | None = None

    def definir(self, fps: int) -> None:
        self.fps = fps
        self._ultimo = None

    def deixa_passar(self, agora: float, forcar: bool = False) -> bool:
        if self.fps <= 0 or forcar or self._ultimo is None:
            self._ultimo = agora
            return True
        intervalo = 1.0 / self.fps
        if agora - self._ultimo >= intervalo * 0.85:
            # Ancorado no relógio ideal: sem acumular atraso de quadro em quadro.
            self._ultimo = max(self._ultimo + intervalo, agora - intervalo)
            return True
        return False


# --- Substream: o secundário do DVR para detectar (§35) -----------------------

_INTELBRAS = re.compile(r"([?&]subtype=)0(?=$|&)", re.IGNORECASE)
_HIKVISION = re.compile(r"(/Streaming/Channels/\d+)01(?=$|[/?])", re.IGNORECASE)


def url_do_substream(url: str) -> str | None:
    """O endereço do vídeo secundário do mesmo canal, quando dá para saber.

    - Intelbras/Dahua: `…/cam/realmonitor?channel=N&subtype=0` → `subtype=1`.
    - Hikvision: `…/Streaming/Channels/N01` → `N02`.

    Outras marcas (XM, Yoosee, Tapo): `None` — a detecção segue no principal.
    """
    if _INTELBRAS.search(url):
        return _INTELBRAS.sub(r"\g<1>1", url, count=1)
    if _HIKVISION.search(url):
        return _HIKVISION.sub(r"\g<1>02", url, count=1)
    return None


def tipo_nal(payload: bytes, codec: str) -> int | None:
    """O tipo da NAL logo depois do start code, em HEVC ou H.264.

    O que importa a quem começa um decode: HEVC 32 (VPS), H.264 7 (SPS).
    """
    if payload.startswith(b"\x00\x00\x00\x01"):
        deslocamento = 4
    elif payload.startswith(b"\x00\x00\x01"):
        deslocamento = 3
    else:
        return None
    if len(payload) <= deslocamento:
        return None
    byte = payload[deslocamento]
    return (byte >> 1) & 0x3F if codec == "hevc" else byte & 0x1F


# A NAL que abre o fluxo — antes dela, nada entra no decodificador.
NAL_DE_PARTIDA = {"hevc": 32, "h264": 7}


def eh_partida(payload: bytes, codec: str) -> bool:
    """O pacote começa com os parâmetros do fluxo (VPS no HEVC, SPS no H.264)?"""
    return tipo_nal(payload, codec) == NAL_DE_PARTIDA.get(codec)


def decodificadores_para(codec: str, ordem_hevc: tuple[str, ...]) -> tuple[str, ...]:
    """A fila de decodificadores para o codec do fluxo.

    A do HEVC é a de sempre (`aceleracao.ordem_dos_decodificadores`). O H.264
    do secundário segue a mesma ordem trocando o prefixo — `h264_d3d11va` é o
    `h264` com a placa do Windows por baixo, como o `hevc_d3d11va`. O secundário
    é pequeno (352x240 a 704x480): mesmo o software custa pouco, e fica no fim.
    """
    if codec == "hevc":
        return ordem_hevc
    if codec != "h264":
        raise ValueError(f"codec sem decodificador na ponte: {codec}")
    fila = [nome.replace("hevc", "h264", 1) for nome in ordem_hevc if nome != "hevc"]
    return (*fila, "h264")
