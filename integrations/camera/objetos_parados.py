"""Veículo que nunca se mexeu não é veículo: a caixa da Garagem (2026-10-07).

O caso: na câmera "Garagem" do MR Despachante, uma caixa de papelão sobre outra
saía "Veículo 50%" — o COCO não tem caixa, e o `26s` a chama de _truck_. O piso
do veículo é 45%: a nota oscilava em volta dele, a caixa "sumia" e "voltava", e
cada volta virava uma passagem nova — push e WhatsApp "toda hora", nas palavras
do cliente.

A regra: **um veículo só passa adiante depois de andar.** Carro e moto entram
em cena andando; caixa, expositor e armário não saem do lugar. Enquanto a caixa
de um "veículo" não se desloca, ele fica retido aqui: sem chegada, sem foto, sem
overlay, sem aviso. Andou uma vez, passa daí em diante — parado ou não, como
sempre (o carro que estaciona continua sendo o carro, e a saída dele sai).

**Andar** é o centro da caixa se deslocar `deslocamento` (fração do quadro)
desde a âncora. A âncora volta para a caixa atual a cada passo **brusco** —
a caixa que muda de tamanho (`proporcao`) ou de formato (`formato`) de uma vez:
é a pessoa passando na frente da caixa de papelão, que corta um pedaço dela e
devolve no quadro seguinte. Carro andando muda de tamanho aos poucos.

**Vindo de frente** (2026-10-08): o carro que entra direto na direção da
câmera mal desloca o centro, mas cresce. Crescer `crescimento` vezes (área)
desde a âncora, aos poucos, também é andar. Encolher não conta.
Tremida do detector não soma: a conta é do deslocamento líquido, não do
caminho percorrido.

O custo, que é de propósito: o carro que **já estava parado** quando o Zelo
abriu não é avisado até sair do lugar — e então é avisado ao sair. Antes ele
era avisado a cada vez que o Zelo abria.

Ligado por `CAMERA_VEICULO_EXIGE_MOVIMENTO` (`transmissao.py`). Só stdlib.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol


class Caixa(Protocol):
    x: float
    y: float
    w: float
    h: float
    id: int | None


def _centro(caixa: Caixa) -> tuple[float, float]:
    return caixa.x + caixa.w / 2, caixa.y + caixa.h / 2


def _area(caixa: Caixa) -> float:
    return max(caixa.w * caixa.h, 1e-9)


def _iou(a: Caixa, b: Caixa) -> float:
    x1, y1 = max(a.x, b.x), max(a.y, b.y)
    x2, y2 = min(a.x + a.w, b.x + b.w), min(a.y + a.h, b.y + b.h)
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    uniao = a.w * a.h + b.w * b.h - inter
    return inter / uniao if uniao > 0 else 0.0


@dataclass(slots=True)
class _Visto:
    ancora: Caixa
    ultima_caixa: Caixa
    ultima: float
    primeira: float
    vistas: int = 0
    andou: bool = False
    avisado: bool = False
    trilhas: set[int] = field(default_factory=set)


class FiltroDeVeiculoParado:
    """Segura o "veículo" que não se mexe; solta o que anda."""

    def __init__(
        self,
        deslocamento: float = 0.05,
        proporcao: tuple[float, float] = (0.75, 1.33),
        formato: tuple[float, float] = (0.85, 1.18),
        esquecer_s: float = 30.0,
        sobreposicao: float = 0.5,
        crescimento: float = 1.5,
    ) -> None:
        self._deslocamento = deslocamento
        self._crescimento = crescimento
        self._proporcao = proporcao
        self._formato = formato
        self._esquecer_s = esquecer_s
        self._sobreposicao = sobreposicao
        self._vistos: list[_Visto] = []
        # Retidos que acabaram de completar 3 vistas parados — para o log dizer
        # uma vez "ignorando objeto parado", e não a cada quadro.
        self.novos_retidos: list[Caixa] = []

    def esquecer(self) -> None:
        self._vistos = []

    @property
    def retidos(self) -> int:
        return sum(1 for visto in self._vistos if not visto.andou)

    def filtrar(self, veiculos: list[Caixa], agora: float) -> list[Caixa]:
        """Os veículos que já andaram. Os parados ficam de fora."""
        self.novos_retidos = []
        self._vistos = [v for v in self._vistos if agora - v.ultima <= self._esquecer_s]
        usados: set[int] = set()
        soltos: list[Caixa] = []
        for veiculo in veiculos:
            visto = self._achar(veiculo, usados)
            if visto is None:
                visto = _Visto(
                    ancora=veiculo, ultima_caixa=veiculo, ultima=agora, primeira=agora
                )
                self._vistos.append(visto)
            else:
                self._atualizar(visto, veiculo)
            usados.add(id(visto))
            visto.ultima_caixa = veiculo
            visto.ultima = agora
            visto.vistas += 1
            if veiculo.id is not None:
                visto.trilhas.add(veiculo.id)
            if visto.andou:
                soltos.append(veiculo)
            elif visto.vistas >= 3 and not visto.avisado:
                visto.avisado = True
                self.novos_retidos.append(veiculo)
        return soltos

    def _achar(self, veiculo: Caixa, usados: set[int]) -> _Visto | None:
        livres = [v for v in self._vistos if id(v) not in usados]
        if veiculo.id is not None:
            for visto in livres:
                if veiculo.id in visto.trilhas:
                    return visto
        melhor, maior = None, self._sobreposicao
        for visto in livres:
            sobreposta = _iou(visto.ultima_caixa, veiculo)
            if sobreposta >= maior:
                melhor, maior = visto, sobreposta
        return melhor

    def _atualizar(self, visto: _Visto, veiculo: Caixa) -> None:
        if visto.andou:
            return
        anterior = visto.ultima_caixa
        razao = _area(veiculo) / _area(anterior)
        formato = (veiculo.w / max(veiculo.h, 1e-9)) / (anterior.w / max(anterior.h, 1e-9))
        if not (
            self._proporcao[0] <= razao <= self._proporcao[1]
            and self._formato[0] <= formato <= self._formato[1]
        ):
            # Mudou de tamanho ou de formato de uma vez: alguém na frente, ou o
            # detector pegou só um pedaço. Não é andar — recomeça a conta daqui.
            visto.ancora = veiculo
            return
        if _area(veiculo) / _area(visto.ancora) < self._proporcao[0]:
            # Encolheu aos poucos desde a âncora: alguém entrando devagar na
            # frente. O centro anda junto, e isso não é o objeto andar.
            visto.ancora = veiculo
            return
        cx, cy = _centro(veiculo)
        ax, ay = _centro(visto.ancora)
        if ((cx - ax) ** 2 + (cy - ay) ** 2) ** 0.5 >= self._deslocamento:
            visto.andou = True
        elif _area(veiculo) / _area(visto.ancora) >= self._crescimento:
            # Vindo de frente para a câmera: o centro quase não anda, mas a
            # caixa cresce aos poucos. Só crescer conta — encolher aos poucos
            # é o mais comum de uma pessoa entrando na frente da caixa.
            visto.andou = True
