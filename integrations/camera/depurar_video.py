"""Depurar a câmera quadro a quadro, a partir de um vídeo gravado.

Pedido do Jose em 2026-10-02, depois de dois vídeos de erro (ERROS.mp4 e
ERRO_2.mp4) investigados à mão: roda **o mesmo** YOLO, o mesmo rastreador, a
mesma campainha (`VigiaDaPorta`), a mesma zona de invasão e a mesma âncora da
ponte sobre cada quadro, e entrega:

- `anotado.mp4` — o vídeo com as caixas, a trilha, os pontos do corpo que
  tocam a zona, as zonas (âmbar e vermelha), o estado da âncora e uma faixa
  "CAMPAINHA" / "INVASÃO" no quadro em que ela tocaria;
- `index.html` — o vídeo com avanço quadro a quadro (← →), a lista de
  eventos para pular até eles e o que a ponte via em cada quadro;
- `linha_do_tempo.json` — tudo isso em dado.

Serve tanto para a gravação da tela do painel (o vídeo da câmera é achado
sozinho dentro dela) quanto para um vídeo da câmera direto.

    py -V:3.12 -m integrations.camera.depurar_video ERRO_2.mp4 --camera Quintal

A zona e a referência da âncora vêm do que está salvo para a câmera (o banco
em `apps/api/dados/`). Sem `--camera`, use `--zona "x,y;x,y;…"`. A zona de
ignorar (`--ignorar`, ou a salva) tira a pessoa quase inteira dentro dela,
como a ponte: ela aparece cinza e não toca nada.
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from dataclasses import dataclass, field
from pathlib import Path

import av
import cv2
import numpy as np

from .ancora import AncoraDaZona, comparar, miniatura
from .protocolo import PONTOS_DO_CORPO, VigiaDaPorta, coberta, dentro, encosta, ler_zona

RAIZ = Path(__file__).resolve().parents[2]
DADOS = RAIZ / "apps" / "api" / "dados"
SAIDA_PADRAO = DADOS / "depuracao"

AMBAR = (11, 158, 245)  # BGR
VERMELHO = (38, 38, 220)
AZUL = (235, 99, 37)
VERDE = (74, 163, 22)
BRANCO = (255, 255, 255)
CINZA = (160, 160, 160)


@dataclass
class Camera:
    nome: str
    zona: tuple | None = None
    invasao: tuple | None = None
    ignorar: tuple | None = None
    referencia: Path | None = None


@dataclass
class Quadro:
    t: float
    pessoas: list[dict] = field(default_factory=list)
    ancora: dict | None = None
    eventos: list[str] = field(default_factory=list)


def camera_salva(nome: str) -> Camera:
    """A zona, a de invasão e a referência da âncora da câmera salva."""
    banco = DADOS / "iron.db"
    conexao = sqlite3.connect(f"file:{banco}?mode=ro", uri=True)
    try:
        linha = conexao.execute(
            "select valor from preferencia where chave = 'camera.lista'"
        ).fetchone()
    finally:
        conexao.close()
    for salva in json.loads(linha[0]) if linha else []:
        if salva.get("nome", "").lower() == nome.lower():
            referencia = DADOS / "camera" / "zonas" / f"{salva['id']}.png"
            return Camera(
                nome=salva["nome"],
                zona=ler_zona(salva.get("zonaDaPorta", "")),
                invasao=ler_zona(salva.get("zonaDeInvasao", "")),
                ignorar=ler_zona(salva.get("zonaDeIgnorar", "")),
                referencia=referencia if referencia.is_file() else None,
            )
    raise SystemExit(f"nenhuma câmera salva com o nome {nome!r}")


def achar_recorte(caminho: Path) -> tuple[int, int, int, int]:
    """Onde está o vídeo da câmera dentro da gravação da tela.

    O painel é escuro e a imagem da câmera, não: a maior região clara e
    retangular do quadro mediano de alguns quadros é o vídeo. Num vídeo da
    câmera direto, é o quadro inteiro.
    """
    captura = cv2.VideoCapture(str(caminho))
    total = int(captura.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
    amostras = []
    for indice in np.linspace(0, total - 1, 7).astype(int):
        captura.set(cv2.CAP_PROP_POS_FRAMES, int(indice))
        ok, quadro = captura.read()
        if ok:
            amostras.append(cv2.cvtColor(quadro, cv2.COLOR_BGR2GRAY))
    captura.release()
    if not amostras:
        raise SystemExit("não consegui ler o vídeo")
    mediana = np.median(np.stack(amostras), axis=0).astype(np.uint8)
    altura, largura = mediana.shape
    _, claro = cv2.threshold(mediana, 40, 255, cv2.THRESH_BINARY)
    # Fecha os buracos da própria imagem, mas sem colar nela as abas e os
    # botões do painel, que ficam a poucos pixels: o recorte errado desloca a
    # zona desenhada por cima.
    claro = cv2.morphologyEx(claro, cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
    contornos, _ = cv2.findContours(claro, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contornos:
        return 0, 0, largura, altura
    x, y, w, h = cv2.boundingRect(max(contornos, key=cv2.contourArea))
    if w * h < 0.2 * largura * altura:
        return 0, 0, largura, altura
    return x, y, w, h


def _poligono(imagem: np.ndarray, zona: tuple, cor: tuple, rotulo: str) -> None:
    altura, largura = imagem.shape[:2]
    pontos = np.array([(x * largura, y * altura) for x, y in zona], np.int32)
    camada = imagem.copy()
    cv2.fillPoly(camada, [pontos], cor)
    cv2.addWeighted(camada, 0.15, imagem, 0.85, 0, imagem)
    cv2.polylines(imagem, [pontos], True, cor, 3)
    x, y = pontos[0]
    cv2.putText(imagem, rotulo, (int(x) + 6, int(y) - 8), cv2.FONT_HERSHEY_SIMPLEX, 1.0, cor, 2)


def _faixa(imagem: np.ndarray, texto: str, cor: tuple, linha: int) -> None:
    y = 60 + linha * 56
    cv2.rectangle(imagem, (0, y - 44), (imagem.shape[1], y + 10), cor, -1)
    cv2.putText(imagem, texto, (20, y), cv2.FONT_HERSHEY_SIMPLEX, 1.4, BRANCO, 3)


def anotar(bgr: np.ndarray, quadro: Quadro, camera: Camera, indice: int) -> np.ndarray:
    imagem = bgr.copy()
    altura, largura = imagem.shape[:2]
    no_lugar = quadro.ancora is None or quadro.ancora["estado"]
    if camera.zona and no_lugar:
        _poligono(imagem, camera.zona, AMBAR, "porta")
    if camera.invasao and no_lugar:
        _poligono(imagem, camera.invasao, VERMELHO, "invasao")
    if camera.ignorar and no_lugar:
        _poligono(imagem, camera.ignorar, CINZA, "ignorar")
    for pessoa in quadro.pessoas:
        x1, y1 = int(pessoa["x"] * largura), int(pessoa["y"] * altura)
        x2 = int((pessoa["x"] + pessoa["w"]) * largura)
        y2 = int((pessoa["y"] + pessoa["h"]) * altura)
        cor = CINZA if pessoa.get("ignorada") else AZUL
        cv2.rectangle(imagem, (x1, y1), (x2, y2), cor, 3)
        cv2.putText(
            imagem,
            f"#{pessoa['id']} {pessoa['c']:.0%}" + (" ignorada" if pessoa.get("ignorada") else ""),
            (x1 + 4, y1 + 34),
            cv2.FONT_HERSHEY_SIMPLEX,
            1.1,
            cor,
            3,
        )
        # Os pontos do corpo que a campainha testa: verde = dentro de alguma zona.
        for fx, fy in PONTOS_DO_CORPO:
            px = pessoa["x"] + pessoa["w"] * fx
            py = pessoa["y"] + pessoa["h"] * fy
            tocando = any(z and dentro((px, py), z) for z in (camera.zona, camera.invasao))
            cv2.circle(
                imagem,
                (int(px * largura), int(py * altura)),
                7 if tocando else 4,
                VERDE if tocando else (200, 200, 200),
                -1,
            )
    linha = 0
    for evento in quadro.eventos:
        _faixa(imagem, evento.upper(), VERMELHO if "invas" in evento else AMBAR, linha)
        linha += 1
    rodape = f"t={quadro.t:7.2f}s  quadro {indice}"
    if quadro.ancora is not None:
        a = quadro.ancora
        rodape += (
            f"  ancora: {'NO LUGAR' if a['estado'] else 'FORA'}"
            f" (corr {a['correlacao']:.2f}, medida {'ok' if a['medida'] else 'fora'})"
        )
    cv2.rectangle(imagem, (0, altura - 50), (largura, altura), (0, 0, 0), -1)
    cv2.putText(imagem, rodape, (16, altura - 16), cv2.FONT_HERSHEY_SIMPLEX, 1.0, BRANCO, 2)
    return imagem


def depurar(
    video: Path,
    camera: Camera,
    saida: Path,
    recorte: tuple[int, int, int, int] | None,
    fps: float,
) -> list[Quadro]:
    from ultralytics import YOLO  # importa torch: segundos

    from . import transmissao as T

    class _SoMedida:  # o `_inferir` da ponte só lê os alvos e escreve o tempo
        _inferencia_ms = 0.0
        _vigiar_pessoas = True
        _vigiar_veiculos = False

    modelo = YOLO(T.MODELO)
    porta = VigiaDaPorta(camera.zona) if camera.zona else None
    invasao = (
        VigiaDaPorta(camera.invasao, intervalo_s=T.INTERVALO_DA_INVASAO_S)
        if camera.invasao
        else None
    )
    ancora = AncoraDaZona(None)
    if camera.referencia is not None:
        lida = cv2.imdecode(np.fromfile(camera.referencia, np.uint8), cv2.IMREAD_GRAYSCALE)
        ancora.referencia = lida

    entrada = av.open(str(video))
    fluxo = entrada.streams.video[0]
    x0, y0, w, h = recorte or achar_recorte(video)
    saida.mkdir(parents=True, exist_ok=True)
    arquivo = av.open(str(saida / "anotado.mp4"), "w")
    try:
        codificador = arquivo.add_stream("h264_nvenc", rate=int(fps))
    except Exception:  # noqa: BLE001 — sem NVENC, o x264 serve
        codificador = arquivo.add_stream("libx264", rate=int(fps))
    codificador.width, codificador.height, codificador.pix_fmt = 1280, 720, "yuv420p"
    # ~2,5 Mb/s: nítido o bastante para ler a caixa e o rótulo, pequeno o
    # bastante para guardar alguns vídeos de erro em `dados/depuracao`.
    codificador.bit_rate = 2_500_000

    quadros: list[Quadro] = []
    proximo = 0.0
    ultima_ancora = -1.0
    estado_da_ancora: dict | None = None
    for decodificado in entrada.decode(fluxo):
        t = float(decodificado.time or 0.0)
        if t + 1e-6 < proximo:
            continue
        proximo += 1.0 / fps
        bgr = decodificado.to_ndarray(format="bgr24")[y0 : y0 + h, x0 : x0 + w]
        bgr = cv2.resize(bgr, (1920, 1080))
        # Pessoas e veículos desde 2026-10-02; aqui, só as pessoas.
        pessoas, _ = T.Transmissao._inferir(_SoMedida(), modelo, bgr)  # noqa: SLF001
        # A zona de ignorar, como na ponte: some antes de qualquer vigia. Aqui
        # ela fica no quadro, marcada, para ver o que a ponte jogou fora.
        ignoradas = {
            id(p) for p in pessoas if camera.ignorar and coberta(p, camera.ignorar)
        }
        quadro = Quadro(
            t=round(t, 3),
            pessoas=[
                {
                    "x": p.x,
                    "y": p.y,
                    "w": p.w,
                    "h": p.h,
                    "c": round(p.confianca, 3),
                    "id": p.id,
                    "na_porta": bool(camera.zona and encosta(p, camera.zona)),
                    "na_invasao": bool(camera.invasao and encosta(p, camera.invasao)),
                    "ignorada": id(p) in ignoradas,
                }
                for p in pessoas
            ],
        )
        pessoas = [p for p in pessoas if id(p) not in ignoradas]
        if ancora.referencia is not None and t - ultima_ancora >= 0.5:
            ultima_ancora = t
            medida = comparar(ancora.referencia, miniatura(bgr))
            # Num vídeo gravado não há PTZ: como na ponte, só gente na frente.
            ancora.observar(bgr, pode_desalinhar=False)
            estado_da_ancora = {
                "medida": bool(medida.alinhada),
                "correlacao": round(float(medida.correlacao), 3),
                "estado": bool(ancora.alinhada),
            }
        # A âncora mede a cada 0,5 s, como na ponte; entre uma e outra, vale a última.
        quadro.ancora = estado_da_ancora
        no_lugar = ancora.referencia is None or ancora.alinhada
        if porta and no_lugar and (toque := porta.observar(pessoas, t)):
            quadro.eventos.append(f"campainha: trilha {toque.trilha} ({toque.motivo})")
        if invasao and no_lugar and (toque := invasao.observar(pessoas, t)):
            quadro.eventos.append(f"invasao: trilha {toque.trilha} ({toque.motivo})")
        quadros.append(quadro)

        anotado = cv2.resize(anotar(bgr, quadro, camera, len(quadros) - 1), (1280, 720))
        imagem = av.VideoFrame.from_ndarray(anotado, format="bgr24")
        for pacote in codificador.encode(imagem):
            arquivo.mux(pacote)
        if len(quadros) % 150 == 0:
            print(f"  {t:6.1f}s · {len(quadros)} quadros", flush=True)
    for pacote in codificador.encode():
        arquivo.mux(pacote)
    arquivo.close()
    entrada.close()
    return quadros


def escrever_pagina(saida: Path, video: Path, camera: Camera, quadros: list[Quadro], fps: float) -> None:
    dados = [
        {"t": q.t, "p": q.pessoas, "a": q.ancora, "e": q.eventos} for q in quadros
    ]
    (saida / "linha_do_tempo.json").write_text(json.dumps(dados), encoding="utf-8")
    modelo = (Path(__file__).with_name("depurar_video.html")).read_text(encoding="utf-8")
    pagina = (
        modelo.replace("__TITULO__", f"{video.name} · {camera.nome}")
        .replace("__FPS__", str(fps))
        .replace("__DADOS__", json.dumps(dados))
    )
    (saida / "index.html").write_text(pagina, encoding="utf-8")


def main() -> None:
    for fluxo in (sys.stdout, sys.stderr):
        if hasattr(fluxo, "reconfigure"):
            fluxo.reconfigure(encoding="utf-8", errors="replace")
    argumentos = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    argumentos.add_argument("video", type=Path)
    argumentos.add_argument("--camera", help="nome da câmera salva (zona e âncora)")
    argumentos.add_argument("--zona", default="", help='"x,y;x,y;…" da campainha')
    argumentos.add_argument("--invasao", default="", help='"x,y;x,y;…" da invasão')
    argumentos.add_argument("--ignorar", default="", help='"x,y;x,y;…" da zona de ignorar')
    argumentos.add_argument("--recorte", help="x,y,largura,altura do vídeo na gravação")
    argumentos.add_argument("--fps", type=float, default=15.0, help="a taxa da ponte")
    argumentos.add_argument("--saida", type=Path, help="pasta de saída")
    argumentos.add_argument(
        "--rastreador",
        help="botsort.yaml (o da ponte) ou bytetrack.yaml — para comparar",
    )
    args = argumentos.parse_args()
    if args.rastreador:
        # Antes do `import transmissao`, que lê a variável ao carregar.
        os.environ["CAMERA_RASTREADOR"] = args.rastreador

    camera = camera_salva(args.camera) if args.camera else Camera(nome="vídeo")
    if args.zona:
        camera.zona = ler_zona(args.zona)
    if args.invasao:
        camera.invasao = ler_zona(args.invasao)
    if args.ignorar:
        camera.ignorar = ler_zona(args.ignorar)
    recorte = tuple(int(v) for v in args.recorte.split(",")) if args.recorte else None
    saida = args.saida or SAIDA_PADRAO / args.video.stem
    print(f"[depurar] {args.video.name} → {saida}")
    quadros = depurar(args.video, camera, saida, recorte, args.fps)
    escrever_pagina(saida, args.video, camera, quadros, args.fps)
    eventos = [(q.t, e) for q in quadros for e in q.eventos]
    for t, evento in eventos:
        print(f"  {t:7.2f}s  {evento}")
    print(f"[depurar] {len(quadros)} quadros, {len(eventos)} eventos. Abra {saida / 'index.html'}")


if __name__ == "__main__":
    main()
