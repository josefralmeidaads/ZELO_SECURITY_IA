r"""Grava a voz de referência da fase 8, frase a frase.

    .\voice\.venv\Scripts\python.exe -m voice.gravar_referencia
    .\voice\.venv\Scripts\python.exe -m voice.gravar_referencia --saida <wav>

Roda no venv **principal** — precisa de sounddevice e numpy, nada de torch. O
XTTS não entra aqui: gravar é captura de áudio, e exigir o venv da voz privada
para isso amarraria o passo mais simples ao mais pesado.

**Onde o arquivo cai não está escrito em código nenhum.** Sem `--saida`, o
destino vem de `VOICE_REFERENCIA` no `.env`, e sem ela o script recusa e diz o
que falta. É o inegociável 3 do voice/CLAUDE.md: o caminho da voz privada vive
na sua configuração, não no repositório.

Por que frase a frase, e não gravar dez minutos direto: numa tomada única, um
espirro no minuto oito custa a gravação inteira, e ninguém repete. Aqui a
unidade de perda é uma frase — e a que saiu ruim é a única que se regrava.

XTTS-v2 clona com 3 a 10 minutos de fala **limpa**. Amostra ruim piora o clone
mais que amostra faltando (voice/CLAUDE.md), então o script mede o ruído da
sala antes de começar e reprova tomada estourada ou baixa demais.
"""

from __future__ import annotations

import argparse
import os
import sys
import wave
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .ambiente import RAIZ, carregar_dotenv
from .audio.captura import Microfone, MicrofoneIndisponivel
from .audio.reproducao import achar_entrada

# 24kHz mono, como pede voice/CLAUDE.md §material de treino. É também a taxa
# nativa de saída do XTTS: gravar acima não acrescenta timbre que o modelo
# aproveite, e gravar nos 16kHz do pipeline joga fora agudo que não volta.
TAXA_ALVO = 24_000

QUADRO_MS = 80

# Um segundo de silêncio fecha a tomada. Mais curto corta a última sílaba de
# quem fala pausado; mais longo enche a gravação de sala vazia.
SILENCIO_PARA_ENCERRAR_S = 1.0
DURACAO_MAXIMA_S = 30.0

# Folga mantida nas pontas ao aparar. Corte justo na consoante inicial é o erro
# clássico, e no clone ele vira ataque de sílaba engolido.
FOLGA_S = 0.15

# Silêncio inserido entre tomadas na montagem. Sem pausa nenhuma as frases se
# atropelam e o modelo aprende uma prosódia apressada.
PAUSA_ENTRE_TOMADAS_S = 0.35

# Pico alvo do arquivo final: -3 dBFS. Deixa margem para o que vier depois sem
# desperdiçar faixa dinâmica.
PICO_ALVO = 0.708

# Abaixo de -27 dBFS de pico não há tomada: o que entrou é ruído com uma
# sombra de voz dentro, e a normalização final subiria os dois juntos.
PICO_MINIMO = 1_500

# Abaixo de -15 dBFS a tomada serve, mas custa: cada dB que falta aqui é um dB
# de ruído a mais depois da normalização. Vale avisar, não vale reprovar —
# microfone USB com ganho conservador é comum, e barrar a gravação inteira por
# causa disso deixaria o usuário preso sem alternativa.
PICO_CONFORTAVEL = 6_000

MINIMO_RECOMENDADO_S = 3 * 60
MAXIMO_UTIL_S = 10 * 60

VERDE = "\033[32m"
AMBAR = "\033[33m"
VERMELHO = "\033[31m"
CINZA = "\033[90m"
FIM = "\033[0m"


# ---------------------------------------------------------------- o roteiro

