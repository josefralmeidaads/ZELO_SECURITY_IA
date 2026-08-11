r"""Bancada do gate de D6 — XTTS-v2 cabe no caminho crítico desta máquina?

`docs/decisoes.md` D6 exige este número **antes** de a fase 8 escrever uma
linha de adapter: se a primeira amostra não sair em menos de 300ms, a voz
privada fica fora do caminho crítico.

O que se mede é o tempo até a **primeira amostra**, não o tempo total — o
agente começa a falar assim que o primeiro pedaço chega. Por isso tudo aqui
usa `inference_stream`, e por isso os latentes do locutor são calculados uma
vez só: num adapter real eles ficam em cache.

Roda no venv separado (`voice/requirements-xtts.txt`), não no principal:

    $env:COQUI_TOS_AGREED='1'
    .\voice\.venv-xtts\Scripts\python.exe voice\bancada_xtts.py --referencia ref.wav
    .\voice\.venv-xtts\Scripts\python.exe voice\bancada_xtts.py --referencia ref.wav --varredura
    .\voice\.venv-xtts\Scripts\python.exe voice\bancada_xtts.py --referencia ref.wav --amostras .

A referência é qualquer WAV com fala limpa; para medir latência a qualidade do
timbre é irrelevante — serve até uma saída do Piper.
"""

from __future__ import annotations

import argparse
import statistics
import sys
import time
import wave
from pathlib import Path

MODELO = 'tts_models/multilingual/multi-dataset/xtts_v2'
TAXA = 24000
ALVO_MS = 300

FRASES = [
    'Sim, senhor.',
    'A luz da sala está acesa.',
    'São quinze e quarenta e dois.',
    'Já desliguei a lâmpada do quarto, senhor. Mais alguma coisa?',
    'O modelo local respondeu em cento e setenta e sete milissegundos, '
    'o que está bem dentro do orçamento que definimos para a conversa.',
]

FRASE_AMOSTRA = (
    'Boa noite, senhor. A lâmpada da sala está apagada e a casa em ordem. '
    'Se precisar de alguma coisa, é só chamar.'
)


def _corrigir_leitura_de_audio() -> None:
    """Lê o WAV de referência com soundfile em vez de torchaudio.

    Do torch 2.9 em diante o `torchaudio.load` delega para o torchcodec, que
    só carrega FFmpeg 4 a 7. Esta máquina tem a 8, e o carregamento morre com
    `libtorchcodec_core*.dll não encontrada`. A referência é um WAV, formato
    que o soundfile lê sem FFmpeg nenhum.

    Só troca a leitura do áudio-fonte. Não encosta na inferência.
    """
    import torch
    from TTS.tts.models import xtts as modulo_xtts

    def carregar(caminho, taxa_alvo):
        import soundfile as sf
        import torchaudio

        dados, taxa = sf.read(str(caminho), dtype='float32', always_2d=True)
        audio = torch.from_numpy(dados.T)
        if audio.size(0) != 1:
            audio = audio.mean(dim=0, keepdim=True)
        if taxa != taxa_alvo:
            audio = torchaudio.functional.resample(audio, taxa, taxa_alvo)
        return audio.clip_(-1, 1)

    modulo_xtts.load_audio = carregar


def _carregar(referencia: Path):
    import torch
    from TTS.tts.configs.xtts_config import XttsConfig
    from TTS.tts.models.xtts import Xtts
    from TTS.utils.manage import ModelManager

    print(f'torch {torch.__version__} | cuda: {torch.cuda.is_available()}')
    if not torch.cuda.is_available():
        raise SystemExit('sem CUDA — a medição não vale para o gate')
    print(
        f'gpu: {torch.cuda.get_device_name(0)} | '
        f'capability {torch.cuda.get_device_capability(0)}'
    )

    _corrigir_leitura_de_audio()
    caminho, _, _ = ModelManager().download_model(MODELO)

    t0 = time.perf_counter()
    config = XttsConfig()
    config.load_json(str(Path(caminho) / 'config.json'))
    modelo = Xtts.init_from_config(config)
    modelo.load_checkpoint(config, checkpoint_dir=str(caminho), eval=True)
    modelo.cuda()
    print(f'carga do modelo (frio): {(time.perf_counter() - t0) * 1000:.0f}ms')

    t0 = time.perf_counter()
    latentes, embedding = modelo.get_conditioning_latents(
        audio_path=[str(referencia)]
    )
    print(
        f'latentes do locutor: {(time.perf_counter() - t0) * 1000:.0f}ms '
        '(cacheável, fora do caminho crítico)'
    )
    print(f'vram após carga: {torch.cuda.memory_allocated() / 1e9:.2f} GB')

    for pedaco in modelo.inference_stream('Aquecimento.', 'pt', latentes, embedding):
        del pedaco
        break
    torch.cuda.synchronize()

    return modelo, latentes, embedding


