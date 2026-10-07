"""YOLO26s × YOLO26n nos mesmos quadros desta loja — velocidade e o que cada um vê.

Pedido de 2026-10-07 (auditoria do notebook i5/Iris,
`docs/performance/auditoria-notebook.md` §Modelo): trocar `s` por `n` só se o
ganho for real **e** o `n` não perder nem inventar gente e veículo. Os clipes
da `bancada_cameras` são da casa (SAFE_HOUSE); a decisão tem de ser tomada com
as câmeras daqui — o expositor do Canal 3 já engana o `s`.

Dois passos:

    # 1. Grava 2 min de cada canal do DVR (cópia do HEVC, sem recodificar).
    py -V:3.12 -m integrations.camera.comparar_modelos gravar --segundos 120

    # 2. Roda os dois modelos em cada clipe, na Iris, e compara.
    py -V:3.12 -m integrations.camera.comparar_modelos comparar

Sem verdade anotada à mão, o juiz é você: cada quadro em que os dois discordam
(um vê pessoa ou veículo e o outro não) vira uma imagem lado a lado em
`divergencias/` — `s` à esquerda, `n` à direita. Olhando, dá para dizer quem
**perdeu** e quem **inventou**. O resumo sai em `resumo.md`.

Os clipes ficam em `apps/api/dados/bancada/loja/` (fora do Git: é imagem da
loja). A senha da câmera sai do banco local e nunca é escrita na tela.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import statistics
import subprocess
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

import numpy as np

from .aceleracao import forma_de_entrada, ligar_cache_do_openvino, modelo_openvino

RAIZ = Path(__file__).resolve().parents[2]
BANCO = RAIZ / "apps" / "api" / "dados" / "iron.db"
CLIPES = RAIZ / "apps" / "api" / "dados" / "bancada" / "loja"
MODELOS = Path(__file__).resolve().parent / "modelos"
RESULTADOS = RAIZ / "docs" / "performance" / "medicoes"

# As classes e os pisos da ponte (`transmissao.py`): pessoa 0,45; veículos
# (carro, moto, ônibus, caminhão) 0,45.
PESSOA = 0
VEICULOS = (2, 3, 5, 7)
PISO = 0.45
NOMES = {0: "pessoa", 2: "carro", 3: "moto", 5: "onibus", 7: "caminhao"}


# --- gravar -------------------------------------------------------------------


def _cameras_rtsp() -> list[dict]:
    """As câmeras RTSP do "Config. Câmera", lidas do banco (só leitura)."""
    conexao = sqlite3.connect(f"file:{BANCO}?mode=ro", uri=True)
    try:
        linha = conexao.execute(
            "SELECT valor FROM preferencia WHERE chave = 'camera.lista'"
        ).fetchone()
    finally:
        conexao.close()
    lista = json.loads(linha[0]) if linha else []
    return [c for c in lista if c.get("tipo") == "rtsp" and c.get("ip")]


def _url(camera: dict) -> str:
    """A mesma conta de `urlRtsp` (`apps/api/.../reconhecer-camera.ts`)."""
    usuario = camera.get("usuario") or ""
    credencial = (
        f"{quote(usuario, safe='')}:{quote(camera.get('senha') or '', safe='')}@"
        if usuario
        else ""
    )
    caminho = camera.get("caminho") or "/onvif1"
    if not caminho.startswith("/"):
        caminho = "/" + caminho
    return f"rtsp://{credencial}{camera['ip']}:{camera.get('porta') or 554}{caminho}"


def gravar(segundos: int, so: list[str] | None) -> None:
    CLIPES.mkdir(parents=True, exist_ok=True)
    cameras = _cameras_rtsp()
    if so:
        cameras = [c for c in cameras if c.get("nome") in so]
    if not cameras:
        print("Nenhuma câmera RTSP salva (ou nenhuma com esse nome).")
        return
    hora = datetime.now().strftime("%Y%m%d-%H%M")
    # Todas ao mesmo tempo: é cópia do HEVC, sem recodificar — e os clipes
    # cobrem o mesmo minuto em todas as câmeras.
    gravando: list[tuple[dict, subprocess.Popen[str]]] = []
    for camera in cameras:
        nome = str(camera.get("nome", camera["ip"])).replace(" ", "_")
        destino = CLIPES / f"{nome}-{hora}.mkv"
        transporte = camera.get("transporte") or "tcp"
        print(f"gravando {camera.get('nome')} ({camera['ip']}) por {segundos}s → {destino.name}")
        processo = subprocess.Popen(
            [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-rtsp_transport", transporte,
                "-i", _url(camera),
                "-map", "0:v:0", "-c", "copy", "-t", str(segundos),
                str(destino),
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
        )
        gravando.append((camera, processo))
    for camera, processo in gravando:
        _, saida_de_erro = processo.communicate()
        if processo.returncode != 0:
            # O erro do ffmpeg traz a URL: só a primeira linha, sem a senha.
            erro = (saida_de_erro or "").splitlines()[:1]
            senha = camera.get("senha") or ""
            texto = erro[0].replace(senha, "***") if erro and senha else (erro[0] if erro else "")
            print(f"  {camera.get('nome')} falhou: {texto}")


# --- comparar -----------------------------------------------------------------


def _quadros(clipe: Path, a_cada: int):
    import av

    with av.open(str(clipe)) as recipiente:
        for indice, quadro in enumerate(recipiente.decode(video=0)):
            if indice % a_cada == 0:
                yield indice, quadro.to_ndarray(format="bgr24")


def _carregar(pesos: Path, forma: tuple[int, int], aparelho: str):
    from ultralytics import YOLO

    pasta = modelo_openvino(pesos, forma)
    modelo = YOLO(str(pasta), task="detect")
    argumentos = {"imgsz": list(forma), "device": f"intel:{aparelho.lower()}"}
    modelo.predict(np.zeros((*forma, 3), dtype=np.uint8), verbose=False, **argumentos)
    return modelo, argumentos


def _caixas(resultado) -> list[tuple[int, float, tuple[int, int, int, int]]]:
    caixas = resultado.boxes
    if caixas is None:
        return []
    return [
        (int(c), float(p), tuple(int(v) for v in xyxy))
        for xyxy, p, c in zip(caixas.xyxy.tolist(), caixas.conf.tolist(), caixas.cls.tolist(), strict=False)
        if p >= PISO
    ]


def _desenhar(bgr: np.ndarray, caixas, titulo: str) -> np.ndarray:
    import cv2

    imagem = bgr.copy()
    for classe, confianca, (x1, y1, x2, y2) in caixas:
        cor = (235, 99, 37) if classe == PESSOA else (0, 195, 255)
        cv2.rectangle(imagem, (x1, y1), (x2, y2), cor, 2)
        cv2.putText(imagem, f"{NOMES.get(classe, classe)} {confianca:.0%}", (x1, max(14, y1 - 4)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, cor, 1, cv2.LINE_AA)
    cv2.putText(imagem, titulo, (10, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2, cv2.LINE_AA)
    return imagem


def _contar(caixas) -> tuple[int, int]:
    pessoas = sum(1 for c, _, _ in caixas if c == PESSOA)
    veiculos = sum(1 for c, _, _ in caixas if c in VEICULOS)
    return pessoas, veiculos


def comparar(tamanho: int, aparelho: str, a_cada: int, maximo_de_imagens: int) -> None:
    clipes = sorted(CLIPES.glob("*.mkv")) + sorted(CLIPES.glob("*.mp4"))
    if not clipes:
        print(f"Sem clipes em {CLIPES}. Rode antes: comparar_modelos gravar")
        return
    pesos = {"s": MODELOS / "yolo26s.pt", "n": MODELOS / "yolo26n.pt"}
    faltando = [p.name for p in pesos.values() if not p.is_file()]
    if faltando:
        print(f"Faltam os pesos: {', '.join(faltando)} em {MODELOS}")
        return

    saida = RESULTADOS / f"{datetime.now():%Y%m%d-%H%M}-modelos"
    (saida / "divergencias").mkdir(parents=True, exist_ok=True)
    ligar_cache_do_openvino(MODELOS / "cache_openvino")
    classes = [PESSOA, *VEICULOS]

    # Quadro a quadro, os dois modelos no mesmo quadro: guardar os quadros de
    # 12 clipes passaria de 8 GB — a RAM inteira deste notebook. Um par de
    # modelos por forma de imagem (a XM de duas lentes não é 16:9).
    carregados: dict[tuple[int, int], dict] = {}
    tempos: dict[str, list[float]] = {"s": [], "n": []}
    contagens: dict[str, list[tuple[int, int]]] = {"s": [], "n": []}
    divergencias = {"s_viu_pessoa_n_nao": 0, "n_viu_pessoa_s_nao": 0, "s_viu_veiculo_n_nao": 0, "n_viu_veiculo_s_nao": 0}
    gravadas = 0
    # As imagens divididas entre os clipes: sem isso, o primeiro clipe enchia
    # a cota e as outras câmeras não apareciam (1ª rodada, 2026-10-07).
    por_clipe = max(3, maximo_de_imagens // len(clipes))
    divergencias_por_clipe: dict[str, dict[str, int]] = {}
    formas: set[str] = set()
    for clipe_arquivo in clipes:
        clipe = clipe_arquivo.stem
        quadros_do_clipe = 0
        gravadas_do_clipe = 0
        antes = dict(divergencias)
        for indice, bgr in _quadros(clipe_arquivo, a_cada):
            forma = forma_de_entrada(bgr.shape[0], bgr.shape[1], tamanho)
            if forma not in carregados:
                carregados[forma] = {r: _carregar(p, forma, aparelho) for r, p in pesos.items()}
                for modelo, argumentos in carregados[forma].values():
                    for _ in range(3):  # aquecimento fora da conta
                        modelo.predict(bgr, classes=classes, verbose=False, **argumentos)
            formas.add(f"{forma[0]}x{forma[1]}")
            vistos: dict[str, list] = {}
            for rotulo, (modelo, argumentos) in carregados[forma].items():
                inicio = time.perf_counter()
                resultado = modelo.predict(bgr, classes=classes, conf=0.25, verbose=False, **argumentos)[0]
                tempos[rotulo].append((time.perf_counter() - inicio) * 1000)
                vistos[rotulo] = _caixas(resultado)
                contagens[rotulo].append(_contar(vistos[rotulo]))
            quadros_do_clipe += 1
            # Espaçadas: uma a cada 10 divergências, para cobrir o clipe inteiro.
            vez = sum(divergencias.values()) - sum(antes.values())
            gravadas_do_clipe += _divergencia(
                saida, clipe, indice, bgr, vistos["s"], vistos["n"], divergencias,
                gravadas_do_clipe < por_clipe and vez % 10 == 0,
            )
        gravadas += gravadas_do_clipe
        divergencias_por_clipe[clipe] = {
            chave: divergencias[chave] - antes[chave] for chave in divergencias
        }
        print(f"{clipe}: {quadros_do_clipe} quadros · {divergencias_por_clipe[clipe]}")

    total = len(contagens["s"])
    resumo: dict[str, object] = {
        "formas": sorted(formas),
        "aparelho": aparelho,
        "quadros": total,
        "modelos": {},
        "divergenciasPorClipe": divergencias_por_clipe,
    }
    for rotulo in pesos:
        valores = contagens[rotulo]
        resumo["modelos"][rotulo] = {
            "ms_p50": round(statistics.median(tempos[rotulo]), 1),
            "ms_p90": round(sorted(tempos[rotulo])[int(0.9 * (len(tempos[rotulo]) - 1))], 1),
            "quadros_com_pessoa": sum(1 for p, _ in valores if p),
            "quadros_com_veiculo": sum(1 for _, v in valores if v),
            "pessoas_somadas": sum(p for p, _ in valores),
            "veiculos_somados": sum(v for _, v in valores),
        }
    _escrever_resumo(saida, resumo, divergencias, gravadas)


def _divergencia(saida: Path, clipe: str, indice: int, bgr, caixas_s, caixas_n,  # noqa: ANN001, PLR0913
                 divergencias: dict[str, int], gravar_imagem: bool) -> int:
    """Conta onde os dois discordam; devolve 1 se gravou a imagem lado a lado."""
    import cv2

    ps, vs = _contar(caixas_s)
    pn, vn = _contar(caixas_n)
    tipos = []
    if ps > pn:
        divergencias["s_viu_pessoa_n_nao"] += 1
        tipos.append("pessoa-so-s")
    if pn > ps:
        divergencias["n_viu_pessoa_s_nao"] += 1
        tipos.append("pessoa-so-n")
    if vs > vn:
        divergencias["s_viu_veiculo_n_nao"] += 1
        tipos.append("veiculo-so-s")
    if vn > vs:
        divergencias["n_viu_veiculo_s_nao"] += 1
        tipos.append("veiculo-so-n")
    if not tipos or not gravar_imagem:
        return 0
    lado_a_lado = np.hstack([_desenhar(bgr, caixas_s, "YOLO26s"), _desenhar(bgr, caixas_n, "YOLO26n")])
    arquivo = saida / "divergencias" / f"{clipe}-q{indice:05d}-{'+'.join(tipos)}.jpg"
    cv2.imwrite(str(arquivo), lado_a_lado, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return 1


def _escrever_resumo(saida: Path, resumo: dict, divergencias: dict[str, int], gravadas: int) -> None:
    resumo["divergencias"] = divergencias
    (saida / "resumo.json").write_text(json.dumps(resumo, ensure_ascii=False, indent=2), encoding="utf-8")
    s, n = resumo["modelos"]["s"], resumo["modelos"]["n"]
    linhas = [
        f"# YOLO26s × YOLO26n — {resumo['quadros']} quadros, formas {', '.join(resumo['formas'])},"
        f" {resumo['aparelho']}",
        "",
        "| | 26s | 26n |",
        "| --- | ---: | ---: |",
        f"| predict p50 / p90 (ms) | {s['ms_p50']} / {s['ms_p90']} | {n['ms_p50']} / {n['ms_p90']} |",
        f"| quadros com pessoa | {s['quadros_com_pessoa']} | {n['quadros_com_pessoa']} |",
        f"| quadros com veículo | {s['quadros_com_veiculo']} | {n['quadros_com_veiculo']} |",
        f"| pessoas somadas | {s['pessoas_somadas']} | {n['pessoas_somadas']} |",
        f"| veículos somados | {s['veiculos_somados']} | {n['veiculos_somados']} |",
        "",
        f"Divergências: {json.dumps(divergencias, ensure_ascii=False)}. "
        f"{gravadas} imagens em `divergencias/` (s à esquerda, n à direita).",
    ]
    (saida / "resumo.md").write_text("\n".join(linhas) + "\n", encoding="utf-8")
    print("\n".join(linhas))
    print(f"\nPronto: {saida}")


def main() -> None:
    analisador = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = analisador.add_subparsers(dest="comando", required=True)
    um = sub.add_parser("gravar")
    um.add_argument("--segundos", type=int, default=120)
    um.add_argument("--so", nargs="+", help="só estas câmeras, pelo nome (ex.: 'Canal 1')")
    dois = sub.add_parser("comparar")
    dois.add_argument("--tamanho", type=int, default=640)
    dois.add_argument("--aparelho", default="GPU")
    dois.add_argument("--a-cada", type=int, default=4, help="um quadro a cada N (20 fps → 5 por segundo)")
    dois.add_argument("--imagens", type=int, default=60)
    argumentos = analisador.parse_args()
    if argumentos.comando == "gravar":
        gravar(argumentos.segundos, argumentos.so)
    else:
        comparar(argumentos.tamanho, argumentos.aparelho, argumentos.a_cada, argumentos.imagens)


if __name__ == "__main__":
    main()
