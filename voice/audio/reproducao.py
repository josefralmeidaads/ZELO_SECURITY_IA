"""Reprodução do áudio sintetizado, numa thread própria.

Por que thread e fila: enquanto a primeira frase toca, a segunda está sendo
sintetizada. Sem isso, cada frase pagaria a síntese da seguinte em silêncio, e
a resposta sairia picotada — o efeito de "agente travado" que
docs/planejamento.md §5 manda evitar.
"""

from __future__ import annotations

import queue
import threading
from types import TracebackType

import numpy as np


def tom(
    taxa_de_amostragem: int,
    frequencia_hz: float = 880.0,
    duracao_s: float = 0.09,
    volume: float = 0.18,
) -> np.ndarray:
    """Um bipe curto.

    Existe porque um agente de voz precisa responder por voz — inclusive
    quando a resposta é só "estou ouvindo". Sem retorno sonoro, o usuário fica
    sem saber se o wake word pegou e repete a palavra de ativação; a segunda
    repetição entra como se fosse o comando, e a interação inteira se perde.
    Foi exatamente o que aconteceu no primeiro teste com voz humana.

    Curto e discreto de propósito: 90ms não atropela o começo da fala, e
    volume baixo não assusta em casa silenciosa. As bordas têm rampa para não
    estalar — onda quadrada de ataque produz clique audível.
    """
    amostras = int(taxa_de_amostragem * duracao_s)
    tempo = np.arange(amostras, dtype=np.float32) / taxa_de_amostragem
    onda = np.sin(2 * np.pi * frequencia_hz * tempo)

    rampa = max(1, int(taxa_de_amostragem * 0.008))
    envelope = np.ones(amostras, dtype=np.float32)
    envelope[:rampa] = np.linspace(0, 1, rampa, dtype=np.float32)
    envelope[-rampa:] = np.linspace(1, 0, rampa, dtype=np.float32)

    return (onda * envelope * volume * 32767).astype(np.int16)


class AltoFalanteIndisponivel(RuntimeError):
    """Nenhum dispositivo de saída utilizável."""


def achar_dispositivo(procurado: str | None, entrada: bool) -> int | None:
    """Resolve um pedaço do nome do dispositivo no índice dele.

    Por nome e não por índice porque o índice do sounddevice muda quando
    qualquer dispositivo conecta ou desconecta — e caixa Bluetooth desconecta
    o tempo todo. `AL-007 Stereo` continua valendo amanhã; `[5]` não.

    **Prefira o perfil Stereo (A2DP) ao Hands-Free (HFP)** na saída. O
    Hands-Free tem 1 canal a 16kHz e, pior, assume também o microfone — o mic
    USB deixa de ser usado e a captura piora sem aviso nenhum.
    """
    if not procurado:
        return None

    import sounddevice

    alvo = procurado.strip().lower()
    if alvo.isdigit():
        return int(alvo)

    campo = "max_input_channels" if entrada else "max_output_channels"
    for indice, dispositivo in enumerate(sounddevice.query_devices()):
        if dispositivo[campo] <= 0:
            continue
        if alvo in str(dispositivo["name"]).lower():
            return indice

    lado = "entrada" if entrada else "saída"
    raise AltoFalanteIndisponivel(
        f'Nenhum dispositivo de {lado} com "{procurado}" no nome.\n'
        "Veja os disponíveis: python -m voice.audio.listar"
    )


def achar_entrada(procurado: str | None) -> int | None:
    return achar_dispositivo(procurado, entrada=True)


def achar_saida(procurado: str | None) -> int | None:
    return achar_dispositivo(procurado, entrada=False)


class Falante:
    """Fila de reprodução. Use como context manager."""

    def __init__(self, taxa_de_amostragem: int, dispositivo: int | None = None) -> None:
        try:
            import sounddevice
        except ImportError as erro:  # pragma: no cover
            raise AltoFalanteIndisponivel(
                "sounddevice não instalado. Rode `pip install -r voice/requirements.txt`."
            ) from erro

        self._sd = sounddevice
        self._taxa = taxa_de_amostragem
        self._dispositivo = dispositivo
        self._fila: queue.Queue[np.ndarray | None] = queue.Queue()
        self._thread: threading.Thread | None = None
        self._stream = None

    def __enter__(self) -> Falante:
        try:
            self._stream = self._sd.OutputStream(
                samplerate=self._taxa,
                channels=1,
                dtype="int16",
                device=self._dispositivo,
            )
            self._stream.start()
        except Exception as erro:
            raise AltoFalanteIndisponivel(
                "Não consegui abrir a saída de áudio. "
                "Rode `python -m voice.audio.listar` para ver os dispositivos."
            ) from erro

        self._thread = threading.Thread(target=self._reproduzir, daemon=True)
        self._thread.start()
        return self

    def __exit__(
        self,
        _tipo: type[BaseException] | None,
        _valor: BaseException | None,
        _tb: TracebackType | None,
    ) -> None:
        self._fila.put(None)
        if self._thread is not None:
            self._thread.join(timeout=5)
        if self._stream is not None:
            self._stream.stop()
            self._stream.close()

    def enfileirar(self, audio: np.ndarray) -> None:
        if audio.size:
            self._fila.put(audio)

    def aguardar_silencio(self) -> None:
        """Bloqueia até a fila esvaziar. Só para não voltar a escutar falando."""
        self._fila.join()

    def _reproduzir(self) -> None:
        while True:
            item = self._fila.get()
            if item is None:
                self._fila.task_done()
                return
            try:
                if self._stream is not None:
                    self._stream.write(item.reshape(-1, 1))
            finally:
                self._fila.task_done()
