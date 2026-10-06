"""O rosto de quem foi identificado: o recorte de perto e a assinatura.

Dois modelos do `opencv_zoo`, que o OpenCV já roda sem nada instalado a mais:

- **YuNet** acha o rosto dentro da caixa da pessoa (230KB, CPU, ~5ms).
- **SFace** transforma o rosto alinhado em 128 números — a assinatura. Duas
  fotos da mesma pessoa dão assinaturas próximas (cosseno ≥ ~0,36 no LFW,
  o limiar que o próprio modelo publica).

Escolhidos contra InsightFace e `face_recognition` porque os dois exigem
compilar no Windows (onnx/dlib) e o ganho de acurácia não paga isso num
portão de casa. Sem torch e sem GPU: a placa já é do YOLO e do Ollama.

**Biometria só com nome dado pelo dono.** A assinatura viaja junto com a foto,
mas só vira cadastro quando o Jose responde com um nome — é a regra do
SAFE_HOUSE ("ninguém é mapeado para perguntar depois") aplicada aqui:
desconhecido continua sendo só presença.
"""

from __future__ import annotations

import os
import threading
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

from .protocolo import Pessoa

PASTA = Path(__file__).resolve().parent / "modelos"
DETECTOR = os.environ.get("CAMERA_ROSTO_DETECTOR", str(PASTA / "face_detection_yunet_2023mar.onnx"))
RECONHECEDOR = os.environ.get(
    "CAMERA_ROSTO_RECONHECEDOR", str(PASTA / "face_recognition_sface_2021dec.onnx")
)

# Abaixo disso o YuNet está chutando — na câmera do portão, a 1080p, um rosto
# de frente pontua acima de 0,8.
CONFIANCA_DO_ROSTO = 0.6

# Altura do recorte que vai para o celular. O rosto de quem está no portão tem
# ~60px na imagem cheia; ampliar para 480 não inventa detalhe, mas é o que
# deixa ver no WhatsApp sem precisar dar zoom com os dedos.
ALTURA_DO_RECORTE = 480


APARENCIA = os.environ.get(
    "CAMERA_APARENCIA_MODELO", str(PASTA / "person_reid_youtu_2021nov.onnx")
)
MEDIA = np.array([0.485, 0.456, 0.406], dtype=np.float32)
DESVIO = np.array([0.229, 0.224, 0.225], dtype=np.float32)


@dataclass(frozen=True, slots=True)
class Rosto:
    """O recorte ampliado, a assinatura do rosto (se de frente) e a do corpo.

    `qualidade` (0 a 1) diz quanto o rosto serve para afirmar um nome — a API
    decide com ela (`reconhecer-rosto.ts`). `miniatura` é o rosto alinhado,
    112x112, e `corpo` a pessoa inteira pequena: as fotos que a tela Biometria
    mostra de cada amostra guardada. `marcos` são os cinco pontos do rosto no
    quadro inteiro, para a IA que melhora o rosto (`melhorar`).
    """

    jpeg: bytes
    assinatura: list[float] | None
    aparencia: list[float] | None = None
    qualidade: float | None = None
    miniatura: bytes | None = None
    corpo: bytes | None = None
    marcos: tuple[tuple[float, float], ...] | None = None


def qualidade_do_rosto(
    largura_px: float, altura_do_quadro: int, confianca: float, desvio: float, nitidez: float
) -> float:
    """De 0 a 1: a **pior** de quatro medidas — basta uma ruim para o rosto não servir.

    Calibrada nas passagens reais de 2026-10-01 (Entrada, 1080p, câmera no
    alto): os rostos tinham de 24 a 47 px de largura. O "Apelido (Preta) 41%"
    que batizou a pessoa errada era um perfil (desvio 0,67) de 31 px; os
    acertos do José, rostos de frente de 40–44 px.

    - **tamanho**: 28 px (em 1080p) não serve, 48 px serve por inteiro;
    - **pose**: o nariz longe do meio dos olhos é rosto de lado;
    - **detecção**: o YuNet abaixo de 0,7 está quase chutando;
    - **nitidez**: variância do laplaciano no rosto alinhado — borrão de
      movimento e compressão derrubam.
    """
    tamanho = (largura_px * 1080 / max(altura_do_quadro, 1) - 28) / 20
    pose = 1 - desvio / 0.4
    deteccao = (confianca - 0.7) / 0.2
    firmeza = (nitidez - 30) / 90
    return round(float(min(1.0, max(0.0, min(tamanho, pose, deteccao, firmeza)))), 3)