# Ler roteiro rende prosódia de leitura, que é chata; falar solto rende hesitação
# e "é..." no meio. O material tem os dois de propósito — as frases cobrem os
# sons do português, a fala livre cobre o ritmo de quem conversa.
#
# As frases não são aleatórias: cobrem nasais (ão, ãe, õe), o erre forte e o
# brando, lh/nh, os sibilantes, vogais abertas e fechadas, números por extenso e
# as três entonações (afirmação, pergunta, exclamação).
ROTEIRO: tuple[str, ...] = (
    "Bom dia. O relatório de ontem está sobre a mesa, junto com o café.",
    "As informações que o senhor pediu chegaram há poucos minutos.",
    "Não encontrei nenhuma anotação sobre esse assunto no histórico.",
    "Amanhã de manhã a temperatura deve cair alguns graus.",
    "O irmão dele trabalha numa fazenda perto de Ribeirão Preto.",
    "Guarde o carro na garagem antes que comece a chover forte.",
    "Trinta e sete pessoas confirmaram presença na reunião de quinta.",
    "São quinze horas e quarenta e dois minutos, senhor.",
    "A chave do escritório ficou dentro da gaveta da direita.",
    "Que horas o senhor pretende sair hoje?",
    "O senhor gostaria que eu apagasse as luzes da sala?",
    "Está tudo em ordem, ou prefere que eu verifique de novo?",
    "Cuidado! A porta dos fundos continua destrancada.",
    "Excelente. Era exatamente o que eu esperava encontrar.",
    "Lamento informar, mas essa opção não está mais disponível.",
    "O trem das seis passou vazio pela estação da praça.",
    "Milhões de pessoas assistiram àquela transmissão no domingo.",
    "A senha antiga expirou; será necessário cadastrar outra.",
    "Coloquei o assunto na agenda, logo depois do almoço.",
    "O jornal de hoje trouxe uma matéria curiosa sobre o assunto.",
    "Julho terminou mais quente do que junho e maio juntos.",
    "A campainha tocou três vezes enquanto o senhor dormia.",
    "Zezé pediu que a caixa fosse levada até o galpão azul.",
    "O chuveiro do banheiro está fazendo um barulho estranho.",
    "Talvez seja melhor deixarmos essa decisão para segunda-feira.",
    "Anotei o telefone: nove, sete, quatro, dois, um, seis.",
    "Naquela manhã de outono, o vento levou as folhas do quintal.",
    "Ele afirmou que não haveria problema algum com o prazo.",
    "A luz da cozinha ficou acesa a noite inteira novamente.",
    "Prefiro avisá-lo agora a explicar o atraso depois.",
    "O documento tem oitenta e nove páginas, sem contar os anexos.",
    "Bastaria uma palavra sua para eu cancelar tudo imediatamente.",
    "Aquilo que parecia impossível levou apenas quatro dias.",
    "A rua estava tão silenciosa que dava para ouvir o relógio.",
    "Não há nada de errado com o sistema. O problema é o horário.",
    "Se me permite a observação, o senhor já tentou isso ontem.",
)

FALA_LIVRE: tuple[str, ...] = (
    "Conte, com suas palavras, o que você fez ontem — do café da "
    "manhã até a hora de dormir. Um minuto, sem pressa.",
    "Explique para alguém que nunca ouviu falar do assunto o que "
    "este projeto faz e por que você o começou.",
    "Descreva o cômodo em que você está agora: os móveis, a luz, "
    "o que dá para ouvir daí.",
)


# ------------------------------------------------------- medida e montagem


@dataclass(frozen=True, slots=True)
class Avaliacao:
    """O veredito sobre uma tomada, e o porquê em português."""

    aprovada: bool
    avisos: tuple[str, ...]


def rms(audio: np.ndarray) -> float:
    if audio.size == 0:
        return 0.0
    return float(np.sqrt(np.mean(audio.astype(np.float32) ** 2)))


