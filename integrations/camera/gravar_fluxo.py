"""Diz o que um fluxo RTSP entrega e, se pedido, grava um clipe dele.

Para o teste no cliente (`docs/essencial/SABADO-2026-10-10.md`): saber o que o
secundário do DVR manda hoje, e gravar clipes da loja para comparar a detecção
antes e depois (spec E7). **Só lê:** uma conexão RTSP, sem decodificar — os
pacotes são copiados como vieram para um `.mkv`. Não mexe no Zelo.

    py -V:3.12 -m integrations.camera.gravar_fluxo "rtsp://admin:SENHA@10.0.0.30:554/cam/realmonitor?channel=1&subtype=1"
    py -V:3.12 -m integrations.camera.gravar_fluxo "rtsp://…" --segundos 120 --saida canal1-secundario.mkv

A senha do DVR é a mesma do Zelo, e o DVR bloqueia a conta depois de poucas
tentativas erradas: **uma tentativa por canal**. Recusou por senha, pare.
Caractere especial na senha vai escapado no endereço (`@` vira `%40`).
"""

from __future__ import annotations

import argparse
import re
import sys
import time
from pathlib import Path


def sem_senha(texto: str) -> str:
    """O endereço sem a senha, para a tela."""
    texto = re.sub(r"(rtsp://[^:@/\s]+):[^@/\s]*@", r"\1:•••@", texto)
    return re.sub(r"(password=)[^&_\s']+", r"\1•••", texto, flags=re.IGNORECASE)


def _taxa(stream) -> str:  # noqa: ANN001
    taxa = stream.average_rate or stream.guessed_rate or stream.base_rate
    try:
        return f"{float(taxa):.1f}"
    except (TypeError, ValueError, ZeroDivisionError):
        return "?"


def main(argumentos: list[str] | None = None) -> int:
    analisador = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    analisador.add_argument("url", help="endereço RTSP completo, entre aspas")
    analisador.add_argument("--transporte", choices=("tcp", "udp"), default="tcp")
    analisador.add_argument("--segundos", type=float, default=0, help="0 = só diz o que é")
    analisador.add_argument("--saida", type=Path, help="arquivo .mkv do clipe")
    args = analisador.parse_args(argumentos)

    # UTF-8 na saída, como na ponte: redirecionado para arquivo, o Python do
    # Windows cai na codepage do sistema e morre no primeiro "•".
    for fluxo in (sys.stdout, sys.stderr):
        if hasattr(fluxo, "reconfigure"):
            fluxo.reconfigure(encoding="utf-8", errors="replace")

    import av  # PyAV do Python da câmera

    print(f"abrindo {sem_senha(args.url)} por {args.transporte}…")
    try:
        entrada = av.open(
            args.url,
            options={"rtsp_transport": args.transporte, "buffer_size": str(4 * 1024 * 1024)},
            timeout=(10.0, 5.0),
        )
    except Exception as erro:  # noqa: BLE001 — a mensagem é o resultado
        print(f"não abriu: {sem_senha(str(erro))}")
        print("Se foi senha ou 401, PARE: o DVR bloqueia a conta.")
        return 1

    try:
        if not entrada.streams.video:
            print("o fluxo não tem vídeo")
            return 1
        video = entrada.streams.video[0]
        contexto = video.codec_context
        print(
            f"vídeo: {contexto.name} {contexto.width}x{contexto.height} "
            f"· {_taxa(video)} fps · {round((contexto.bit_rate or 0) / 1000)} kbps (declarado)"
        )
        if args.segundos <= 0:
            return 0

        saida = args.saida or Path(f"clipe-{time.strftime('%Y%m%d-%H%M%S')}.mkv")
        destino = av.open(str(saida), "w")
        try:
            # PyAV 14+: add_stream_from_template; antes: add_stream(template=).
            if hasattr(destino, "add_stream_from_template"):
                copia = destino.add_stream_from_template(video)
            else:
                copia = destino.add_stream(template=video)
            fim = time.monotonic() + args.segundos
            pacotes = chaves = 0
            for pacote in entrada.demux(video):
                if time.monotonic() >= fim:
                    break
                if pacote.dts is None:
                    continue
                pacote.stream = copia
                destino.mux(pacote)
                pacotes += 1
                chaves += int(bool(pacote.is_keyframe))
        finally:
            destino.close()
        print(f"gravado {saida}: {pacotes} pacotes, {chaves} quadros-chave em {args.segundos:.0f} s")
        return 0
    finally:
        entrada.close()


if __name__ == "__main__":
    sys.exit(main())
