"""Baixa os modelos pré-treinados do openWakeWord.

Rode uma vez antes do primeiro uso:

    python -m voice.wake.baixar_modelos

Os pesos vão para dentro do pacote instalado, fora do repositório — o
`.gitignore` já bloqueia `*.onnx` e `*.tflite` de qualquer forma.
"""

from __future__ import annotations

import sys


def main() -> int:
    try:
        import openwakeword.utils
    except ImportError:
        print("openwakeword não instalado. Rode: pip install -r voice/requirements.txt")
        return 1

    print("Baixando modelos do openWakeWord (inclui hey_jarvis)...")
    openwakeword.utils.download_models()
    print("Pronto.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