def avaliar(audio: np.ndarray, taxa: int, piso_de_ruido: float) -> Avaliacao:
    """Reprova o que estragaria o clone, aceita o resto.

    Estouro é o único defeito **irrecuperável** desta lista: a amostra ceifada
    no teto não existe mais em lugar nenhum do arquivo, e o XTTS aprende a
    distorção junto com o timbre. Volume baixo e tomada curta só empobrecem.
    """
    avisos: list[str] = []
    aprovada = True

    duracao = audio.size / taxa
    pico = int(np.max(np.abs(audio))) if audio.size else 0
    nivel = rms(audio)

    # 32767 é o teto do int16. Chegar perto já significa que o conversor
    # ceifou; não é preciso encostar para haver dano.
    if pico >= 32_000:
        avisos.append(
            "áudio estourado — abaixe o ganho do microfone ou afaste-se um palmo"
        )
        aprovada = False
    elif pico < PICO_MINIMO:
        avisos.append("quase nada entrou — chegue mais perto ou suba o ganho")
        aprovada = False
    elif pico < PICO_CONFORTAVEL:
        avisos.append(
            "nível baixo; serve, mas suba o ganho do microfone se puder"
        )

    if duracao < 0.8:
        avisos.append("curta demais — a frase saiu cortada?")
        aprovada = False

    # Fala precisa destacar-se do ruído. Abaixo de quatro vezes o piso medido,
    # o que o modelo aprende é a sala junto com a voz.
    if piso_de_ruido > 0 and nivel < piso_de_ruido * 4:
        avisos.append(
            f"pouca separação do ruído da sala (fala {nivel:.0f} contra "
            f"piso {piso_de_ruido:.0f})"
        )
        aprovada = False

    return Avaliacao(aprovada=aprovada, avisos=tuple(avisos))


def aparar(audio: np.ndarray, taxa: int, limiar: float) -> np.ndarray:
    """Tira o silêncio das pontas, guardando `FOLGA_S` de cada lado.

    O que sobra entre apertar Enter e começar a falar não é fala e não deve
    entrar: silêncio somado ao longo de quarenta tomadas vira um minuto de nada
    dentro de uma referência que se quer curta e limpa.
    """
    if audio.size == 0:
        return audio

    passo = max(1, int(taxa * 0.02))
    blocos = audio[: audio.size - audio.size % passo].reshape(-1, passo)
    if blocos.size == 0:
        return audio

    niveis = np.sqrt(np.mean(blocos.astype(np.float32) ** 2, axis=1))
    acima = np.flatnonzero(niveis >= limiar)
    if acima.size == 0:
        return audio

    folga = int(taxa * FOLGA_S)
    comeco = max(0, int(acima[0]) * passo - folga)
    fim = min(audio.size, (int(acima[-1]) + 1) * passo + folga)
    return audio[comeco:fim]


def montar(tomadas: list[np.ndarray], taxa: int) -> np.ndarray:
    """Costura as tomadas com pausa entre elas e normaliza o pico.

    A normalização é do arquivo inteiro, de uma vez — normalizar tomada a
    tomada igualaria o volume de frases que foram ditas com intensidades
    diferentes, e a variação de intensidade é parte do que se está clonando.
    """
    if not tomadas:
        return np.zeros(0, dtype=np.int16)

    pausa = np.zeros(int(taxa * PAUSA_ENTRE_TOMADAS_S), dtype=np.int16)
    partes: list[np.ndarray] = []
    for tomada in tomadas:
        partes.append(tomada)
        partes.append(pausa)
    inteiro = np.concatenate(partes[:-1])

    pico = int(np.max(np.abs(inteiro)))
    if pico == 0:
        return inteiro

    ganho = (PICO_ALVO * 32_767) / pico
    return np.clip(inteiro.astype(np.float32) * ganho, -32_768, 32_767).astype(
        np.int16
    )


def salvar_wav(caminho: Path, audio: np.ndarray, taxa: int) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(caminho), "wb") as arquivo:
        arquivo.setnchannels(1)
        arquivo.setsampwidth(2)
        arquivo.setframerate(taxa)
        arquivo.writeframes(audio.tobytes())


def formatar_duracao(segundos: float) -> str:
    minutos, resto = divmod(int(segundos), 60)
    return f"{minutos}min {resto:02d}s"


# ------------------------------------------------------------- a gravação


