"""Lista os dispositivos de áudio de entrada.

    python -m voice.audio.listar

Use para descobrir o índice do microfone do fone e passar em `--dispositivo`.
"""

from __future__ import annotations

import sys


def main() -> int:
    try:
        import sounddevice
    except ImportError:
        print("sounddevice não instalado. Rode: pip install -r voice/requirements.txt")
        return 1

    padrao = sounddevice.default.device[0]
    print("Entradas disponíveis:\n")
    for indice, dispositivo in enumerate(sounddevice.query_devices()):
        if dispositivo["max_input_channels"] < 1:
            continue
        marca = " <- padrão" if indice == padrao else ""
        print(
            f"  [{indice:>2}] {dispositivo['name']}"
            f"  ({dispositivo['max_input_channels']}ch,"
            f" {int(dispositivo['default_samplerate'])}Hz){marca}"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
