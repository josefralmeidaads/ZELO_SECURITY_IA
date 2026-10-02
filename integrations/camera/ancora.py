"""A zona da porta presa ao chão em que foi desenhada.

Pedido do Jose em 2026-10-01: girar a câmera não pode levar a zona junto. A
zona é um polígono **na imagem**; se a câmera vira, o mesmo polígono cai em
outro chão — e a campainha tocaria para quem passa na rua.

A Yoosee não diz em que posição o motor está (o `GetStatus` do ONVIF derruba a
conexão, medido), então a posição sai **da própria imagem**: ao desenhar a
zona, guarda-se uma miniatura de referência; a cada meio segundo, o quadro
atual é comparado a ela por correlação de fase.

- **Mesma posição** (deslocamento pequeno e correlação forte): a zona vale,
  e acompanha o pequeno deslocamento — o motor raramente volta ao pixel.
- **Outra posição**: a zona some e a campainha fica calada até a câmera voltar.

Correlação de fase feita **à mão, com a FFT do numpy**: o `phaseCorrelate`
do OpenCV 5.0.0 desta máquina devolve ~0 até para a imagem contra ela mesma
(medido em 2026-10-01).

Medido com o vídeo da Entrada (08:09): mesma posição, pessoa andando, 0,69–0,90;
a mesma cena em cinza escuro (como o infravermelho) 0,68; deslocada 3% 0,28,
8% 0,13, 15% 0,08. O limiar fica entre os dois grupos.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

LARGURA = 320
ALTURA = 180

# Correlação mínima para dizer "é a mesma cena" — ver as medidas no topo.
CORRELACAO_MINIMA = 0.25

# Quanto a cena pode ter andado e ainda contar como "a mesma posição" — 6% da
# largura. Mais que isso é giro de verdade.
DESLOCAMENTO_MAXIMO = 0.06

# Seguidas para mudar de ideia: um quadro borrado no meio do giro não pisca a
# zona.
CONFIRMACOES = 3


def miniatura(bgr: np.ndarray) -> np.ndarray:
    """O quadro reduzido e em cinza — o que se guarda como referência."""
    cinza = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY) if bgr.ndim == 3 else bgr
    return cv2.resize(cinza, (LARGURA, ALTURA), interpolation=cv2.INTER_AREA)


_JANELA = np.outer(np.hanning(ALTURA), np.hanning(LARGURA)).astype(np.float32)


def _correlacao_de_fase(a: np.ndarray, b: np.ndarray) -> tuple[float, float, float]:
    """(dx, dy, pico): para onde `b` andou em relação a `a`, de 0 a 1 do quadro."""
    fa = np.fft.fft2((a - a.mean()) * _JANELA)
    fb = np.fft.fft2((b - b.mean()) * _JANELA)
    cruzado = fb * np.conj(fa)
    cruzado /= np.abs(cruzado) + 1e-9
    superficie = np.fft.ifft2(cruzado).real
    py, px = np.unravel_index(int(np.argmax(superficie)), superficie.shape)
    if py > ALTURA // 2:
        py -= ALTURA
    if px > LARGURA // 2:
        px -= LARGURA
    return px / LARGURA, py / ALTURA, float(superficie.max())


@dataclass(frozen=True, slots=True)
class Medida:
    alinhada: bool
    # Para onde a cena andou desde a referência, de 0 a 1 do quadro.
    dx: float
    dy: float
    correlacao: float


def comparar(referencia: np.ndarray, atual: np.ndarray) -> Medida:
    """A cena atual é a da referência? E quanto ela andou?"""
    dx_n, dy_n, correlacao = _correlacao_de_fase(
        referencia.astype(np.float32), atual.astype(np.float32)
    )
    # `bool` do Python: as comparações com o numpy dão `numpy.bool`, que o
    # `json.dumps` do estado recusa — derrubou o vídeo e o YOLO em 2026-10-02.
    alinhada = bool(
        correlacao >= CORRELACAO_MINIMA
        and abs(dx_n) <= DESLOCAMENTO_MAXIMO
        and abs(dy_n) <= DESLOCAMENTO_MAXIMO
    )
    return Medida(alinhada, float(dx_n), float(dy_n), float(correlacao))


class AncoraDaZona:
    """Decide, com histerese, se a zona está no lugar — e quanto deslocá-la."""

    def __init__(self, arquivo: Path | None) -> None:
        self._arquivo = arquivo
        self.referencia: np.ndarray | None = None
        if arquivo is not None and arquivo.is_file():
            # `imdecode` e não `imread`: o ultralytics troca o `cv2.imread` do
            # processo inteiro por um que devolve o cinza como (A, L, 1). Da
            # segunda sessão em diante (o YOLO já importado), a referência
            # salva era recusada pelo formato e refeita do quadro do momento —
            # com quem estivesse na frente da câmera (2026-10-02).
            lida = cv2.imdecode(np.fromfile(arquivo, np.uint8), cv2.IMREAD_GRAYSCALE)
            if lida is not None and lida.ndim == 3:
                lida = lida[..., 0]
            if lida is not None and lida.shape == (ALTURA, LARGURA):
                self.referencia = lida
        self.alinhada = True
        self.dx = 0.0
        self.dy = 0.0
        self._contrarias = 0

    def fixar(self, bgr: np.ndarray) -> bool:
        """Esta é a posição da zona — guarda a referência no disco.

        Quadro preto (a câmera acordando) não serve: devolve False e espera o
        próximo. Foi o que estragou a primeira medida, com o vídeo da Entrada.
        """
        mini = miniatura(bgr)
        if float(mini.mean()) < 8:
            return False
        self.referencia = mini
        self.alinhada, self.dx, self.dy, self._contrarias = True, 0.0, 0.0, 0
        if self._arquivo is not None:
            self._arquivo.parent.mkdir(parents=True, exist_ok=True)
            cv2.imwrite(str(self._arquivo), self.referencia)
        return True

    def esquecer(self) -> None:
        self.referencia = None
        self.alinhada, self.dx, self.dy, self._contrarias = True, 0.0, 0.0, 0
        if self._arquivo is not None:
            self._arquivo.unlink(missing_ok=True)

    def observar(self, bgr: np.ndarray, pode_desalinhar: bool = True) -> Medida | None:
        """Compara e atualiza. Sem referência, não há o que comparar.

        `pode_desalinhar=False`: a câmera não recebeu PTZ, então não pode ter
        girado — uma medida "fora do lugar" é gente cobrindo a cena e é
        ignorada. Voltar ao lugar continua valendo sempre.
        """
        if self.referencia is None:
            return None
        medida = comparar(self.referencia, miniatura(bgr))
        if not medida.alinhada and not pode_desalinhar and self.alinhada:
            self._contrarias = 0
            return medida
        if medida.alinhada == self.alinhada:
            self._contrarias = 0
        else:
            self._contrarias += 1
            if self._contrarias >= CONFIRMACOES:
                self.alinhada = medida.alinhada
                self._contrarias = 0
        if self.alinhada and medida.alinhada:
            self.dx, self.dy = medida.dx, medida.dy
        return medida