class Gravador:
    """Abre o microfone uma vez e entrega uma tomada por vez.

    Abrir e fechar o stream a cada frase custa alguns décimos e, pior, deixa o
    driver renegociar o formato no meio da sessão — já rendeu tomadas com
    volume diferente das anteriores sem nada ter mudado na sala.
    """

    def __init__(self, dispositivo: int | None) -> None:
        self.taxa = TAXA_ALVO
        quadro = int(TAXA_ALVO * QUADRO_MS / 1000)

        try:
            self._mic = Microfone(dispositivo, TAXA_ALVO, quadro)
            self._mic.__enter__()
        except MicrofoneIndisponivel:
            # WASAPI em modo compartilhado recusa taxa diferente da configurada
            # no Windows. Gravar na taxa do aparelho é melhor que reamostrar
            # aqui: o XTTS já reamostra com torchaudio na hora de condicionar,
            # e ele faz isso melhor do que qualquer coisa que eu escreveria.
            self.taxa = self._taxa_do_aparelho(dispositivo)
            quadro = int(self.taxa * QUADRO_MS / 1000)
            self._mic = Microfone(dispositivo, self.taxa, quadro)
            self._mic.__enter__()

        self.quadro = quadro
        self._quadros_por_segundo = self.taxa / quadro

    @staticmethod
    def _taxa_do_aparelho(dispositivo: int | None) -> int:
        import sounddevice

        indice = (
            dispositivo
            if dispositivo is not None
            else sounddevice.default.device[0]
        )
        return int(sounddevice.query_devices(indice)["default_samplerate"])

    def fechar(self) -> None:
        self._mic.__exit__(None, None, None)

    def medir_ruido(self, segundos: float = 2.0) -> float:
        """O piso da sala, medido antes de qualquer frase.

        Existe porque "está silencioso aqui" é opinião e ventilador é fato. O
        número medido vira o limiar de tudo o que vem depois — aparo, avaliação
        e detecção de fim —, então uma sala barulhenta aperta o critério em vez
        de passar despercebida.
        """
        self._mic.descartar_acumulado()
        alvo = int(segundos * self._quadros_por_segundo)
        niveis = [
            rms(quadro)
            for quadro, _ in zip(self._mic.quadros(), range(alvo))
        ]
        return float(np.median(niveis)) if niveis else 0.0

    def tomada(self, limiar: float) -> np.ndarray:
        """Grava até um segundo de silêncio, com medidor ao vivo.

        O medidor não é enfeite: sem ele o problema de ganho só aparece na
        avaliação, depois da frase inteira dita. Com ele, dá para ver a barra
        encostando no teto e parar na hora.
        """
        self._mic.descartar_acumulado()
        quadros: list[np.ndarray] = []
        silencio = 0
        falou = False
        limite = int(DURACAO_MAXIMA_S * self._quadros_por_segundo)
        parar = int(SILENCIO_PARA_ENCERRAR_S * self._quadros_por_segundo)

        # Um redesenho a cada quadro são doze por segundo, e o console do
        # Windows não acompanha: o retorno de carro chega atrasado e as barras
        # se empilham na mesma linha. Quatro por segundo já parece contínuo.
        a_cada = max(1, int(self._quadros_por_segundo / 4))
        pico_do_intervalo = 0

        for quadro in self._mic.quadros():
            quadros.append(quadro)
            nivel = rms(quadro)
            pico_do_intervalo = max(pico_do_intervalo, int(np.max(np.abs(quadro))))

            if nivel >= limiar:
                falou = True
                silencio = 0
            else:
                silencio += 1

            if len(quadros) % a_cada == 0:
                # O pico do intervalo, não o do último quadro: o estouro dura
                # milissegundos e some antes do redesenho seguinte, que é
                # justamente o que precisa aparecer.
                self._desenhar(
                    pico_do_intervalo, len(quadros) / self._quadros_por_segundo
                )
                pico_do_intervalo = 0

            if falou and silencio >= parar:
                break
            if len(quadros) >= limite:
                break

        print("\r" + " " * 72 + "\r", end="", flush=True)
        return np.concatenate(quadros) if quadros else np.zeros(0, np.int16)

    @staticmethod
    def _desenhar(pico: int, segundos: float) -> None:
        """Barra logarítmica — em dBFS, não em fração da escala.

        Linear enganava: fala confortável a -18 dBFS acendia um bloco de trinta
        e parecia inaudível, quando o problema era a escala. Ouvido e conversor
        trabalham em decibéis; o medidor também deve.
        """
        largura = 30
        dbfs = -60.0 if pico <= 0 else 20 * np.log10(pico / 32_767)
        cheio = int(largura * max(0.0, (dbfs + 60) / 60))

        if pico >= 32_000:
            cor = VERMELHO
        elif pico >= PICO_CONFORTAVEL:
            cor = VERDE
        else:
            cor = AMBAR

        barra = "█" * cheio + "·" * (largura - cheio)
        print(
            f"\r  {cor}{barra}{FIM} {dbfs:5.0f} dBFS  {segundos:4.1f}s ",
            end="",
            flush=True,
        )


