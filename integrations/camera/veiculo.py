"""Veículos na câmera: o tipo pelo YOLO, a placa pelo fast-alpr, a cor pela imagem.

Pedido do Jose em 2026-10-02: carro ou moto com overlay igual ao da pessoa,
foto do veículo e da placa ampliada, e o aviso com placa e cor.

**O tipo é do YOLO que já roda** — o mesmo `yolo26s` (COCO) tem carro (2),
moto (3), ônibus (5) e caminhão (7). Detectar veículo não custa uma inferência
a mais: é a mesma chamada com mais classes. Ônibus e caminhão viram o genérico
"Veículo".

**A placa é do fast-alpr** (ONNX na CPU): um YOLOv9 de placas e um OCR
treinado com placas do mundo inteiro, o Mercosul incluído. Medido na foto do
Palio do Quintal (2026-10-02, 14:36): "HEO2C84" certo, 50–130 ms no recorte.
Roda numa thread própria (`LeitorDePlacas`): o YOLO das pessoas, que é o da
campainha, nunca espera o OCR.

**O nome de um veículo é só da placa.** A cor e o modelo ajudam a descrever,
nunca a reconhecer — dois carros brancos não são o mesmo carro (pedido do
Jose). Quem decide quem é quem é a API, pela placa lida.
"""

from __future__ import annotations

import queue
import re
import threading
from collections import defaultdict
from dataclasses import dataclass, field, replace

from .protocolo import Pessoa

CARRO_COCO = 2
MOTO_COCO = 3
ONIBUS_COCO = 5
CAMINHAO_COCO = 7
CLASSES_DE_VEICULO = (CARRO_COCO, MOTO_COCO, ONIBUS_COCO, CAMINHAO_COCO)

# O que o overlay e as frases chamam cada classe.
TIPO_DA_CLASSE = {
    CARRO_COCO: "carro",
    MOTO_COCO: "moto",
    ONIBUS_COCO: "veiculo",
    CAMINHAO_COCO: "veiculo",
}
ROTULO_DO_TIPO = {"carro": "Carro", "moto": "Moto", "veiculo": "Veículo"}

# Os dois formatos do Brasil: o antigo (ABC1234) e o Mercosul (ABC1D23).
PLACA_VALIDA = re.compile(r"^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$")

# O OCR confunde letra e número parecidos. A posição diz qual dos dois cabe:
# as três primeiras são letras, a 4ª, 6ª e 7ª são números, a 5ª é qualquer um.
_PARA_LETRA = {"0": "O", "1": "I", "2": "Z", "4": "A", "5": "S", "6": "G", "7": "T", "8": "B"}
_PARA_NUMERO = {"O": "0", "Q": "0", "D": "0", "I": "1", "L": "1", "Z": "2", "A": "4",
                "S": "5", "G": "6", "T": "7", "B": "8"}


def normalizar_placa(texto: str) -> str | None:
    """O que o OCR leu → placa brasileira válida, ou nada.

    Corrige só o que a posição obriga (um "0" onde só cabe letra vira "O").
    Mais ou menos de 7 caracteres não é placa nossa: nada.
    """
    bruto = "".join(c for c in texto.upper() if c.isalnum())
    if len(bruto) != 7:
        return None
    letras = "".join(_PARA_LETRA.get(c, c) for c in bruto[:3])
    quarta = _PARA_NUMERO.get(bruto[3], bruto[3])
    finais = "".join(_PARA_NUMERO.get(c, c) for c in bruto[5:])
    placa = letras + quarta + bruto[4] + finais
    return placa if PLACA_VALIDA.match(placa) else None


@dataclass(frozen=True, slots=True)
class LeituraDePlaca:
    """Uma placa lida num quadro. A caixa é da placa, no quadro inteiro (0 a 1)."""

    trilha: int | None
    placa: str
    # Detecção da placa × a pior letra do OCR: uma letra duvidosa basta para
    # a placa inteira ser duvidosa.
    confianca: float
    caixa: tuple[float, float, float, float]


def _recorte(bgr, caixa: Pessoa, folga: float = 0.08):  # noqa: ANN001, ANN202
    altura, largura = bgr.shape[:2]
    x1 = max(0, int((caixa.x - caixa.w * folga) * largura))
    y1 = max(0, int((caixa.y - caixa.h * folga) * altura))
    x2 = min(largura, int((caixa.x + caixa.w * (1 + folga)) * largura))
    y2 = min(altura, int((caixa.y + caixa.h * (1 + folga)) * altura))
    return bgr[y1:y2, x1:x2], x1, y1


