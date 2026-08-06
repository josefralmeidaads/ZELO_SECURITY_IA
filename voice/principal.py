"""Fase 1 — o ouvido.

    "hey jarvis" -> captura -> VAD corta o silêncio -> faster-whisper -> console

Entrega do roadmap: wake word → STT → texto no console, com latência medida
por etapa. Ainda não há LLM nem voz; isso é fase 2 e 3.

    python -m voice.principal
    python -m voice.principal --dispositivo 3
    python -m voice.principal --falsos-positivos    # medição da D18
"""

from __future__ import annotations

import argparse
import sys
import time

import numpy as np

from .audio import DetectorDeFim, Microfone, MicrofoneIndisponivel
from .config import Config, PerfilDeVozInvalido, carregar
from .metricas import CINZA, FIM, VERMELHO, Cronometro
from .stt import ModeloDeSttIndisponivel, Transcritor, duracao_segundos
from .wake import Detector, ModeloDeWakeIndisponivel

AMBAR = "\033[33m"
NEGRITO = "\033[1m"


def _banner(config: Config) -> None:
    print(f"\n{NEGRITO}IRON_MAN_IA — fase 1 (ouvido){FIM}")
    print(f"{CINZA}  wake      {FIM}{config.wake_modelo} (limiar {config.wake_limiar})")
    verificador = config.wake_verificador or "desligado"
    print(f"{CINZA}  locutor   {FIM}{verificador}")
    print(f"{CINZA}  stt       {FIM}{config.stt_modelo} / {config.stt_idioma} / {config.stt_device}")

    # voice/CLAUDE.md §4: o identificador da voz ativa é sempre visível.
    if config.voz_privada_ativa:
        print(f"{CINZA}  voz       {FIM}{VERMELHO}{NEGRITO}PRIVADA{FIM}")
    else:
        print(f"{CINZA}  voz       {FIM}publica")
    print()


def escutar(config: Config, dispositivo: int | None) -> int:
    try:
        detector = Detector(
            modelo=config.wake_modelo,
            limiar=config.wake_limiar,
            verificador=config.wake_verificador,
        )
        print(f"{CINZA}wake word carregado.{FIM}")

        inicio_stt = time.perf_counter()
        transcritor = Transcritor(
            modelo=config.stt_modelo,
            idioma=config.stt_idioma,
            device=config.stt_device,
        )
        carga_ms = (time.perf_counter() - inicio_stt) * 1_000
        print(f"{CINZA}stt carregado e residente ({carga_ms:.0f}ms).{FIM}")
    except (ModeloDeWakeIndisponivel, ModeloDeSttIndisponivel) as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1

    fim_da_fala = DetectorDeFim()
    ativacoes = 0

    print(f'\n{AMBAR}Diga "hey jarvis". Ctrl+C encerra.{FIM}\n')

    try:
        with Microfone(dispositivo) as microfone:
            quadros = microfone.quadros()
            while True:
                quadro = next(quadros)
                ativacao = detector.alimentar(quadro)
                if ativacao is None:
                    continue

                ativacoes += 1
                cronometro = Cronometro()
                cronometro.iniciar("captura")
                print(f"{AMBAR}● ESCUTANDO{FIM}  {CINZA}({ativacao.confianca:.2f}){FIM}")

                fim_da_fala.reiniciar()
                capturado: list[np.ndarray] = []
                for quadro_de_fala in quadros:
                    capturado.append(quadro_de_fala)
                    if fim_da_fala.alimentar(quadro_de_fala):
                        break

                cronometro.encerrar("captura")

                if not fim_da_fala.houve_fala:
                    print(f"{CINZA}  nada foi dito — provável falso positivo{FIM}\n")
                    continue

                audio = np.concatenate(capturado)
                cronometro.iniciar("transcricao")
                transcricao = transcritor.transcrever(audio)
                cronometro.encerrar("transcricao")

                if transcricao.vazia:
                    print(f"{CINZA}  transcrição vazia{FIM}\n")
                    continue

                print(f'  "{NEGRITO}{transcricao.texto}{FIM}"')
                print(
                    f"{CINZA}  confiança {transcricao.confianca:.2f}"
                    f" · {duracao_segundos(audio):.1f}s de áudio{FIM}"
                )
                print(cronometro.relatorio())
                print()

    except MicrofoneIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1
    except KeyboardInterrupt:
        print(f"\n{CINZA}{ativacoes} ativações nesta sessão.{FIM}\n")

    return 0


def medir_falsos_positivos(config: Config, dispositivo: int | None, minutos: float) -> int:
    """Medição da D18: quantas vezes ele dispara sozinho.

    Deixe rodando com você calado e a casa no volume normal. Sem esse número
    não dá para saber se o problema é o modelo ou o microfone — e a mitigação
    de planejamento.md ("investir em mic com array") só faz sentido depois dele.
    """
    try:
        detector = Detector(
            modelo=config.wake_modelo,
            limiar=config.wake_limiar,
            verificador=config.wake_verificador,
        )
    except ModeloDeWakeIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1

    print(f"\n{AMBAR}Medindo falsos positivos por {minutos:g} min. Não diga a palavra.{FIM}")
    print(f"{CINZA}Fale normalmente, ligue música, deixe a casa no volume de sempre.{FIM}\n")

    limite = time.perf_counter() + minutos * 60
    disparos: list[float] = []
    inicio = time.perf_counter()

    try:
        with Microfone(dispositivo) as microfone:
            for quadro in microfone.quadros():
                if time.perf_counter() >= limite:
                    break
                ativacao = detector.alimentar(quadro)
                if ativacao is not None:
                    instante = time.perf_counter() - inicio
                    disparos.append(instante)
                    print(f"{VERMELHO}  falso positivo em {instante:6.1f}s"
                          f" (confiança {ativacao.confianca:.2f}){FIM}")
    except MicrofoneIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1
    except KeyboardInterrupt:
        minutos = (time.perf_counter() - inicio) / 60

    taxa = len(disparos) / minutos if minutos else 0.0
    print(f"\n{NEGRITO}{len(disparos)} disparos em {minutos:.1f} min "
          f"= {taxa:.2f}/min{FIM}")
    if taxa > 0.5:
        print(f"{AMBAR}Acima de 0,5/min incomoda no uso diário. "
              f"Suba WAKE_LIMIAR antes de trocar de modelo.{FIM}\n")
    else:
        print(f"{CINZA}Dentro do aceitável.{FIM}\n")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Pipeline de voz — fase 1")
    parser.add_argument("--dispositivo", type=int, default=None,
                        help="índice do microfone (veja: python -m voice.audio.listar)")
    parser.add_argument("--falsos-positivos", type=float, nargs="?", const=10.0,
                        metavar="MINUTOS", help="mede falsos positivos do wake word")
    args = parser.parse_args(argv)

    try:
        config = carregar()
    except PerfilDeVozInvalido as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 2

    _banner(config)

    if args.falsos_positivos is not None:
        return medir_falsos_positivos(config, args.dispositivo, args.falsos_positivos)
    return escutar(config, args.dispositivo)


if __name__ == "__main__":
    sys.exit(main())
