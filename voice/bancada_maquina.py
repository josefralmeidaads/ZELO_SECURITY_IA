"""Bancada: o ouvido (Whisper) e o cérebro (Ollama) num cliente de i3 ou i5.

Par de `integrations/camera/bancada_cameras.py`, no mesmo pedido do Jose
(2026-10-03, branch `teste-performance`). Mede o que a câmera não mede:

- **Whisper**: tempo de transcrever uma frase de ~4 s, com os mesmos
  parâmetros do `Transcritor` (beam 1, sem VAD, pt), na GPU (float16) e na CPU
  (int8) com as threads e a afinidade de um i3-10100 ou de um i5-10400;
- **LLM**: o `llama3.1:8b` de hoje contra o `llama3.2:3b` do perfil básico,
  com a persona de verdade (lida de `persona/zelo.ts`) — VRAM, carga a frio,
  primeira palavra e tokens por segundo, na GPU e só na CPU.

O Whisper roda num processo por medição (afinidade e VRAM limpas). O Ollama é
o servidor que já está no ar; ao terminar, o `llama3.1:8b` volta residente
como o agente o deixa (`keep_alive` de 30 min), para a próxima pergunta ao
Zelo não pagar a carga a frio.

    voice\\.venv\\Scripts\\python.exe -m voice.bancada_maquina tudo
"""

from __future__ import annotations

import argparse
import json
import re
import statistics
import subprocess
import sys
import time
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
RESULTADOS = RAIZ / "docs" / "teste-performance" / "resultados"
PERSONA = RAIZ / "apps" / "api" / "src" / "infrastructure" / "llm" / "persona" / "zelo.ts"
OLLAMA = "http://127.0.0.1:11434"

# Logicos e físicos, como na bancada da câmera.
PERFIS = {"maquina": (None, None), "i5": (12, 6), "i3": (8, 4)}

# O que se diz ao agente depois do "hey Jarvis". Falado pela voz do Piper:
# fala limpa e igual a cada rodada. Os trechos do ERROS.mp4 da primeira
# tentativa eram meio silêncio, e Whisper sobre silêncio sai rápido demais.
COMANDOS = (
    "Abre a câmera do quintal.",
    "Zelo, quem passou na entrada hoje de manhã?",
    "Acende a luz da sala e desliga a do quarto.",
    "Que horas são agora?",
    "Mova a câmera para a direita e siga a pessoa.",
    "As câmeras estão com erro, reinicie todas.",
)


def _comandos_falados(np):  # noqa: ANN001, ANN202 — numpy, lista de float32 a 16 kHz
    from .tts import DIRETORIO_DE_VOZES, SintetizadorPiper

    voz = SintetizadorPiper(DIRETORIO_DE_VOZES / "pt_BR-faber-medium.onnx")
    trechos = []
    for frase in COMANDOS:
        audio = voz.sintetizar(frase).astype(np.float32)
        if np.abs(audio).max() > 1.5:  # int16 → [-1, 1]
            audio = audio / 32768.0
        taxa = voz.taxa_de_amostragem
        tempos = np.arange(0, len(audio) / taxa, 1 / 16_000)
        trechos.append(
            np.interp(tempos, np.arange(len(audio)) / taxa, audio).astype(np.float32)
        )
    return trechos

PERGUNTAS = (
    "Zelo, me explique em poucas palavras o que é um eclipse lunar.",
    "Que dica o senhor me daria para dormir melhor hoje?",
    "Qual a diferença entre garoa e chuva?",
)


# --- Whisper ---------------------------------------------------------------


def _vram_do_processo(pid: int) -> float | None:
    comando = (
        f"(Get-Counter '\\GPU Process Memory(pid_{pid}_*)\\Local Usage')"
        ".CounterSamples | Measure-Object CookedValue -Sum | % Sum"
    )
    try:
        saida = subprocess.run(
            ["powershell", "-NoProfile", "-Command", comando],
            capture_output=True,
            text=True,
            timeout=15,
            creationflags=subprocess.CREATE_NO_WINDOW,
        ).stdout.strip()
        return round(float(saida.replace(",", ".")) / 2**20, 1)
    except Exception:  # noqa: BLE001
        return None