class Placas:
    """O fast-alpr, carregado uma vez. Não é seguro entre threads: um dono só."""

    def __init__(self) -> None:
        from fast_alpr import ALPR  # importa onnxruntime: ~2s, só aqui

        self._alpr = ALPR(
            detector_model="yolo-v9-t-384-license-plate-end2end",
            ocr_model="cct-s-v1-global-model",
            detector_providers=["CPUExecutionProvider"],
            ocr_providers=["CPUExecutionProvider"],
        )

    def ler(self, bgr, veiculo: Pessoa) -> LeituraDePlaca | None:  # noqa: ANN001
        """A placa mais certa dentro da caixa do veículo, se alguma for válida."""
        recorte, x0, y0 = _recorte(bgr, veiculo)
        if recorte.size == 0:
            return None
        altura, largura = bgr.shape[:2]
        melhor: LeituraDePlaca | None = None
        for resultado in self._alpr.predict(recorte):
            ocr = resultado.ocr
            if ocr is None or not ocr.text:
                continue
            placa = normalizar_placa(ocr.text)
            if placa is None:
                continue
            letras = ocr.confidence if isinstance(ocr.confidence, list) else [ocr.confidence]
            confianca = float(resultado.detection.confidence) * float(min(letras[:7] or [0]))
            b = resultado.detection.bounding_box
            leitura = LeituraDePlaca(
                trilha=veiculo.id,
                placa=placa,
                confianca=round(confianca, 3),
                caixa=(
                    (x0 + b.x1) / largura,
                    (y0 + b.y1) / altura,
                    (b.x2 - b.x1) / largura,
                    (b.y2 - b.y1) / altura,
                ),
            )
            if melhor is None or leitura.confianca > melhor.confianca:
                melhor = leitura
        return melhor


class LeitorDePlacas:
    """O OCR fora da thread do YOLO: fila curta, sempre o pedido mais novo.

    `pedir` nunca espera; `colher` devolve o que ficou pronto para quem pediu
    (cada câmera é um `dono`). Pedido que chega com a fila cheia substitui o
    mais velho.

    **Um por processo** (`do_processo`), dividido entre as câmeras: criar e
    destruir os modelos ONNX a cada sessão era mais um objeto nativo morrendo
    na coleta de lixo — onde a ponte caía (2026-10-02).
    """

    _unico: LeitorDePlacas | None = None
    _trava_do_unico = threading.Lock()

    @classmethod
    def do_processo(cls) -> LeitorDePlacas:
        with cls._trava_do_unico:
            if cls._unico is None:
                cls._unico = cls()
            return cls._unico

    def __init__(self) -> None:
        self._fila: queue.Queue[tuple[object, object, Pessoa] | None] = queue.Queue(maxsize=2)
        self._prontas: list[tuple[object, LeituraDePlaca | None, Pessoa, object]] = []
        self._trava = threading.Lock()
        self._placas: Placas | None = None
        self.erro: str | None = None
        self._thread = threading.Thread(target=self._rodar, name="camera-placas", daemon=True)
        self._thread.start()

    def pedir(self, dono: object, bgr, veiculo: Pessoa) -> None:  # noqa: ANN001
        try:
            self._fila.put_nowait((dono, bgr, veiculo))
        except queue.Full:
            try:
                self._fila.get_nowait()
            except queue.Empty:
                pass
            try:
                self._fila.put_nowait((dono, bgr, veiculo))
            except queue.Full:
                pass

    def colher(self, dono: object) -> list[tuple[LeituraDePlaca | None, Pessoa, object]]:
        with self._trava:
            minhas = [p for p in self._prontas if p[0] is dono]
            self._prontas = [p for p in self._prontas if p[0] is not dono][-20:]
        return [(leitura, veiculo, bgr) for _, leitura, veiculo, bgr in minhas]

    def parar(self) -> None:
        try:
            self._fila.put_nowait(None)
        except queue.Full:
            pass

    def _rodar(self) -> None:
        try:
            self._placas = Placas()
        except Exception as erro:  # noqa: BLE001 — sem OCR, o veículo ainda é avisado
            self.erro = f"leitor de placas indisponível ({erro})"
            print(f"[camera] {self.erro}")
            return
        print("[camera] leitor de placas carregado (fast-alpr, CPU)")
        while True:
            pedido = self._fila.get()
            if pedido is None:
                return
            dono, bgr, veiculo = pedido
            try:
                leitura = self._placas.ler(bgr, veiculo)
            except Exception as erro:  # noqa: BLE001 — um quadro ruim não para o leitor
                print(f"[camera] leitura de placa falhou: {erro}")
                leitura = None
            with self._trava:
                self._prontas.append((dono, leitura, veiculo, bgr))