class Rostos:
    """Carrega os modelos uma vez. Uma instância por sessão da câmera."""

    def __init__(self) -> None:
        self._detector = cv2.FaceDetectorYN.create(DETECTOR, "", (320, 320), CONFIANCA_DO_ROSTO)
        self._reconhecedor = cv2.FaceRecognizerSF.create(RECONHECEDOR, "")
        # Re-identificação de pessoa (opencv_zoo, YoutuReID): 768 números do
        # corpo inteiro — roupa, forma, o que carrega. Existe porque esta
        # câmera fica no alto e quase nunca vê rosto de frente (capacete,
        # boné, de lado): na primeira tarde de uso, nenhuma passagem trouxe
        # rosto. A roupa muda de um dia para o outro, então a API só confia
        # nela por algumas horas; o rosto, quando aparece, vale para sempre.
        try:
            self._aparencia: cv2.dnn.Net | None = cv2.dnn.readNet(APARENCIA)
        except Exception as erro:  # noqa: BLE001 — sem ele, só rosto
            print(f"[camera] reconhecimento por aparência indisponível ({erro})")
            self._aparencia = None

    def aparencia(self, bgr: np.ndarray, pessoa: Pessoa) -> list[float] | None:
        """A assinatura do corpo, normalizada. `None` sem o modelo."""
        if self._aparencia is None:
            return None
        altura, largura = bgr.shape[:2]
        x1 = max(0, int(pessoa.x * largura))
        y1 = max(0, int(pessoa.y * altura))
        x2 = min(largura, int((pessoa.x + pessoa.w) * largura))
        y2 = min(altura, int((pessoa.y + pessoa.h) * altura))
        if x2 - x1 < 8 or y2 - y1 < 16:
            return None
        corpo = cv2.resize(bgr[y1:y2, x1:x2], (128, 256), interpolation=cv2.INTER_LINEAR)
        rgb = corpo[:, :, ::-1].astype(np.float32) / 255.0
        normalizado = (rgb - MEDIA) / DESVIO
        entrada = normalizado.transpose(2, 0, 1)[np.newaxis].astype(np.float32)
        self._aparencia.setInput(entrada)
        vetor = self._aparencia.forward().flatten().astype(np.float32)
        vetor /= max(float(np.linalg.norm(vetor)), 1e-6)
        return [round(float(v), 5) for v in vetor]

    def analisar(self, bgr: np.ndarray, pessoa: Pessoa) -> Rosto:
        """O rosto da pessoa, ou — de costas, longe — a cabeça ampliada.

        Sem rosto, o recorte ainda sai: a parte de cima da caixa é onde a cabeça
        está, e é a foto que um humano quer ver. Só a assinatura fica de fora,
        porque ela sem rosto seria ruído com cara de identidade.
        """
        altura, largura = bgr.shape[:2]
        x1 = max(0, int(pessoa.x * largura))
        y1 = max(0, int(pessoa.y * altura))
        x2 = min(largura, int((pessoa.x + pessoa.w) * largura))
        y2 = min(altura, int((pessoa.y + pessoa.h) * altura))
        regiao = bgr[y1:y2, x1:x2]

        aparencia = self.aparencia(bgr, pessoa)
        rosto = self._achar(regiao)
        if rosto is None:
            # Sem rosto, a **pessoa inteira** ampliada, com margem. A primeira
            # versão recortava só a cabeça, e a primeira passagem real
            # (2026-09-30, 14:11) mostrou o erro: um motociclista a ~60px de
            # altura tinha uma cabeça de ~15px, e o recorte virou borrão. O corpo
            # inteiro, de perto, mostra roupa, moto, o que carrega — que é o que
            # dá para ver de quem está longe ou de costas.
            margem_x = int((x2 - x1) * 0.5)
            margem_y = int((y2 - y1) * 0.25)
            return Rosto(
                _ampliar(bgr, x1 - margem_x, y1 - margem_y, x2 + margem_x, y2 + margem_y),
                None,
                aparencia,
                corpo=self._corpo(bgr, pessoa),
            )

        alinhado = self._reconhecedor.alignCrop(regiao, rosto)
        assinatura = self._reconhecedor.feature(alinhado).flatten().astype(np.float32)
        assinatura /= max(float(np.linalg.norm(assinatura)), 1e-6)

        olho_d, olho_e, nariz = rosto[4:6], rosto[6:8], rosto[8:10]
        entre_olhos = float(np.linalg.norm(olho_e - olho_d))
        desvio = abs(float(nariz[0]) - float(olho_d[0] + olho_e[0]) / 2) / max(entre_olhos, 1.0)
        cinza = cv2.cvtColor(alinhado, cv2.COLOR_BGR2GRAY)
        qualidade = qualidade_do_rosto(
            float(rosto[2]),
            altura,
            float(rosto[-1]),
            desvio,
            float(cv2.Laplacian(cinza, cv2.CV_64F).var()),
        )
        marcos = tuple(
            (float(x1 + rosto[4 + 2 * i]), float(y1 + rosto[5 + 2 * i])) for i in range(5)
        )

        fx, fy, fw, fh = (float(v) for v in rosto[:4])
        # 60% de margem: o rosto com cabelo e queixo, não um olho gigante.
        margem_x, margem_y = fw * 0.6, fh * 0.6
        return Rosto(
            _ampliar(
                bgr,
                int(x1 + fx - margem_x),
                int(y1 + fy - margem_y),
                int(x1 + fx + fw + margem_x),
                int(y1 + fy + fh + margem_y),
            ),
            [round(float(v), 5) for v in assinatura],
            aparencia,
            qualidade,
            _jpeg(alinhado),
            self._corpo(bgr, pessoa),
            marcos,
        )

    def _corpo(self, bgr: np.ndarray, pessoa: Pessoa) -> bytes | None:
        """A pessoa inteira, 96 de largura: a miniatura de uma amostra de roupa."""
        altura, largura = bgr.shape[:2]
        x1, y1 = max(0, int(pessoa.x * largura)), max(0, int(pessoa.y * altura))
        x2 = min(largura, int((pessoa.x + pessoa.w) * largura))
        y2 = min(altura, int((pessoa.y + pessoa.h) * altura))
        if x2 - x1 < 8 or y2 - y1 < 16:
            return None
        recorte = bgr[y1:y2, x1:x2]
        escala = 96 / recorte.shape[1]
        return _jpeg(
            cv2.resize(recorte, (96, max(1, int(recorte.shape[0] * escala))), interpolation=cv2.INTER_AREA)
        )

    def _achar(self, regiao: np.ndarray) -> np.ndarray | None:
        if regiao.size == 0:
            return None
        altura, largura = regiao.shape[:2]
        self._detector.setInputSize((largura, altura))
        _, rostos = self._detector.detect(regiao)
        if rostos is None or len(rostos) == 0:
            return None
        return max(rostos, key=lambda r: float(r[-1]))