def whisper(modelo: str, device: str, perfil: str) -> dict:
    import psutil

    logicos, fisicos = PERFIS[perfil]
    processo = psutil.Process()
    if logicos is not None:
        processo.cpu_affinity(list(range(logicos)))
    if device == "cuda":
        from .cuda import registrar_dlls

        registrar_dlls()

    import numpy as np
    from faster_whisper import WhisperModel

    trechos = _comandos_falados(np)
    # O Piper que gerou o áudio fica no processo: a RAM do Whisper é a diferença.
    ram_antes = processo.memory_info().rss
    inicio = time.perf_counter()
    whisper_ = WhisperModel(
        modelo,
        device=device,
        compute_type="float16" if device == "cuda" else "int8",
        # O padrão do CTranslate2 na CPU são 4 threads em qualquer máquina;
        # aqui, os núcleos físicos da máquina emulada.
        cpu_threads=fisicos or 0,
    )
    carga_ms = (time.perf_counter() - inicio) * 1000

    def transcrever(amostras) -> str:  # noqa: ANN001
        segmentos, _ = whisper_.transcribe(
            amostras, language="pt", beam_size=1, vad_filter=False
        )
        return "".join(s.text for s in segmentos).strip()

    transcrever(np.zeros(16_000, dtype=np.float32))  # o aquecimento do Transcritor
    tempos = []
    textos = []
    for trecho in trechos:
        t0 = time.perf_counter()
        textos.append(transcrever(trecho))
        tempos.append((time.perf_counter() - t0) * 1000)

    return {
        "modelo": modelo,
        "device": device,
        "perfil": perfil,
        "carga_ms": round(carga_ms),
        "comando_ms_mediana": round(statistics.median(tempos)),
        "comando_ms_max": round(max(tempos)),
        "ram_mb": round((processo.memory_info().rss - ram_antes) / 2**20),
        "vram_processo_mb": _vram_do_processo(processo.pid) if device == "cuda" else 0,
        "duracao_media_s": round(statistics.mean(len(t) / 16_000 for t in trechos), 1),
        "transcricoes": textos,
    }


# --- Piper ----------------------------------------------------------------

# Frases do jeito que a API monta os avisos (avisar-passagem-na-camera.ts e
# avisar-veiculo-na-camera.ts): é o que o perfil sem conversa fala.
AVISOS = (
    "Senhor, pessoa identificada na câmera do quintal.",
    "Senhor, Bruno está na porta de entrada da sua casa.",
    "Senhor, pessoa Bruno permaneceu por dois minutos e dez segundos na câmera da entrada.",
    "Senhor, um carro cinza, placa H E O dois C oito quatro, parou na câmera do quintal.",
)


def piper(perfil: str) -> dict:
    import psutil

    logicos, _ = PERFIS[perfil]
    processo = psutil.Process()
    if logicos is not None:
        processo.cpu_affinity(list(range(logicos)))

    from .tts import SintetizadorPiper
    from .tts import DIRETORIO_DE_VOZES

    inicio = time.perf_counter()
    voz = SintetizadorPiper(DIRETORIO_DE_VOZES / "pt_BR-faber-medium.onnx")
    carga_ms = (time.perf_counter() - inicio) * 1000
    voz.sintetizar(AVISOS[0])  # aquecimento

    primeiros, totais, fatores = [], [], []
    for frase in AVISOS * 2:
        t0 = time.perf_counter()
        primeiro = None
        amostras = 0
        for pedaco in voz.sintetizar_em_pedacos(frase):
            if primeiro is None:
                primeiro = time.perf_counter() - t0
            amostras += len(pedaco)
        total = time.perf_counter() - t0
        primeiros.append(primeiro * 1000)
        totais.append(total * 1000)
        fatores.append((amostras / voz.taxa_de_amostragem) / total)

    return {
        "perfil": perfil,
        "carga_ms": round(carga_ms),
        "primeiro_audio_ms_mediana": round(statistics.median(primeiros)),
        "frase_inteira_ms_mediana": round(statistics.median(totais)),
        # Segundos de fala por segundo de CPU: acima de 1 fala mais rápido
        # que o tempo real.
        "vezes_o_tempo_real": round(statistics.median(fatores), 1),
        "ram_mb": round(processo.memory_info().rss / 2**20),
    }