# ----------------------------------------------------------------- destino


def destino(argumento: str | None) -> Path:
    """Onde gravar — do argumento, ou de `VOICE_REFERENCIA` no `.env`.

    Não há padrão, e a ausência é erro. É a mesma recusa da ponte: o caminho
    da voz privada não mora no repositório, e inventar um aqui reintroduziria
    pela porta dos fundos exatamente o que o inegociável 3 proíbe.
    """
    if argumento:
        return Path(argumento).expanduser()

    carregar_dotenv()
    do_env = os.environ.get("VOICE_REFERENCIA", "").strip()
    if not do_env:
        print(
            "Não sei onde salvar.\n\n"
            "  Defina VOICE_REFERENCIA no .env com o caminho do WAV, ou passe\n"
            "  --saida <caminho> nesta chamada.\n\n"
            "  O arquivo não entra no Git: voice/tts/voices/ está no "
            ".gitignore.",
            file=sys.stderr,
        )
        raise SystemExit(1)

    caminho = Path(do_env).expanduser()
    return caminho if caminho.is_absolute() else (RAIZ / caminho).resolve()


def confirmar_sobrescrita(caminho: Path) -> None:
    if not caminho.exists():
        return
    print(f"{AMBAR}{caminho} já existe.{FIM}")
    if input("Sobrescrever? [s/N] ").strip().lower() not in ("s", "sim"):
        print("Nada foi alterado.")
        raise SystemExit(0)


# -------------------------------------------------------------- a sessão


def _cabecalho(gravador: Gravador, piso: float) -> None:
    print(f"\n{CINZA}taxa: {gravador.taxa}Hz mono · piso de ruído: "
          f"{piso:.0f} RMS{FIM}")
    if piso > 300:
        print(
            f"{AMBAR}A sala está barulhenta. Ventilador, ar-condicionado ou "
            f"janela aberta custam mais ao clone do que dez frases a "
            f"menos.{FIM}"
        )
    print(
        "\nCada frase: Enter, fale, e pare — o silêncio encerra sozinho.\n"
        f"Depois: {VERDE}Enter{FIM} aceita · {AMBAR}r{FIM} regrava · "
        f"{CINZA}p{FIM} pula · {CINZA}f{FIM} fecha e salva o que já tem.\n"
    )


def _pedir(texto: str, indice: int, total: int, acumulado: float) -> str:
    print(f"{CINZA}[{indice}/{total}] {formatar_duracao(acumulado)} "
          f"acumulados{FIM}")
    print(f"  {texto}\n")
    return input("  Enter para gravar > ").strip().lower()