def _jpeg(imagem: np.ndarray, qualidade: int = 88) -> bytes:
    ok, jpeg = cv2.imencode(".jpg", imagem, [cv2.IMWRITE_JPEG_QUALITY, qualidade])
    if not ok:
        raise RuntimeError("cv2.imencode falhou")
    return jpeg.tobytes()


# Um rosto de 40 px ampliado 5x é borrão com os blocos da compressão à mostra
# (MELHORIA_3.mp4, 2026-10-03). Até 3x, e o navegador mostra do tamanho que
# quiser: ampliar mais aqui só grava no JPEG o que a câmera não viu.
AMPLIACAO_MAXIMA = 3.0


def _ampliar(bgr: np.ndarray, x1: int, y1: int, x2: int, y2: int) -> bytes:
    altura, largura = bgr.shape[:2]
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(largura, max(x2, x1 + 1)), min(altura, max(y2, y1 + 1))
    recorte = bgr[y1:y2, x1:x2]
    escala = min(ALTURA_DO_RECORTE / recorte.shape[0], AMPLIACAO_MAXIMA)
    if escala > 1.5:
        # Recorte pequeno: os blocos da compressão saem antes de ampliar, senão
        # o Lanczos os amplia junto. Leve — não é para alisar o rosto.
        recorte = cv2.fastNlMeansDenoisingColored(recorte, None, 3, 3, 5, 15)
    recorte = cv2.resize(
        recorte,
        (max(1, int(recorte.shape[1] * escala)), max(1, int(recorte.shape[0] * escala))),
        interpolation=cv2.INTER_LANCZOS4 if escala > 1 else cv2.INTER_AREA,
    )
    ok, jpeg = cv2.imencode(".jpg", recorte, [cv2.IMWRITE_JPEG_QUALITY, 90])
    if not ok:
        raise RuntimeError("cv2.imencode falhou no recorte do rosto")
    return jpeg.tobytes()