# --- LLM -------------------------------------------------------------------


def _persona() -> str:
    """As linhas da `PERSONA_ZELO`, tiradas do TypeScript — a mesma que a API manda."""
    texto = PERSONA.read_text(encoding="utf-8")
    bloco = texto.split("PERSONA_ZELO = [", 1)[1].split("].join", 1)[0]
    linhas = re.findall(r"^\s*'((?:[^'\\]|\\.)*)',?\s*$", bloco, flags=re.MULTILINE)
    return "\n".join(linha.replace("\\'", "'") for linha in linhas)


def _descarregar(httpx, modelo: str) -> None:  # noqa: ANN001
    httpx.post(f"{OLLAMA}/api/generate", json={"model": modelo, "keep_alive": 0}, timeout=60)
    time.sleep(2)


def _perguntar(httpx, modelo: str, pergunta: str, opcoes: dict) -> dict:  # noqa: ANN001
    corpo = {
        "model": modelo,
        "stream": True,
        "keep_alive": "5m",
        "options": {**opcoes, "num_predict": 120},
        "messages": [
            {"role": "system", "content": _persona()},
            {"role": "user", "content": pergunta},
        ],
    }
    inicio = time.perf_counter()
    primeira = None
    final: dict = {}
    with httpx.stream("POST", f"{OLLAMA}/api/chat", json=corpo, timeout=600) as resposta:
        for linha in resposta.iter_lines():
            if not linha:
                continue
            pedaco = json.loads(linha)
            if primeira is None and pedaco.get("message", {}).get("content"):
                primeira = time.perf_counter() - inicio
            if pedaco.get("done"):
                final = pedaco
    total = time.perf_counter() - inicio
    gerados = final.get("eval_count") or 0
    geracao_s = (final.get("eval_duration") or 0) / 1e9
    prompt_s = (final.get("prompt_eval_duration") or 0) / 1e9
    return {
        "primeira_palavra_s": round(primeira or total, 2),
        "total_s": round(total, 2),
        "carga_s": round((final.get("load_duration") or 0) / 1e9, 2),
        "tokens_gerados": gerados,
        "tokens_por_s": round(gerados / geracao_s, 1) if geracao_s else None,
        "prompt_tokens": final.get("prompt_eval_count"),
        "prompt_tokens_por_s": (
            round((final.get("prompt_eval_count") or 0) / prompt_s, 1) if prompt_s else None
        ),
    }


def llm(modelo: str, modo: str) -> dict:
    import httpx

    opcoes: dict = {}
    if modo != "gpu":
        _, fisicos = PERFIS[modo.removeprefix("cpu_")]
        opcoes = {"num_gpu": 0, "num_thread": fisicos}

    _descarregar(httpx, modelo)
    fria = _perguntar(httpx, modelo, PERGUNTAS[0], opcoes)
    carregado = httpx.get(f"{OLLAMA}/api/ps", timeout=10).json().get("models", [])
    vram = next((m.get("size_vram") for m in carregado if m.get("name") == modelo), None)
    tamanho = next((m.get("size") for m in carregado if m.get("name") == modelo), None)
    quentes = [_perguntar(httpx, modelo, p, opcoes) for p in PERGUNTAS]

    def mediana(chave: str) -> float | None:
        valores = [q[chave] for q in quentes if q[chave] is not None]
        return round(statistics.median(valores), 2) if valores else None

    return {
        "modelo": modelo,
        "modo": modo,
        "num_thread": opcoes.get("num_thread"),
        "vram_mb": round(vram / 2**20) if vram else 0,
        "tamanho_mb": round(tamanho / 2**20) if tamanho else None,
        "fria_carga_s": fria["carga_s"],
        "fria_primeira_palavra_s": fria["primeira_palavra_s"],
        "primeira_palavra_s": mediana("primeira_palavra_s"),
        "tokens_por_s": mediana("tokens_por_s"),
        "prompt_tokens_por_s": mediana("prompt_tokens_por_s"),
        "resposta_de_120_tokens_s": mediana("total_s"),
        "perguntas": quentes,
    }