def executar(caminho: Path, dispositivo: int | None) -> int:
    gravador = Gravador(dispositivo)
    tomadas: list[np.ndarray] = []

    try:
        piso = gravador.medir_ruido()
        # O limiar de fala sai do piso medido, com chão fixo: numa sala muito
        # silenciosa, quatro vezes quase nada seria quase nada, e o medidor
        # dispararia com o próprio ruído do conversor.
        limiar = max(piso * 4, 250.0)

        _cabecalho(gravador, piso)

        roteiro = list(ROTEIRO)
        total = len(roteiro) + len(FALA_LIVRE)
        indice = 0

        while indice < total:
            livre = indice >= len(roteiro)
            texto = (
                FALA_LIVRE[indice - len(roteiro)] if livre else roteiro[indice]
            )
            if livre and indice == len(roteiro):
                print(f"\n{AMBAR}Agora fala livre — não leia, converse.{FIM}\n")

            acumulado = sum(t.size for t in tomadas) / gravador.taxa
            comando = _pedir(texto, indice + 1, total, acumulado)

            if comando == "f":
                break
            if comando == "p":
                indice += 1
                continue

            bruto = gravador.tomada(limiar)
            tomada = aparar(bruto, gravador.taxa, limiar)
            veredito = avaliar(tomada, gravador.taxa, piso)
            duracao = tomada.size / gravador.taxa

            if not veredito.aprovada:
                for aviso in veredito.avisos:
                    print(f"  {VERMELHO}✗ {aviso}{FIM}")
                print(f"  {CINZA}regravando esta frase{FIM}\n")
                continue

            print(f"  {VERDE}✓{FIM} {duracao:.1f}s")
            for aviso in veredito.avisos:
                print(f"  {AMBAR}! {aviso}{FIM}")
            escolha = input(
                "  Enter aceita · r regrava · f fecha > "
            ).strip().lower()
            if escolha == "r":
                print()
                continue
            if escolha == "f":
                tomadas.append(tomada)
                break

            tomadas.append(tomada)
            indice += 1
            print()

    except KeyboardInterrupt:
        # Ctrl+C no meio não pode custar o que já foi gravado. Descartar vinte
        # frases boas porque a vigésima primeira foi interrompida é o tipo de
        # perda que faz ninguém retomar a gravação nunca mais.
        print(f"\n\n{AMBAR}Interrompido.{FIM}")
    finally:
        gravador.fechar()

    if not tomadas:
        print("Nada gravado. Nenhum arquivo escrito.")
        return 1

    inteiro = montar(tomadas, gravador.taxa)
    duracao = inteiro.size / gravador.taxa

    if duracao < MINIMO_RECOMENDADO_S:
        print(
            f"\n{AMBAR}Só {formatar_duracao(duracao)} de fala. O XTTS pede de "
            f"3 a 10 minutos; abaixo disso o clone sai instável.{FIM}"
        )
        if input("Salvar assim mesmo? [s/N] ").strip().lower() not in (
            "s",
            "sim",
        ):
            print("Nada foi escrito. Rode de novo para continuar.")
            return 1

    salvar_wav(caminho, inteiro, gravador.taxa)

    print(f"\n{VERDE}Gravado:{FIM} {caminho}")
    print(f"  {formatar_duracao(duracao)} · {gravador.taxa}Hz mono · "
          f"{len(tomadas)} tomadas")
    if duracao > MAXIMO_UTIL_S:
        print(f"  {CINZA}acima de 10min o XTTS não aproveita o excedente{FIM}")

    _instrucoes_finais(caminho)
    return 0


def _instrucoes_finais(caminho: Path) -> None:
    """As três linhas do `.env`, com o caminho que acabou de ser usado.

    A ponte guarda os latentes do locutor em cache ao lado do WAV, com a
    assinatura do arquivo. Regravar por cima invalida o cache sozinho — é o
    caso que essa assinatura existe para cobrir.
    """
    print(f"\n{CINZA}Para o agente falar com esta voz, no .env:{FIM}\n")
    print("  VOICE_PROFILE=privada")
    print(f"  VOICE_REFERENCIA={caminho}")
    print("  COQUI_TOS_AGREED=1")
    print(
        f"\n{CINZA}Depois, `pnpm dev`. A API lê o .env no boot — "
        f"editar com ela rodando não tem efeito.{FIM}\n"
    )


def principal() -> int:
    ap = argparse.ArgumentParser(
        description="Grava a voz de referência para a voz privada (fase 8)."
    )
    ap.add_argument(
        "--saida",
        help="Caminho do WAV. Sem isto, usa VOICE_REFERENCIA do .env.",
    )
    ap.add_argument(
        "--dispositivo",
        type=int,
        help="Índice do microfone. Sem isto, usa VOICE_ENTRADA ou o padrão.",
    )
    args = ap.parse_args()

    caminho = destino(args.saida)
    confirmar_sobrescrita(caminho)

    dispositivo = args.dispositivo
    if dispositivo is None:
        carregar_dotenv()
        dispositivo, aviso = achar_entrada(
            os.environ.get("VOICE_ENTRADA", "").strip() or None
        )
        if aviso is not None:
            print(f"{AMBAR}{aviso}{FIM}")

    try:
        return executar(caminho, dispositivo)
    except MicrofoneIndisponivel as erro:
        print(f"{VERMELHO}{erro}{FIM}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(principal())