def _medir(modelo, latentes, embedding, frase, tamanho, repeticoes, idioma):
    """Devolve (primeiras amostras em ms, rtfs) para uma frase."""
    import torch

    primeiras: list[float] = []
    rtfs: list[float] = []
    for _ in range(repeticoes):
        torch.cuda.synchronize()
        t0 = time.perf_counter()
        primeira: float | None = None
        amostras = 0
        for pedaco in modelo.inference_stream(
            frase, idioma, latentes, embedding, stream_chunk_size=tamanho
        ):
            if primeira is None:
                torch.cuda.synchronize()
                primeira = (time.perf_counter() - t0) * 1000
            amostras += int(pedaco.shape[-1])
        torch.cuda.synchronize()
        total = (time.perf_counter() - t0) * 1000
        primeiras.append(primeira if primeira is not None else float('nan'))
        rtfs.append(amostras / TAXA * 1000 / total)
    return primeiras, rtfs


def gate(modelo, latentes, embedding, args) -> int:
    print(f'\nstream_chunk_size = {args.chunk}\n')
    print(f'{"frase":<52} {"1ª amostra":>11} {"rtf":>7}')
    print('-' * 74)

    todas: list[float] = []
    for frase in FRASES:
        primeiras, rtfs = _medir(
            modelo, latentes, embedding, frase, args.chunk, args.repeticoes, args.idioma
        )
        todas.extend(primeiras)
        rotulo = frase if len(frase) <= 50 else frase[:47] + '...'
        print(
            f'{rotulo:<52} {statistics.median(primeiras):>9.0f}ms '
            f'{statistics.median(rtfs):>6.2f}x'
        )

    mediana, pior = statistics.median(todas), max(todas)
    print('-' * 74)
    print(f'\n1ª amostra — mediana {mediana:.0f}ms | pior {pior:.0f}ms | alvo <{ALVO_MS}ms')

    if pior < ALVO_MS:
        print('\nGATE APROVADO — XTTS cabe no caminho crítico.')
        return 0
    if mediana < ALVO_MS:
        print(f'\nGATE MARGINAL — mediana passa, pior caso ({pior:.0f}ms) estoura.')
        return 2
    print('\nGATE REPROVADO — voz privada fica fora do caminho crítico (D6).')
    return 3


def varredura(modelo, latentes, embedding, args) -> int:
    """`stream_chunk_size` é o botão que move a primeira amostra.

    O primeiro pedaço só sai depois que o GPT produz `stream_chunk_size`
    tokens, então baixar o valor antecipa a fala. O preço é o RTF: pedaço
    pequeno chama o vocoder mais vezes, e se o RTF encostar em 1x a fala
    engasga depois do primeiro pedaço. As duas colunas juntas é que decidem.
    """
    print(f'\n{"chunk":>6} {"1ª mediana":>12} {"1ª pior":>10} {"rtf mediana":>13} {"rtf pior":>10}')
    print('-' * 56)

    for tamanho in [5, 10, 15, 20]:
        primeiras: list[float] = []
        rtfs: list[float] = []
        for frase in FRASES:
            p, r = _medir(
                modelo, latentes, embedding, frase, tamanho, args.repeticoes, args.idioma
            )
            primeiras.extend(p)
            rtfs.extend(r)
        print(
            f'{tamanho:>6} {statistics.median(primeiras):>10.0f}ms '
            f'{max(primeiras):>8.0f}ms {statistics.median(rtfs):>12.2f}x '
            f'{min(rtfs):>9.2f}x'
        )

    print('-' * 56)
    print(f'alvo: 1ª amostra <{ALVO_MS}ms, e rtf pior com folga sobre 1.00x.')
    return 0


def amostras(modelo, latentes, embedding, args) -> int:
    """Gera a mesma frase em vários tamanhos, para comparação de ouvido.

    O cronômetro não responde se a emenda entre pedaços fica audível.
    """
    import numpy as np

    destino = args.amostras
    destino.mkdir(parents=True, exist_ok=True)

    for tamanho in [5, 10, 20]:
        pedacos = [
            p.cpu().numpy()
            for p in modelo.inference_stream(
                FRASE_AMOSTRA,
                args.idioma,
                latentes,
                embedding,
                stream_chunk_size=tamanho,
            )
        ]
        audio = (np.clip(np.concatenate(pedacos), -1, 1) * 32767).astype(np.int16)

        arquivo = destino / f'xtts_chunk{tamanho:02d}.wav'
        with wave.open(str(arquivo), 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(TAXA)
            w.writeframes(audio.tobytes())
        print(f'{arquivo}: {len(pedacos)} pedaços, {len(audio) / TAXA:.1f}s')

    return 0


def principal() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--referencia', required=True, type=Path)
    ap.add_argument('--chunk', type=int, default=10)
    ap.add_argument('--repeticoes', type=int, default=3)
    ap.add_argument('--idioma', default='pt')
    ap.add_argument('--varredura', action='store_true')
    ap.add_argument('--amostras', type=Path, metavar='PASTA')
    args = ap.parse_args()

    if not args.referencia.exists():
        print(f'referência não encontrada: {args.referencia}')
        return 1

    modelo, latentes, embedding = _carregar(args.referencia)

    if args.amostras:
        return amostras(modelo, latentes, embedding, args)
    if args.varredura:
        return varredura(modelo, latentes, embedding, args)
    return gate(modelo, latentes, embedding, args)


if __name__ == '__main__':
    sys.exit(principal())