def semelhanca(a: list[float], b: list[float]) -> float:
    """Cosseno entre duas assinaturas já normalizadas."""
    return float(np.dot(np.asarray(a, dtype=np.float32), np.asarray(b, dtype=np.float32)))


# --- o rosto melhorado por IA, só para ver -----------------------------------

MELHORADOR = os.environ.get("CAMERA_ROSTO_MELHORADOR", str(PASTA / "gfpgan_1.4.onnx"))

# `desligada` na máquina fraca (2026-10-06, notebook i5 de 8 GB): o GFPGAN
# carrega 340 MB e gasta segundos de processador por foto — os mesmos de que
# o YOLO e a voz precisam naquela hora. A foto e o reconhecimento não mudam;
# some só a versão redesenhada, que já era só para ver.
MELHORADOR_LIGADO = os.environ.get("CAMERA_ROSTO_IA", "ligada").strip().lower() != "desligada"

# Os cinco pontos do rosto no molde FFHQ de 512 (olho direito, olho esquerdo,
# nariz, canto direito e esquerdo da boca) — o enquadramento em que o
# GFPGAN foi treinado.
MOLDE_FFHQ_512 = (
    np.array(
        [
            [0.37691676, 0.46864664],
            [0.62285697, 0.46912813],
            [0.50123859, 0.61331904],
            [0.39308822, 0.72541100],
            [0.61150205, 0.72490465],
        ],
        dtype=np.float32,
    )
    * 512
)

# Só rosto que já serve para reconhecer ganha a versão melhorada: de perfil ou
# com 25 px, a IA não tem o que restaurar e desenha um rosto qualquer — foi o
# que deformou as fotos de 2026-10-01 (qualidade 0, orelha virando bolha).
QUALIDADE_PARA_MELHORAR = 0.5
# E só rosto **firme** — parado e igual ao do quadro anterior (`EscolhaDoRosto`).
# A qualidade mede nitidez, e bloco de compressão é nítido: o quadro estragado
# de 2026-10-03 17:42 tirou 0,71, e a IA desenhou óculos em quem não usa. Com o
# quadro limpo do mesmo vídeo, 2 s depois, o rosto saiu natural.
FIRMEZA_PARA_MELHORAR = 0.6

_melhorador: cv2.dnn.Net | None = None
_melhorador_falhou = False
_trava_do_melhorador = threading.Lock()