class VotacaoDePlaca:
    """Junta as leituras de uma passagem: a placa é a mais votada, com peso.

    Uma leitura só, mesmo a 90%, pode ser a placa de um carro estacionado ao
    fundo ou um "8" que era "B". Somar a confiança de cada quadro faz a placa
    certa — que aparece em vários — ganhar da errada, que aparece em um.
    """

    def __init__(self) -> None:
        self._votos: dict[str, float] = defaultdict(float)
        self._vezes: dict[str, int] = defaultdict(int)

    def votar(self, leitura: LeituraDePlaca) -> None:
        self._votos[leitura.placa] += leitura.confianca
        self._vezes[leitura.placa] += 1

    @property
    def vazia(self) -> bool:
        return not self._votos

    def vencedora(self) -> tuple[str, float, int] | None:
        """(placa, certeza de 0 a 1, quantas leituras) — ou nada.

        A certeza é a confiança média da vencedora, puxada para baixo pela
        raiz da fatia dos votos que as outras levaram (três "HEO2C84" e um
        "HEO2C64" ainda dão ~0,77) e quando houve uma leitura só.
        """
        if not self._votos:
            return None
        placa = max(self._votos, key=self._votos.__getitem__)
        total = sum(self._votos.values())
        vezes = self._vezes[placa]
        fatia = self._votos[placa] / total if total else 0.0
        media = self._votos[placa] / vezes
        certeza = media * fatia**0.5 * (1.0 if vezes >= 2 else 0.85)
        return placa, round(certeza, 3), vezes

    def certa(self, minimo: float = 0.7, leituras: int = 2) -> bool:
        vencedora = self.vencedora()
        return vencedora is not None and vencedora[1] >= minimo and vencedora[2] >= leituras


# --- a cor ---------------------------------------------------------------------

def cor_do_veiculo(bgr, veiculo: Pessoa) -> str | None:  # noqa: ANN001
    """A cor da lataria, pelo miolo da caixa: "branco", "prata", "cinza"…

    Só o miolo (de 20% a 80% em x, de 30% a 85% em y): fora dele está chão e
    muro. Dentro, vidro e reflexo atrapalham. Os pixels viram 4 grupos
    (k-médias); o grupo claro e sem cor é reflexo do céu e sai — a não ser que
    seja mais da metade, e aí o carro é branco mesmo. A cor é a média do
    resto, pesada pelo tamanho de cada grupo.

    Medido no Palio cinza do Quintal, molhado de chuva (2026-10-02): o reflexo
    era 46% do capô, e o grupo maior dizia "branco".

    É descrição, não identidade: com a placa consultada, vale a cor do
    documento (`apps/api`).
    """
    import cv2
    import numpy as np

    altura, largura = bgr.shape[:2]
    x1 = int((veiculo.x + veiculo.w * 0.2) * largura)
    x2 = int((veiculo.x + veiculo.w * 0.8) * largura)
    y1 = int((veiculo.y + veiculo.h * 0.3) * altura)
    y2 = int((veiculo.y + veiculo.h * 0.85) * altura)
    miolo = bgr[max(0, y1):max(0, y2), max(0, x1):max(0, x2)]
    if miolo.size < 300:
        return None
    pequeno = cv2.resize(miolo, (48, 48), interpolation=cv2.INTER_AREA)
    pixels = pequeno.reshape(-1, 3).astype(np.float32)
    criterio = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 1.0)
    _, rotulos, centros = cv2.kmeans(pixels, 4, None, criterio, 3, cv2.KMEANS_PP_CENTERS)
    contagem = np.bincount(rotulos.flatten(), minlength=4).astype(np.float64)
    total = contagem.sum()
    pesos = contagem.copy()
    for i, (cb, cg, cr) in enumerate(centros):
        maior, menor = max(cb, cg, cr), min(cb, cg, cr)
        reflexo = maior > 215 and (maior - menor) / max(maior, 1) < 0.25
        if reflexo and contagem[i] / total < 0.55:
            pesos[i] = 0
    if pesos.sum() == 0:
        pesos = contagem
    b, g, r = (centros * pesos[:, None]).sum(axis=0) / pesos.sum()
    return nome_da_cor(float(r), float(g), float(b))


