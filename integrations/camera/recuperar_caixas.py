"""Recupera as caixas das pessoas nas fotos de passagens antigas.

Até 2026-10-05 a foto da passagem não guardava onde cada pessoa estava — e
sem isso a "Chamada" só deixa nomear a pessoa da foto, mesmo com duas no
quadro (o balcão do Canal 3, 13:17). Este script, de uma vez só:

1. acha as pessoas que a **própria foto marcou** — as caixas azuis que a
   ponte desenhou — e, dentro de cada uma, a caixa exata pelo mesmo YOLO da
   ponte (com piso baixo: as caixas e os rótulos desenhados cobrem parte da
   pessoa, e o YOLO sozinho perdia gente);
2. casa cada pessoa achada com uma trilha da passagem pelo **recorte de
   corpo** que a ponte guardou de cada uma (`corpo.jpg`, `amostra-N-corpo.jpg`):
   o da foto saiu deste mesmo quadro, e bate quase pixel a pixel;
3. grava as caixas na passagem (`caixas`), com cópia do arquivo de antes.

Quem não casa com trilha nenhuma ganha um número negativo, como a ponte faz
hoje: tem cartão, mas nenhuma amostra para ensinar. Na dúvida, não casa.

Uso (Python da ponte):

    py -V:3.12 -m integrations.camera.recuperar_caixas            # só mostra
    py -V:3.12 -m integrations.camera.recuperar_caixas --aplicar  # grava
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import cv2
import numpy as np

RAIZ = Path(__file__).resolve().parents[2]
PASTA_PADRAO = RAIZ / "apps" / "api" / "dados" / "camera"
MODELO = Path(__file__).resolve().parent / "modelos" / "yolo26s.pt"

# A caixa desenhada e o rótulo azul ficam na borda do recorte: 8% para dentro.
MIOLO = 0.08
TAMANHO = (48, 112)  # largura, altura — o corpo é alto
# Casa com a trilha só acima disto, e com folga sobre a segunda.
CASA = 0.55
FOLGA = 0.08


AZUL_BGR = np.array([235, 99, 37], dtype=np.int16)  # o azul da caixa da ponte


def ler(caminho: Path) -> np.ndarray | None:
    """`imdecode`, e não `imread`: o ultralytics troca o `cv2.imread` do
    processo, e a leitura vinha vazia (já visto na âncora, 2026-10-02)."""
    if not caminho.exists():
        return None
    return cv2.imdecode(np.fromfile(caminho, dtype=np.uint8), cv2.IMREAD_COLOR)


def caixas_azuis(foto: np.ndarray) -> list[tuple[int, int, int, int]]:
    """As marcas que a ponte desenhou: (x, y, largura, altura) de cada uma,
    com o rótulo junto — é o que o dono vê na foto."""
    distancia = np.abs(foto.astype(np.int16) - AZUL_BGR).sum(axis=2)
    mascara = (distancia < 90).astype(np.uint8) * 255
    quantos, _, estat, _ = cv2.connectedComponentsWithStats(mascara)
    return [
        (int(x), int(y), int(w), int(h))
        for x, y, w, h, area in estat[1:quantos]
        if area > 150 and w > 10 and h > 20
    ]


def pessoas_da_foto(modelo, foto: np.ndarray) -> list[dict]:  # noqa: ANN001
    """As pessoas que a foto marcou, cada uma com a caixa do YOLO.

    Marca sem YOLO dentro (a pessoa toda coberta pelo rótulo) fica com a
    própria marca, sem o rótulo de cima.
    """
    alt, larg = foto.shape[:2]
    achadas: list[tuple[float, list[float]]] = []
    for tamanho in (960, 1280):
        resultado = modelo.predict(foto, classes=[0], conf=0.05, imgsz=tamanho, verbose=False)[0]
        achadas += list(zip(resultado.boxes.conf.tolist(), resultado.boxes.xyxy.tolist(), strict=True))
    achadas.sort(key=lambda par: -par[0])

    def iou(a: list[float], b: list[float]) -> float:
        x0, y0 = max(a[0], b[0]), max(a[1], b[1])
        x1, y1 = min(a[2], b[2]), min(a[3], b[3])
        meio = max(0.0, x1 - x0) * max(0.0, y1 - y0)
        soma = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - meio
        return meio / soma if soma > 0 else 0.0

    caixas: list[tuple[float, list[float]]] = []
    for marca in caixas_azuis(foto):
        mx, my, mw, mh = marca
        dentro = [
            (c, b)
            for c, b in achadas
            if mx <= (b[0] + b[2]) / 2 <= mx + mw and my <= (b[1] + b[3]) / 2 <= my + mh
        ]
        unicas: list[tuple[float, list[float]]] = []
        for c, b in dentro:
            if all(iou(b, outra) < 0.5 for _, outra in unicas):
                unicas.append((c, b))
        # Marcas que se cruzam viram uma mancha só: aí valem as caixas do
        # YOLO dentro dela — uma por pessoa.
        if not unicas:
            rotulo = max(12, int(mh * 0.18))
            unicas = [(0.0, [mx, my + rotulo, mx + mw, my + mh])]
        for c, b in unicas:
            if all(iou(b, outra) < 0.5 for _, outra in caixas):
                caixas.append((c, b))
    return [
        {
            "x": round(b[0] / larg, 4),
            "y": round(b[1] / alt, 4),
            "w": round((b[2] - b[0]) / larg, 4),
            "h": round((b[3] - b[1]) / alt, 4),
            **({"confianca": round(c, 3)} if c > 0 else {}),
        }
        for c, b in caixas
    ]


def recorte(imagem: np.ndarray, x: float, y: float, w: float, h: float) -> np.ndarray | None:
    alt, larg = imagem.shape[:2]
    x0 = int((x + w * MIOLO) * larg)
    y0 = int((y + h * MIOLO) * alt)
    x1 = int((x + w * (1 - MIOLO)) * larg)
    y1 = int((y + h * (1 - MIOLO)) * alt)
    if x1 - x0 < 4 or y1 - y0 < 4:
        return None
    return imagem[max(0, y0) : y1, max(0, x0) : x1]


def semelhanca(a: np.ndarray, b: np.ndarray) -> float:
    """Cor (histograma HSV) e forma (correlação em cinza), de 0 a 1."""
    a = cv2.resize(a, TAMANHO, interpolation=cv2.INTER_AREA)
    b = cv2.resize(b, TAMANHO, interpolation=cv2.INTER_AREA)
    histogramas = []
    for imagem in (a, b):
        hsv = cv2.cvtColor(imagem, cv2.COLOR_BGR2HSV)
        hist = cv2.calcHist([hsv], [0, 1], None, [16, 8], [0, 180, 0, 256])
        histogramas.append(cv2.normalize(hist, hist).flatten())
    cor = max(0.0, float(cv2.compareHist(histogramas[0], histogramas[1], cv2.HISTCMP_CORREL)))
    cinza_a = cv2.cvtColor(a, cv2.COLOR_BGR2GRAY).astype(np.float32)
    cinza_b = cv2.cvtColor(b, cv2.COLOR_BGR2GRAY).astype(np.float32)
    forma = float(cv2.matchTemplate(cinza_a, cinza_b, cv2.TM_CCOEFF_NORMED)[0][0])
    return 0.5 * cor + 0.5 * max(0.0, forma)


def corpos_da_passagem(pasta: Path, passagem: dict) -> dict[int, list[np.ndarray]]:
    """Os recortes de corpo de cada trilha — o da foto e os das amostras."""
    corpos: dict[int, list[np.ndarray]] = {}
    da_foto = passagem.get("trilha")
    # Sem trilha na foto (o rastreador ainda não tinha numerado), o corpo da
    # foto fica na trilha -1 — a mesma que a API dá às amostras sem trilha.
    imagem = ler(pasta / "corpo.jpg")
    if imagem is not None:
        corpos.setdefault(da_foto if da_foto is not None else -1, []).append(imagem)
    for amostra in passagem.get("amostras", []):
        trilha = amostra.get("trilha")
        arquivo = pasta / f"amostra-{amostra['i']}-corpo.jpg"
        if trilha is None or not amostra.get("temCorpo"):
            continue
        imagem = ler(arquivo)
        if imagem is not None:
            corpos.setdefault(trilha, []).append(imagem)
    return corpos


def casar(caixas: list[dict], foto: np.ndarray, corpos: dict[int, list[np.ndarray]], da_foto: int | None) -> list[dict]:
    """Uma trilha para cada caixa — a da foto primeiro, depois as outras."""
    notas: dict[tuple[int, int], float] = {}
    for indice, caixa in enumerate(caixas):
        pedaco = recorte(foto, caixa["x"], caixa["y"], caixa["w"], caixa["h"])
        if pedaco is None:
            continue
        for trilha, lista in corpos.items():
            notas[(indice, trilha)] = max(semelhanca(pedaco, corpo) for corpo in lista)

    dono: dict[int, int] = {}
    usadas: set[int] = set()
    # A pessoa da foto: o corpo dela saiu deste quadro — a melhor caixa é ela.
    if da_foto is not None and da_foto in corpos:
        indice = max(range(len(caixas)), key=lambda i: notas.get((i, da_foto), 0.0))
        if notas.get((indice, da_foto), 0.0) >= CASA:
            dono[indice] = da_foto
            usadas.add(da_foto)
    # As outras, da mais certa para a menos, com folga sobre a segunda.
    pares = sorted(
        ((nota, indice, trilha) for (indice, trilha), nota in notas.items()),
        reverse=True,
    )
    for nota, indice, trilha in pares:
        if indice in dono or trilha in usadas or nota < CASA:
            continue
        segunda = max(
            (n for (i, t), n in notas.items() if i == indice and t != trilha and t not in usadas),
            default=0.0,
        )
        if nota - segunda < FOLGA:
            continue
        dono[indice] = trilha
        usadas.add(trilha)

    resultado = []
    for indice, caixa in enumerate(caixas):
        # Sem dono: um número negativo que não colide com o -1 das amostras
        # sem trilha (a pessoa da foto, quando o rastreador não a numerou).
        resultado.append({**caixa, "trilha": dono.get(indice, -(100 + indice))})
    return resultado


def main() -> None:
    argumentos = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    argumentos.add_argument("--pasta", type=Path, default=PASTA_PADRAO)
    argumentos.add_argument("--aplicar", action="store_true", help="grava (sem isto, só mostra)")
    opcoes = argumentos.parse_args()

    from ultralytics import YOLO

    modelo = YOLO(str(MODELO))
    for arquivo in sorted(opcoes.pasta.glob("*-*/passagem.json")):
        passagem = json.loads(arquivo.read_text(encoding="utf-8"))
        pasta = arquivo.parent
        if passagem.get("veiculo") or passagem.get("caixas") or not (pasta / "original.jpg").exists():
            continue
        foto = ler(pasta / "original.jpg")
        if foto is None:
            continue
        caixas = pessoas_da_foto(modelo, foto)
        if not caixas:
            print(f"{passagem['id']}: nenhuma pessoa achada na foto — fica como está")
            continue
        da_foto = passagem.get("trilha")
        casadas = casar(
            caixas, foto, corpos_da_passagem(pasta, passagem), da_foto if da_foto is not None else -1
        )
        descricao = ", ".join(
            f"{c.get('confianca', 0):.0%} x={c['x']:.2f} → trilha {c['trilha']}" for c in casadas
        )
        print(f"{passagem['id']} ({passagem.get('camera')}, {passagem['em'][11:16]}Z): {descricao}")
        if opcoes.aplicar:
            copia = pasta / "passagem.antes-das-caixas.json"
            if not copia.exists():
                shutil.copyfile(arquivo, copia)
            passagem["caixas"] = casadas
            passagem["caixasRecuperadas"] = True
            arquivo.write_text(json.dumps(passagem), encoding="utf-8")
    if not opcoes.aplicar:
        print("\n(nada gravado — rode com --aplicar para gravar)")


if __name__ == "__main__":
    main()