def melhorar(bgr: np.ndarray, marcos: tuple[tuple[float, float], ...]) -> bytes | None:
    """O rosto refeito pelo GFPGAN 1.4, 512x512 — **só para o dono ver**.

    Pedido do Jose em 2026-10-01. A IA não amplia o rosto: ela o
    **redesenha**, inventando olhos, boca e pele plausíveis a partir de um
    rosto de 30–40 px. Por isso esta foto nunca vira assinatura nem biometria —
    reconhecer pelo que a IA desenhou faria dois rostos borrados diferentes
    saírem parecidos, o contrário do que se quer. O painel e o WhatsApp a
    mostram marcada "melhorada por IA".

    **GFPGAN, e não o CodeFormer** da primeira versão: comparados lado a lado
    nos rostos do José de 2026-10-01, o CodeFormer deformava (a faixa de
    compressão do vídeo na testa virava vinco, a orelha virava bolha) e mudar
    a fidelidade dele quase não mudava nada; o GFPGAN deu o rosto mais
    natural, em metade do tempo. Antes dele, a **limpeza**: o vídeo chega com
    blocos de compressão, e a IA "restaura" o bloco como se fosse pele.

    ~0,8 s na CPU (o OpenCV roda o ONNX sem GPU; a placa já está cheia): quem
    chama roda numa thread à parte. Sem o modelo, `None`.
    """
    global _melhorador, _melhorador_falhou
    with _trava_do_melhorador:
        if _melhorador is None and not _melhorador_falhou:
            try:
                _melhorador = cv2.dnn.readNet(MELHORADOR)
            except Exception as erro:  # noqa: BLE001 — sem ele, sem foto melhorada
                print(f"[camera] melhorador de rosto indisponível ({erro})")
                _melhorador_falhou = True
        if _melhorador is None:
            return None

        matriz, _ = cv2.estimateAffinePartial2D(
            np.array(marcos, dtype=np.float32), MOLDE_FFHQ_512, method=cv2.LMEDS
        )
        if matriz is None:
            return None
        rosto = cv2.warpAffine(
            bgr, matriz, (512, 512), borderMode=cv2.BORDER_REPLICATE, flags=cv2.INTER_LANCZOS4
        )
        # O que a câmera viu, só sem os blocos: é o que fica fora do miolo.
        real = cv2.fastNlMeansDenoisingColored(rosto, None, 7, 7, 7, 21)
        rosto = cv2.GaussianBlur(real, (0, 0), 1.2)
        entrada = rosto[:, :, ::-1].astype(np.float32) / 255.0
        entrada = ((entrada - 0.5) / 0.5).transpose(2, 0, 1)[np.newaxis]
        _melhorador.setInput(np.ascontiguousarray(entrada), "input")
        saida = _melhorador.forward("output")[0]
    imagem = ((np.clip(saida.transpose(1, 2, 0), -1, 1) + 1) / 2 * 255).astype(np.uint8)
    return _jpeg(_so_o_miolo(np.ascontiguousarray(imagem[:, :, ::-1]), real), 92)


# O miolo do rosto no molde FFHQ de 512: das sobrancelhas ao queixo, entre as
# têmporas. Centro um pouco abaixo dos olhos (y≈240) e acima da boca (y≈371).
_CENTRO_DO_MIOLO = (256, 318)
_EIXOS_DO_MIOLO = (118, 140)
_BORDA_DO_MIOLO = 22.0


@lru_cache(maxsize=1)
def _mascara_do_miolo() -> np.ndarray:
    mascara = np.zeros((512, 512), dtype=np.float32)
    cv2.ellipse(mascara, _CENTRO_DO_MIOLO, _EIXOS_DO_MIOLO, 0, 0, 360, 1.0, -1)
    return cv2.GaussianBlur(mascara, (0, 0), _BORDA_DO_MIOLO)[:, :, np.newaxis]


def _so_o_miolo(da_ia: np.ndarray, real: np.ndarray) -> np.ndarray:
    """A IA vale **só no miolo do rosto**; cabelo, orelhas e fundo são os reais.

    Pedido do Jose em 2026-10-03, vendo a própria foto: o GFPGAN devolve os
    512x512 inteiros redesenhados, e o cabelo dele — escuro — saiu grisalho
    num quadro e com mechas claras no outro. O modelo foi treinado para
    restaurar rosto; cabelo e fundo ele inventa. Aqui a saída dele fica dentro
    de uma elipse das sobrancelhas ao queixo, com a borda esfumada, e o resto
    da foto é o que a câmera viu (sem os blocos da compressão).

    A cor do miolo é acertada pela do rosto real — média e contraste de cada
    canal —, senão a pele redesenhada destoa do pescoço e da testa.
    """
    mascara = _mascara_do_miolo()
    dentro = mascara[:, :, 0] > 0.5
    ia = da_ia.astype(np.float32)
    foto = real.astype(np.float32)
    for canal in range(3):
        media_ia, desvio_ia = ia[:, :, canal][dentro].mean(), ia[:, :, canal][dentro].std()
        media_real, desvio_real = foto[:, :, canal][dentro].mean(), foto[:, :, canal][dentro].std()
        # O contraste só se aproxima do real: o rosto borrado tem menos, e
        # copiá-lo inteiro apagaria o que a IA restaurou.
        ganho = float(np.clip(desvio_real / max(desvio_ia, 1e-3), 0.85, 1.15))
        ia[:, :, canal] = (ia[:, :, canal] - media_ia) * ganho + media_real
    mistura = ia * mascara + foto * (1 - mascara)
    return np.clip(mistura, 0, 255).astype(np.uint8)