def nome_da_cor(r: float, g: float, b: float) -> str:
    """RGB → o nome que se diz de carro no Brasil."""
    import colorsys

    h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
    if v < 0.22:
        return "preto"
    graus = h * 360
    # O azul fraco é o tom que a câmera põe em tudo (balanço de branco, chuva,
    # infravermelho): carro azul de verdade tem bem mais saturação.
    neutro = s < 0.2 or (s < 0.45 and 190 <= graus <= 230)
    if neutro or v < 0.3:
        if v > 0.78:
            return "branco"
        if v > 0.58:
            return "prata"
        return "cinza"
    if graus < 15 or graus >= 340:
        return "vermelho" if v > 0.35 else "vinho"
    if graus < 40:
        return "laranja" if v > 0.6 else "marrom"
    if graus < 70:
        return "amarelo" if v > 0.55 else "bege"
    if graus < 170:
        return "verde"
    if graus < 260:
        return "azul"
    return "roxo"


# --- as fotos ------------------------------------------------------------------

def rotulo_do_veiculo(veiculo: Pessoa) -> str:
    return f"{ROTULO_DO_TIPO.get(veiculo.classe, 'Veículo')} {veiculo.confianca:.0%}"


def ampliar_placa(bgr, caixa: tuple[float, float, float, float]) -> bytes:  # noqa: ANN001
    """A placa de perto: recorte com folga, ampliado a 480 px e com nitidez.

    Ampliar não cria detalhe — é para o dono ler no celular o que o OCR leu.
    """
    import cv2

    altura, largura = bgr.shape[:2]
    x, y, w, h = caixa
    fx, fy = w * 0.25, h * 0.35
    x1, y1 = max(0, int((x - fx) * largura)), max(0, int((y - fy) * altura))
    x2 = min(largura, int((x + w + fx) * largura))
    y2 = min(altura, int((y + h + fy) * altura))
    recorte = bgr[y1:y2, x1:x2]
    if recorte.size == 0:
        raise ValueError("recorte da placa vazio")
    escala = 480 / max(1, recorte.shape[1])
    grande = cv2.resize(recorte, None, fx=escala, fy=escala, interpolation=cv2.INTER_CUBIC)
    borrada = cv2.GaussianBlur(grande, (0, 0), 2.0)
    nitida = cv2.addWeighted(grande, 1.6, borrada, -0.6, 0)
    ok, jpeg = cv2.imencode(".jpg", nitida, [cv2.IMWRITE_JPEG_QUALITY, 92])
    if not ok:
        raise RuntimeError("cv2.imencode falhou")
    return jpeg.tobytes()


def ampliar_veiculo(bgr, veiculo: Pessoa) -> bytes:  # noqa: ANN001
    """Sem placa legível, a segunda foto é o veículo inteiro de perto."""
    import cv2

    recorte, _, _ = _recorte(bgr, veiculo, folga=0.04)
    if recorte.size == 0:
        raise ValueError("recorte do veículo vazio")
    escala = min(2.0, 720 / max(1, recorte.shape[1]))
    grande = cv2.resize(recorte, None, fx=escala, fy=escala, interpolation=cv2.INTER_CUBIC)
    ok, jpeg = cv2.imencode(".jpg", grande, [cv2.IMWRITE_JPEG_QUALITY, 88])
    if not ok:
        raise RuntimeError("cv2.imencode falhou")
    return jpeg.tobytes()


def iou(a: Pessoa, b: Pessoa) -> float:
    x1, y1 = max(a.x, b.x), max(a.y, b.y)
    x2, y2 = min(a.x + a.w, b.x + b.w), min(a.y + a.h, b.y + b.h)
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    uniao = a.w * a.h + b.w * b.h - inter
    return inter / uniao if uniao > 0 else 0.0