# --- tudo ------------------------------------------------------------------


WHISPERS = (
    ("small", "cuda", "maquina"),
    ("small", "cpu", "i5"),
    ("small", "cpu", "i3"),
    ("base", "cpu", "i5"),
    ("base", "cpu", "i3"),
)

LLMS = (
    ("llama3.2:3b", "gpu"),
    ("llama3.2:3b", "cpu_i5"),
    ("llama3.2:3b", "cpu_i3"),
    ("llama3.1:8b", "gpu"),
    ("llama3.1:8b", "cpu_i5"),
    ("llama3.1:8b", "cpu_i3"),
)


def tudo() -> None:
    import httpx

    RESULTADOS.mkdir(parents=True, exist_ok=True)
    for perfil in ("i5", "i3"):
        print(f"== piper {perfil}", flush=True)
        subprocess.run(
            [
                sys.executable,
                "-m",
                "voice.bancada_maquina",
                "piper",
                perfil,
                "--saida",
                str(RESULTADOS / f"piper-{perfil}.json"),
            ],
            cwd=RAIZ,
            check=False,
        )
    for modelo, device, perfil in WHISPERS:
        destino = RESULTADOS / f"whisper-{modelo}-{device}-{perfil}.json"
        print(f"== whisper {modelo} {device} {perfil}", flush=True)
        subprocess.run(
            [
                sys.executable,
                "-m",
                "voice.bancada_maquina",
                "whisper",
                modelo,
                device,
                perfil,
                "--saida",
                str(destino),
            ],
            cwd=RAIZ,
            check=False,
        )

    try:
        for modelo, modo in LLMS:
            print(f"== llm {modelo} {modo}", flush=True)
            resultado = llm(modelo, modo)
            destino = RESULTADOS / f"llm-{modelo.replace(':', '-')}-{modo}.json"
            destino.write_text(json.dumps(resultado, ensure_ascii=False, indent=2), "utf-8")
            print(json.dumps({k: v for k, v in resultado.items() if k != "perguntas"}))
            _descarregar(httpx, modelo)
    finally:
        # O agente no ar usa o 8B residente: devolvê-lo como estava.
        httpx.post(
            f"{OLLAMA}/api/chat",
            json={"model": "llama3.1:8b", "messages": [], "keep_alive": "30m"},
            timeout=300,
        )


def main() -> None:
    analisador = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = analisador.add_subparsers(dest="acao", required=True)
    um = sub.add_parser("whisper")
    um.add_argument("modelo")
    um.add_argument("device", choices=("cuda", "cpu"))
    um.add_argument("perfil", choices=PERFIS)
    um.add_argument("--saida", type=Path)
    voz = sub.add_parser("piper")
    voz.add_argument("perfil", choices=PERFIS)
    voz.add_argument("--saida", type=Path)
    sub.add_parser("tudo")
    argumentos = analisador.parse_args()

    if argumentos.acao in ("whisper", "piper"):
        resultado = (
            whisper(argumentos.modelo, argumentos.device, argumentos.perfil)
            if argumentos.acao == "whisper"
            else piper(argumentos.perfil)
        )
        texto = json.dumps(resultado, ensure_ascii=False, indent=2)
        print(texto)
        if argumentos.saida:
            argumentos.saida.write_text(texto, encoding="utf-8")
    else:
        tudo()


if __name__ == "__main__":
    main()