@dataclass(slots=True)
class PassagemDeVeiculo:
    """Um veículo enquanto está em cena — com as trilhas que foram dele."""

    numero: int
    inicio: float
    ultima_vista: float
    caixa: Pessoa
    trilhas: set[int] = field(default_factory=set)
    vistas: int = 0
    confirmada: bool = False
    votacao: VotacaoDePlaca = field(default_factory=VotacaoDePlaca)
    # O melhor quadro para a foto: (nota, bgr, veículos do quadro, o fotografado).
    candidato: tuple[float, object, list[Pessoa], Pessoa] | None = None
    # A melhor leitura da placa vencedora, com o quadro dela — a ampliada.
    melhor_leitura: tuple[LeituraDePlaca, object] | None = None
    fotografada: bool = False
    # A placa já mandada à API (na foto ou depois dela).
    placa_avisada: str | None = None
    ultima_leitura_pedida: float = 0.0
    leituras_pedidas: int = 0
    # O que o overlay escreve no veículo (`protocolo.RotuloDeVeiculo`).
    rotulo: dict[str, str] | None = None
    # A cor vista na foto — vai ao overlay até a consulta trazer a do documento.
    cor: str | None = None
    # Veículo visto só de relance (`VigiaDeRelance`): sem trilha, e a saída é
    # declarada logo — ele já passou.
    de_relance: bool = False


# Quanto esperar sem ver o veículo de relance para dizer que saiu.
AUSENCIA_DO_RELANCE_S = 2.0


class VigiaDeRelance:
    """O veículo que o YOLO só vê **de relance** — e que passa mesmo assim.

    Pedido do Jose em 2026-10-03, com o MELHORIA_4.mp4: à noite, um carro e uma
    moto atravessaram a Entrada e nada foi avisado. O YOLO os viu — o carro com
    0,08 a 0,32 em sete quadros, a moto com 0,13 a 0,31 em nove — mas o piso de
    aviso é 0,45: farol estourado e borrão de movimento derrubam a nota.

    Baixar o piso faria o vaso de planta virar carro. Aqui a nota fraca só vale
    **somada ao movimento**: `vistas` detecções fracas em `janela_s`, e o
    objeto andando a pelo menos `velocidade` (fração do quadro por segundo).
    Carro estacionado, sombra e reflexo não andam; gente andando não é veículo
    para o YOLO nem de relance.

    Fica de fora a caixa do tamanho da cena (`area_max`): é o clarão do farol
    no quadro inteiro, que o modelo às vezes chama de carro.
    """

    def __init__(  # noqa: PLR0913
        self,
        janela_s: float = 1.5,
        vistas: int = 3,
        piso: float = 0.10,
        velocidade: float = 0.25,
        descanso_s: float = 4.0,
        area_max: float = 0.45,
    ) -> None:
        self._janela_s = janela_s
        self._vistas = vistas
        self.piso = piso
        self._velocidade = velocidade
        self._descanso_s = descanso_s
        self._area_max = area_max
        self._vistos: list[tuple[float, Pessoa]] = []
        self._descansa_ate = 0.0

    def esquecer(self) -> None:
        self._vistos = []

    def observar(self, fracos: list[Pessoa], agora: float) -> tuple[Pessoa, float] | None:
        """`(caixa, primeira_vista)` quando um veículo de relance passou.

        A caixa é a do quadro de agora, com a classe mais votada da janela.
        """
        self._vistos = [(t, c) for t, c in self._vistos if agora - t <= self._janela_s]
        validos = [
            c for c in fracos if c.confianca >= self.piso and c.w * c.h <= self._area_max
        ]
        if not validos or agora < self._descansa_ate:
            return None
        atual = max(validos, key=lambda c: c.confianca)
        self._vistos.append((agora, atual))
        if len(self._vistos) < self._vistas:
            return None

        quando, primeira = self._vistos[0]
        duracao = agora - quando
        if duracao < 0.15:
            return None
        andou = (
            (atual.x + atual.w / 2 - primeira.x - primeira.w / 2) ** 2
            + (atual.y + atual.h / 2 - primeira.y - primeira.h / 2) ** 2
        ) ** 0.5
        if andou / duracao < self._velocidade or andou < 0.06:
            return None

        votos: dict[str, float] = {}
        for _, caixa in self._vistos:
            votos[caixa.classe] = votos.get(caixa.classe, 0.0) + caixa.confianca
        classe = max(votos, key=lambda nome: votos[nome])
        melhor = max(caixa.confianca for _, caixa in self._vistos)
        self._vistos = []
        self._descansa_ate = agora + self._descanso_s
        return replace(atual, classe=classe, confianca=melhor), quando


class VigiaDeVeiculos:
    """Uma passagem **por veículo**, e não uma por cena como a das pessoas.

    O motivo é o Quintal (2026-10-02): o Palio fica estacionado. Com uma
    passagem por cena, o carro parado a seguraria para sempre, e o carro que
    chegasse depois nunca seria avisado.

    - **Chegada** com `confirmacao` detecções seguidas (sem buraco de 1 s): o
      mesmo filtro de fantasma das pessoas.
    - **O rastreador troca o id** de um carro parado quando alguém passa na
      frente. Trilha nova que nasce **no lugar** de uma passagem cujas trilhas
      sumiram (caixas com IoU ≥ `sobreposicao`) é dela — não é carro novo.
    - **Saída** depois de `ausencia_s` sem nenhuma trilha da passagem.
      A permanência vai da primeira à última vez visto.
    """

    def __init__(
        self, ausencia_s: float = 15.0, confirmacao: int = 3, sobreposicao: float = 0.4
    ) -> None:
        self._ausencia_s = ausencia_s
        self._confirmacao = confirmacao
        self._sobreposicao = sobreposicao
        self._numero = 0
        self.passagens: dict[int, PassagemDeVeiculo] = {}

    def de_relance(self, caixa: Pessoa, inicio: float, agora: float) -> PassagemDeVeiculo:
        """Abre, já confirmada, a passagem de um veículo visto de relance.

        Sem trilha: o rastreador nunca o pegou. Sai sozinha em
        `AUSENCIA_DO_RELANCE_S`.
        """
        self._numero += 1
        passagem = PassagemDeVeiculo(
            numero=self._numero,
            inicio=inicio,
            ultima_vista=agora,
            caixa=caixa,
            vistas=self._confirmacao,
            confirmada=True,
            de_relance=True,
        )
        self.passagens[passagem.numero] = passagem
        return passagem

    def da_trilha(self, trilha: int | None) -> PassagemDeVeiculo | None:
        if trilha is None:
            return None
        return next((p for p in self.passagens.values() if trilha in p.trilhas), None)

    def observar(
        self, veiculos: list[Pessoa], agora: float
    ) -> tuple[list[PassagemDeVeiculo], list[tuple[PassagemDeVeiculo, float]]]:
        chegadas: list[PassagemDeVeiculo] = []
        presentes = {v.id for v in veiculos if v.id is not None}
        for veiculo in veiculos:
            if veiculo.id is None:
                continue
            passagem = self.da_trilha(veiculo.id)
            if passagem is None:
                passagem = self._herdeira(veiculo, presentes)
            if passagem is None:
                self._numero += 1
                passagem = PassagemDeVeiculo(
                    numero=self._numero, inicio=agora, ultima_vista=agora, caixa=veiculo
                )
                self.passagens[passagem.numero] = passagem
            passagem.trilhas.add(veiculo.id)
            if not passagem.confirmada and agora - passagem.ultima_vista > 1.0:
                # Buraco antes de confirmar: era fantasma, recomeça a contar.
                passagem.vistas = 0
                passagem.inicio = agora
            passagem.vistas += 1
            passagem.ultima_vista = agora
            passagem.caixa = veiculo
            if not passagem.confirmada and passagem.vistas >= self._confirmacao:
                passagem.confirmada = True
                chegadas.append(passagem)

        saidas: list[tuple[PassagemDeVeiculo, float]] = []
        for numero, passagem in list(self.passagens.items()):
            if passagem.trilhas & presentes:
                continue
            limite = (
                AUSENCIA_DO_RELANCE_S
                if passagem.de_relance
                else self._ausencia_s
                if passagem.confirmada
                else 1.0
            )
            if agora - passagem.ultima_vista >= limite:
                del self.passagens[numero]
                if passagem.confirmada:
                    saidas.append((passagem, passagem.ultima_vista - passagem.inicio))
        return chegadas, saidas

    def _herdeira(
        self, veiculo: Pessoa, presentes: set[int | None]
    ) -> PassagemDeVeiculo | None:
        """A passagem sem trilha em cena cuja última caixa é a deste veículo."""
        melhor, maior = None, self._sobreposicao
        for passagem in self.passagens.values():
            if passagem.trilhas & presentes:
                continue
            sobreposta = iou(passagem.caixa, veiculo)
            if sobreposta >= maior:
                melhor, maior = passagem, sobreposta
        return melhor

    def esquecer(self) -> None:
        self.passagens.clear()
