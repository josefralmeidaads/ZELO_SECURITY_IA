"""Fase 3 — o agente conversa.

    "ei zelo" -> captura -> VAD -> faster-whisper -> orquestrador (Ollama)
                 -> frase a frase -> Piper -> alto-falante

O laço inteiro, com o orçamento de latência de D6 medido a cada volta. A
síntese começa na primeira frase pronta, não no fim da resposta: é o que faz
os 300ms da primeira amostra de áudio caberem.

Precisa da API no ar:  pnpm --filter @zelo/api dev

    python -m voice.principal
    python -m voice.principal --so-ouvir          # comportamento da fase 1
    python -m voice.principal --dispositivo 3
    python -m voice.principal --falsos-positivos  # medição da D18
"""

from __future__ import annotations

import argparse
import base64
import binascii
import queue
import socket
import sys
import time

# Escrevendo num terminal, o Python usa UTF-8. Escrevendo num *pipe* — o caso
# quando `infra/dev.mjs` captura a saída — ele cai para a codepage do sistema,
# `cp1252` em Windows pt-BR, que não tem "●" nem as caixas do relatório. O
# processo morria com UnicodeEncodeError no primeiro wake word, e só quando
# rodado pelo orquestrador.
#
# `errors="replace"` em vez de "strict": um caractere que não couber vira "?"
# em vez de derrubar o pipeline de voz. Enfeite de console não vale uma queda.
for _fluxo in (sys.stdout, sys.stderr):
    if hasattr(_fluxo, "reconfigure"):
        _fluxo.reconfigure(encoding="utf-8", errors="replace")

import numpy as np

from .audio import DetectorDeFim, Microfone, MicrofoneIndisponivel
from .audio.listar import inventario
from .avisos import FilaDeAvisos
from .audio.reproducao import (
    AltoFalanteIndisponivel,
    Falante,
    achar_entrada,
    campainha,
    achar_saida,
    sirene,
)
from .audio.vigia import (
    VigiaDeDispositivos,
    contar_dispositivos,
    reinicializar_portaudio,
)
from .cerebro import Cerebro, CerebroIndisponivel, Erro, Fim, Pedaco
from .maquina import MonitorDaMaquina
from .audio.remoto import FalanteRemoto
from .config import (
    AMOSTRAS_POR_QUADRO,
    TAXA_DE_AMOSTRAGEM,
    Config,
    PerfilDeVozInvalido,
    carregar,
    frase_de_ativacao,
)
from .metricas import CINZA, FIM, VERMELHO, Cronometro
from .stt import ModeloDeSttIndisponivel, Transcritor, duracao_segundos
from .tts import AcumuladorDeFrases, VozIndisponivel, criar_sintetizador
from .wake import Detector, ModeloDeWakeIndisponivel

AMBAR = "\033[33m"
NEGRITO = "\033[1m"

# O que ele diz ao ser chamado.
#
# Substituiu o bipe a pedido do usuário. Custa mais que 90ms de tom — mas o
# retorno sonoro é o que impede a pessoa de repetir "ei zelo" achando que
# não pegou, e uma frase comunica isso melhor que um som abstrato.
SAUDACAO = "No que posso ajudar, senhor?"

# Frases que o próprio agente diz e que, se transcritas, são eco — nunca
# pedido do usuário.
FRASES_DO_AGENTE = (
    SAUDACAO,
    "Não ouvi nada, senhor.",
    "Não entendi, senhor.",
    "Luz ligada, senhor.",
    "Luz desligada, senhor.",
)


def _normalizar(texto: str) -> list[str]:
    """Minúsculas, sem acento e sem pontuação — como o casamento de texto do
    domínio faz do outro lado."""
    import unicodedata

    sem_acento = "".join(
        c
        for c in unicodedata.normalize("NFD", texto.lower())
        if unicodedata.category(c) != "Mn"
    )
    limpo = "".join(c if c.isalnum() or c.isspace() else " " for c in sem_acento)
    return limpo.split()


def eh_eco(texto: str) -> bool:
    """A transcrição é a própria fala do agente voltando pelo microfone?

    Segunda linha de defesa. A primeira é temporal — esperar o áudio sair do
    alto-falante antes de escutar (`Falante.aguardar_silencio`). Esta cobre o
    que escapar: eco medido nesta casa chega a RMS 900 contra o limiar 350 do
    VAD, e Bluetooth tem jitter.

    Compara por conjunto de palavras, não por igualdade: o Whisper transcreve
    a cauda parcial ("posso ajudar senhor"), e exigir a frase inteira deixaria
    passar justamente o caso comum.

    O limiar de 70% e o teto de palavras evitam o falso positivo que
    importaria: um pedido de verdade que por acaso comece parecido não deve
    ser engolido.
    """
    ditas = _normalizar(texto)
    if not ditas or len(ditas) > 8:
        return False

    for frase in FRASES_DO_AGENTE:
        conhecidas = set(_normalizar(frase))
        if not conhecidas:
            continue
        coincidem = sum(1 for palavra in ditas if palavra in conhecidas)
        if coincidem / len(ditas) >= 0.7:
            return True
    return False

# Porta usada só como tranca de instância única. Ver `travar_instancia`.
#
# **8789, e não 8788.** A 8788 é da ponte do XTTS (`PONTE_VOZ_URL`), e as duas
# colidiam: hoje passa despercebido porque a ponte só sobe com
# `VOICE_PROFILE=privada`, mas no dia em que a voz privada ligasse, uma das
# duas falharia ao subir — e a mensagem diria "já existe um pipeline de voz
# rodando", que é a explicação errada para o problema certo.
#
# Vizinhas de propósito: 8787 é a ponte da casa, 8788 a da voz, 8789 a tranca.
PORTA_DA_TRANCA = 8789

# A referência viva da tranca.
#
# **Precisa ser global.** Guardar o socket numa variável local faz o Python
# coletá-lo ao sair da função e fechar a porta junto — a tranca desapareceria
# no mesmo instante em que foi criada, e o segundo pipeline subiria feliz.
# Foi exatamente isso na primeira tentativa.
_TRANCA: socket.socket | None = None


def travar_instancia() -> bool:
    """Impede um segundo pipeline de voz de subir.

    Dois pipelines ouvem o mesmo wake word e **os dois respondem** — o agente
    fala em dobro. Aconteceu aqui: quatro cópias órfãs sobreviveram a testes, e
    o sintoma pareceu defeito de áudio, não processo duplicado.

    A ponte da casa nunca teve esse problema porque prende uma porta; o
    pipeline não prendia nada. Prender uma serve de tranca: o sistema
    operacional garante exclusão mútua de graça, e a tranca morre junto com o
    processo — arquivo de lock sobreviveria a um encerramento forçado e
    travaria o próximo boot.
    """
    global _TRANCA

    tranca = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        tranca.bind(("127.0.0.1", PORTA_DA_TRANCA))
        tranca.listen(1)
    except OSError:
        tranca.close()
        return False

    # Guardar em módulo, não devolver: quem chama descartaria a referência e o
    # coletor fecharia a porta.
    _TRANCA = tranca
    return True


def _banner(config: Config) -> None:
    print(f"\n{NEGRITO}ZELO_SECURITY_IA — fase 3 (o agente conversa){FIM}")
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

    print(f'\n{AMBAR}Diga "{frase_de_ativacao(config.wake_modelo)}". Ctrl+C encerra.{FIM}\n')

    try:
        with Microfone(dispositivo) as microfone:
            quadros = microfone.quadros()
            while True:
                quadro = next(quadros)
                if ditando["ligado"]:
                    # Ditando, quem abre a captura é a **voz**, não a palavra
                    # de ativação. O VAD já sabe reconhecer fala; usar o mesmo
                    # limiar aqui evita um segundo critério para a mesma
                    # pergunta — "tem alguém falando agora?".
                    energia = float(
                        np.sqrt(np.mean(quadro.astype(np.float32) ** 2))
                    )
                    if energia < fim_da_fala.limiar_rms:
                        continue
                    ativacao = None
                else:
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

                # Silêncio das pontas fora: mais rápido e melhor confiança.
                bruto_s = len(capturado) * 0.08
                audio = fim_da_fala.recortar(capturado)
                cronometro.iniciar("transcricao")
                transcricao = transcritor.transcrever(audio)
                cronometro.encerrar("transcricao")

                if transcricao.vazia:
                    print(f"{CINZA}  transcrição vazia{FIM}\n")
                    continue

                # `--so-ouvir` é o modo da fase 1: transcreve no console e não
                # fala com a API. Nada de reportar daqui — não há orquestrador
                # do outro lado, e `cerebro` nem existe neste caminho.
                print(f'  "{NEGRITO}{transcricao.texto}{FIM}"')
                print(
                    f"{CINZA}  confiança {transcricao.confianca:.2f}"
                    f" · {duracao_segundos(audio):.1f}s de fala"
                    f" (recortado de {bruto_s:.1f}s)"
                    f" · esperou {fim_da_fala.espera_ate_falar_s:.1f}s para falar{FIM}"
                )
                print(cronometro.relatorio())
                print()

    except MicrofoneIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1
    except KeyboardInterrupt:
        print(f"\n{CINZA}{ativacoes} ativações nesta sessão.{FIM}\n")

    return 0


def calibrar(config: Config, dispositivo: int | None) -> int:
    """Mostra a pontuação do wake word ao vivo, sem limiar.

    O modelo `hey_jarvis` foi treinado com TTS em inglês. Pronúncia brasileira
    fica fora da distribuição, e o sintoma é ter que "puxar para o inglês".

    Este modo diz o tamanho do problema: se a sua pronúncia natural bate perto
    do limiar, baixar `WAKE_LIMIAR` resolve. Se nem registra, o caminho é
    treinar um modelo em pt-BR — e aí o limiar não salva nada.
    """
    try:
        detector = Detector(
            modelo=config.wake_modelo, limiar=config.wake_limiar, verificador=None
        )
    except ModeloDeWakeIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1

    print(f"\n{AMBAR}Calibração. Diga a palavra de várias formas. Ctrl+C encerra.{FIM}")
    print(f"{CINZA}Tente: pronúncia brasileira natural, depois puxada para o inglês.{FIM}")
    print(f"{CINZA}Limiar atual: {config.wake_limiar}{FIM}\n")

    picos: list[float] = []
    pico_atual = 0.0
    quadros_desde_pico = 0

    try:
        with Microfone(dispositivo) as microfone:
            for quadro in microfone.quadros():
                pontuacao = detector.pontuar(quadro)

                if pontuacao > pico_atual:
                    pico_atual = pontuacao
                    quadros_desde_pico = 0
                else:
                    quadros_desde_pico += 1

                # Fecha o pico depois de ~1s sem melhora.
                if pico_atual > 0.05 and quadros_desde_pico > 12:
                    picos.append(pico_atual)
                    passou = pico_atual >= config.wake_limiar
                    cor = "\033[32m" if passou else VERMELHO
                    marca = "ATIVA" if passou else "não ativa"
                    barra = "█" * int(pico_atual * 40)
                    print(f"  {cor}{pico_atual:.3f} {marca:>9}{FIM} {CINZA}{barra}{FIM}")
                    pico_atual = 0.0
                    quadros_desde_pico = 0
    except MicrofoneIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1
    except KeyboardInterrupt:
        pass

    if not picos:
        print(f"\n{CINZA}Nenhuma tentativa registrada.{FIM}\n")
        return 0

    return _veredito(picos, config.wake_limiar)


def _veredito(picos: list[float], limiar: float) -> int:
    """Lê a distribuição, não o máximo.

    O máximo engana: basta uma pronúncia forçada pontuar alto para parecer que
    está tudo bem, enquanto as tentativas naturais empilham logo abaixo do
    limiar. O sinal útil é o **vão** — se existe uma faixa vazia entre o que
    não era tentativa e o que era, o limiar cabe ali dentro.
    """
    ordenados = sorted(picos)
    abaixo = [p for p in ordenados if p < limiar]
    print(f"\n{NEGRITO}{len(picos)} tentativas · melhor {ordenados[-1]:.3f}"
          f" · {len(abaixo)} abaixo do limiar {limiar}{FIM}")

    if not abaixo:
        print(f"{CINZA}Tudo ativou. Nada a mudar.{FIM}\n")
        return 0

    # Maior faixa vazia na metade de baixo: é onde um limiar novo cabe sem
    # varrer junto o que não era tentativa.
    mediana = ordenados[len(ordenados) // 2]
    maior_vao, corte = 0.0, None
    for anterior, seguinte in zip(ordenados, ordenados[1:]):
        if anterior >= mediana:
            break
        vao = seguinte - anterior
        if vao > maior_vao:
            maior_vao, corte = vao, (anterior + seguinte) / 2

    quase = [p for p in abaixo if corte is not None and p >= corte]

    if corte is not None and maior_vao >= 0.08 and quase:
        sugerido = round(corte, 2)
        print(f"{AMBAR}{len(quase)} tentativas ficaram entre {min(quase):.3f} e"
              f" {max(quase):.3f} — perto, sem passar.{FIM}")
        print(f"{AMBAR}Há um vão limpo de {maior_vao:.3f} abaixo delas.{FIM}")
        print(f"\n{NEGRITO}Use WAKE_LIMIAR={sugerido}{FIM}")
        print(f"{CINZA}Depois meça o preço disso:{FIM}")
        print(f"{CINZA}  $env:WAKE_LIMIAR='{sugerido}'; "
              f"python -m voice.principal --falsos-positivos 10{FIM}\n")
    elif max(abaixo) >= limiar * 0.5:
        print(f"{VERMELHO}As tentativas fracas se misturam com o ruído — não há{FIM}")
        print(f"{VERMELHO}vão para baixar o limiar sem pagar em falso positivo.{FIM}")
        print(f"{VERMELHO}O caminho é treinar a palavra em pt-BR.{FIM}\n")
    else:
        print(f"{CINZA}As tentativas fracas parecem ruído, não pronúncia.{FIM}\n")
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


def _reportar_audio(
    cerebro: Cerebro, entrada: int | None, saida: int | None
) -> None:
    """Manda ao painel a lista de aparelhos e o que está aberto agora.

    O inventário sai daqui e não da API porque quem fala com o PortAudio é
    este processo. Duas consultas ao sistema divergiriam exatamente no momento
    em que um aparelho entra — que é o único momento em que a lista importa.

    Melhor esforço, como todo `reportar`: painel fechado não atrasa a escuta.
    """
    entradas = inventario(entrada=True)
    saidas = inventario(entrada=False)

    def nome(lista: list[dict[str, object]], indice: int | None) -> str | None:
        if indice is None:
            return None
        for item in lista:
            if item["indice"] == indice:
                return str(item["nome"])
        return None

    audio: dict[str, object] = {"entradas": entradas, "saidas": saidas}
    em_uso_entrada = nome(entradas, entrada)
    em_uso_saida = nome(saidas, saida)
    if em_uso_entrada is not None:
        audio["entradaEmUso"] = em_uso_entrada
    if em_uso_saida is not None:
        audio["saidaEmUso"] = em_uso_saida

    cerebro.reportar(tipo="audio", audio=audio)


# Acima disto o anel satura. Não é chute: o piso de ruído deste microfone fica
# em RMS 25 e o limiar do VAD em 350 (voice/CLAUDE.md); fala normal passeia
# entre 400 e 2000. Saturar em 2000 deixa o anel quase parado na fala comum.
NIVEL_MAXIMO = 1500.0

# O quadro é de 80ms. Reportar todos daria doze requisições por segundo para
# mover alguns pixels; a cada 150ms o anel ainda acompanha a voz de perto.
INTERVALO_DE_NIVEL_S = 0.15


def _reportar_nivel(
    cerebro: Cerebro, quadro: np.ndarray, ultimo: float
) -> float:
    """Manda ao painel o quanto o microfone está captando agora.

    Devolve o instante do último envio, para o chamador segurar o ritmo.

    Melhor esforço como todo `reportar`: o anel é conveniência, a captura é a
    função — e nada aqui pode atrasar o laço que lê o microfone.
    """
    agora = time.perf_counter()
    if agora - ultimo < INTERVALO_DE_NIVEL_S:
        return ultimo

    rms = float(np.sqrt(np.mean(quadro.astype(np.float32) ** 2)))
    cerebro.reportar(
        tipo="nivel", valor=round(min(1.0, rms / NIVEL_MAXIMO), 3)
    )
    return agora


def _falar(falante: Falante, sintetizador, texto: str) -> None:  # noqa: ANN001
    """Diz uma frase que não veio do LLM.

    Existe porque **um agente de voz não pode falhar em silêncio**. Quando o
    VAD não pega fala ou a transcrição volta vazia, não há resposta do modelo
    para sintetizar — e o usuário fica sem saber se ele travou, não ouviu, ou
    está pensando. No teste com voz humana isso apareceu como "ouço o bipe mas
    não ouço o Zelo": não havia defeito de áudio, havia nada a dizer.

    O texto é fixo e curto de propósito: mandar "não entendi" para um modelo de
    8B custa meio segundo e às vezes volta diferente.
    """
    for pedaco in sintetizador.sintetizar_em_pedacos(texto):
        falante.enfileirar(pedaco)
    falante.aguardar_silencio()


def _tocar_campainha(
    cerebro: Cerebro,
    falante: Falante,
    sintetizador,  # noqa: ANN001
    texto: str,
    som_do_aviso: str = "campainha",
) -> None:
    """O "dim-dom" e a frase de quem chegou à porta — aqui e nos navegadores.

    Com `som_do_aviso="sirene"`, é a sirene da zona de invasão no lugar do
    "dim-dom"; com `""`, só a frase — os avisos de pessoa e de veículo na
    câmera, que antes saíam só nas caixas do PC e o celular com o painel
    aberto ficava calado (2026-10-02).

    O mesmo áudio vai à placa da máquina e, pelo `FalanteRemoto` sem destino,
    a todo painel aberto: o celular na Tela de Início, o notebook. A campainha
    viaja junto com a fala, no mesmo fluxo, e por isso nunca sai fora de ordem
    nem por cima dela.
    """
    remoto = FalanteRemoto(cerebro, sintetizador.taxa_de_amostragem, aviso=True)
    if som_do_aviso:
        som = (
            sirene(sintetizador.taxa_de_amostragem)
            if som_do_aviso == "sirene"
            else campainha(sintetizador.taxa_de_amostragem)
        )
        falante.enfileirar(som)
        remoto.enfileirar(som)
    for pedaco in sintetizador.sintetizar_em_pedacos(texto):
        falante.enfileirar(pedaco)
        remoto.enfileirar(pedaco)
    remoto.aguardar_silencio()
    falante.aguardar_silencio()


def _responder(
    cerebro: Cerebro,
    sintetizador,  # noqa: ANN001  # SintetizadorPiper; evita import só para o tipo
    falante: Falante,
    cronometro: Cronometro,
    texto: str,
    sessao_id: str | None,
    confianca: float | None = None,
) -> Fim | None:
    """Transmite a resposta e vai sintetizando frase a frase.

    As duas medições que faltavam ao orçamento nascem aqui: `resposta` fecha no
    primeiro token, `sintese` fecha na primeira frase enfileirada. Depois
    disso, a síntese acontece enquanto a frase anterior toca e some do caminho
    crítico.

    A etapa se chama `resposta`, e não `llm`, porque desde a fase 4 nem toda
    volta passa pelo modelo: comando de dispositivo é resolvido no domínio. O
    evento de fim diz qual foi o caso, e é ele que vai para o relatório.
    """
    frases = AcumuladorDeFrases()
    cerebro.reportar(tipo="pensando")
    cronometro.iniciar("resposta")
    ouviu_token = False
    enfileirou_audio = False

    print(f"{AMBAR}  zelo> {FIM}", end="", flush=True)

    def enfileirar(frase: str) -> None:
        """Toca o primeiro pedaço sem esperar a frase inteira sintetizar.

        `sintese` fecha na **primeira amostra**, não na frase pronta — é a
        métrica que D6 orça em 300ms e que D22 mediu. Com a voz privada a
        diferença é a distância entre 151ms e a frase inteira (RTF 2,9x: uma
        fala de dois segundos levaria ~700ms).
        """
        nonlocal enfileirou_audio
        # A legenda anda com a fala de verdade: é esta mesma fronteira que
        # decide o que vai para o Piper, então a frase aparece na tela no
        # instante em que ele começa a dizê-la — sem temporizador fingindo
        # acompanhar. Sincronismo falso descola, e aí a interface mente.
        cerebro.reportar(tipo="falando", texto=frase)
        for pedaco in sintetizador.sintetizar_em_pedacos(frase):
            falante.enfileirar(pedaco)
            if not enfileirou_audio:
                cronometro.encerrar("sintese")
                enfileirou_audio = True

    desfecho: Fim | None = None

    try:
        for evento in cerebro.conversar(texto, sessao_id, confianca):
            if isinstance(evento, Pedaco):
                if not ouviu_token:
                    cronometro.encerrar("resposta")
                    cronometro.iniciar("sintese")
                    ouviu_token = True
                print(evento.texto, end="", flush=True)
                for frase in frases.alimentar(evento.texto):
                    enfileirar(frase)
            elif isinstance(evento, Erro):
                print(f"\n{VERMELHO}  {evento.mensagem}{FIM}")
                break
            elif isinstance(evento, Fim):
                desfecho = evento

        resto = frases.esvaziar()
        if resto:
            enfileirar(resto)
        print()
    except CerebroIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}")

    # Etapa que nunca fechou não pode ficar aberta: o relatório mostraria 0ms
    # e passaria a impressão de que foi instantânea.
    if not ouviu_token:
        cronometro.encerrar("resposta")
    elif not enfileirou_audio:
        cronometro.encerrar("sintese")

    if desfecho is not None:
        # A resolução e a execução são medidas pelo domínio, do outro lado.
        for nome, duracao in desfecho.etapas_ms.items():
            cronometro.registrar(nome, duracao)

    return desfecho


def dizer(config: Config, texto: str) -> int:
    """Pula o microfone: manda o texto ao cérebro e fala a resposta.

    Exercita a metade de baixo do pipeline — orquestrador, corte de frases,
    Piper e reprodução — sem depender de wake word nem de STT. É o caminho
    para depurar a voz sozinha, e para medir `llm` e `sintese` sem a variação
    que a fala humana introduz.
    """
    try:
        sintetizador = criar_sintetizador(config)
    except VozIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1

    print(f"{CINZA}voz: {sintetizador.identificador}{FIM}")
    print(f"{CINZA}orquestrador em {config.api_url}{FIM}\n")
    print(f'  "{NEGRITO}{texto}{FIM}"')

    saida, aviso = achar_saida(config.voz_saida)
    if aviso is not None:
        print(f"{AMBAR}{aviso}{FIM}")

    cronometro = Cronometro()
    try:
        with Falante(sintetizador.taxa_de_amostragem, saida) as falante:
            desfecho = _responder(Cerebro(config.api_url, token=config.api_token), sintetizador,
                                  falante, cronometro, texto, None)
            falante.aguardar_silencio()
    except AltoFalanteIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1

    if desfecho is not None:
        print(f"{CINZA}  entendido como: {desfecho.intencao}{FIM}")
    print(cronometro.relatorio())
    print()
    return 0


# Teto do que o navegador pode acumular antes de mandar. Vinte e cinco
# segundos de PCM 16kHz são 800KB — mais que isso é dedo esquecido no botão,
# não frase, e o Whisper cobraria a transcrição inteira por nada.
MAXIMO_DE_VOZ_REMOTA = TAXA_DE_AMOSTRAGEM * 25


def _turno_remoto(
    cerebro: Cerebro,
    transcritor: Transcritor,
    sintetizador,  # noqa: ANN001
    audio: np.ndarray,
    sessao_id: str | None,
    destino: str = "",
) -> Fim | None:
    """Uma volta que começou no celular — e que responde no celular.

    Roda na **thread principal**, e não na que recebe o comando: o
    sintetizador é de dono único, e duas threads sintetizando ao mesmo tempo
    intercalariam duas respostas. O laço do microfone busca o áudio pendente
    entre dois quadros, o que custa no máximo os 80ms de um quadro.

    O alto-falante é o `FalanteRemoto`: quem perguntou de lá espera ouvir de
    lá. Tocar também na máquina daria a mesma frase duas vezes, defasada pela
    viagem.

    Não há etapa de `captura` no cronômetro quando a escuta abriu pelo botão:
    não houve palavra de ativação para cronometrar. Medir o dedo como se fosse
    wake word poluiria o relatório de D6 com um número de outro significado.
    """
    falante = FalanteRemoto(
        cerebro, sintetizador.taxa_de_amostragem, destino=destino
    )
    cronometro = Cronometro()
    duracao = duracao_segundos(audio)

    print(f"{AMBAR}● CELULAR{FIM}  {CINZA}({duracao:.1f}s){FIM}")

    cronometro.iniciar("transcricao")
    cerebro.reportar(tipo="transcrevendo")
    transcricao = transcritor.transcrever(audio)
    cronometro.encerrar("transcricao")

    if transcricao.vazia:
        print(f"{CINZA}  nada foi dito{FIM}\n")
        cerebro.reportar(tipo="silencio")
        _falar(falante, sintetizador, "Não ouvi nada, senhor.")
        cerebro.reportar(tipo="ocioso")
        return None

    cerebro.reportar(
        tipo="transcrito",
        texto=transcricao.texto,
        confianca=round(max(0.0, min(1.0, float(transcricao.confianca))), 3),
    )
    print(f'  "{NEGRITO}{transcricao.texto}{FIM}"')

    desfecho = _responder(
        cerebro,
        sintetizador,
        falante,
        cronometro,
        transcricao.texto,
        sessao_id,
        transcricao.confianca,
    )
    falante.aguardar_silencio()
    # O painel volta ao repouso agora, e não daqui a quinze segundos.
    # `aguardar_silencio` do `FalanteRemoto` não espera o navegador terminar de
    # tocar — quem sabe quanto áudio ainda falta é o navegador, e é lá que a
    # espera acontece.
    cerebro.reportar(tipo="ocioso")
    if desfecho is not None:
        print(f"{CINZA}  entendido como: {desfecho.intencao}{FIM}")
    print(cronometro.relatorio())
    print()
    return desfecho


def conversar_por_voz(config: Config, dispositivo: int | None) -> int:
    """O laço completo da fase 3: escuta, pensa e responde falando."""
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

        inicio_tts = time.perf_counter()
        sintetizador = criar_sintetizador(config)
        carga_tts = (time.perf_counter() - inicio_tts) * 1_000
        print(
            f"{CINZA}voz carregada: {sintetizador.identificador}"
            f" ({carga_tts:.0f}ms).{FIM}"
        )
        if config.voz_entrada:
            print(f"{CINZA}entrada: {config.voz_entrada}{FIM}")
        if config.voz_saida:
            print(f"{CINZA}saída:   {config.voz_saida}{FIM}")
    except (
        ModeloDeWakeIndisponivel,
        ModeloDeSttIndisponivel,
        VozIndisponivel,
    ) as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1

    cerebro = Cerebro(config.api_url, token=config.api_token)

    # A escolha do painel, quando existe, ganha do `.env`: quem acabou de
    # clicar espera que valha agora. `None` é "o painel nunca escolheu";
    # string vazia é "siga o padrão do Windows", que também é uma escolha.
    escolha_do_painel: dict[str, str | None] = {"entrada": None, "saida": None}

    def observar() -> object:
        """O que a vigia compara a cada volta.

        Duas fontes, uma reação: aparelho entrando ou saindo no Windows, e
        escolha nova vinda do painel. As duas terminam em "reabra os streams",
        então vigiar em duas threads seria duplicar o mecanismo por nada.

        A consulta ao painel é um GET local de dois em dois segundos. O caminho
        painel → pipeline não existia, e este é o menor que resolve — abrir um
        WebSocket no processo Python traria dependência e lógica de reconexão
        para receber duas strings.
        """
        remota = cerebro.escolha_de_audio()
        if remota is not None:
            escolha_do_painel.update(remota)
        return (
            contar_dispositivos(),
            escolha_do_painel["entrada"],
            escolha_do_painel["saida"],
        )

    def alvo(lado: str) -> str | None:
        escolhido = escolha_do_painel[lado]
        if escolhido is not None:
            return escolhido or None
        return config.voz_entrada if lado == "entrada" else config.voz_saida

    vigia = VigiaDeDispositivos(assinatura=observar)
    observar()

    # Dispositivo configurado que sumiu vira aviso, não fim de execução: trocar
    # a caixa pelo fone é rotina, e derrubar o pipeline por isso já custou uma
    # sessão inteira. Quem some cai no padrão do Windows.
    saida, aviso_de_saida = achar_saida(alvo("saida"))
    if aviso_de_saida is not None:
        print(f"{AMBAR}{aviso_de_saida}{FIM}")

    # `--dispositivo` ganha de tudo: é a forma de testar outro microfone sem
    # editar configuração, igual a variável de shell vencer o arquivo.
    if dispositivo is not None:
        entrada = dispositivo
    else:
        entrada, aviso_de_entrada = achar_entrada(alvo("entrada"))
        if aviso_de_entrada is not None:
            print(f"{AMBAR}{aviso_de_entrada}{FIM}")

    fim_da_fala = DetectorDeFim()
    sessao_id: str | None = None
    ativacoes = 0

    # O painel exibe a voz *realmente* carregada ao lado da declarada em
    # VOICE_PROFILE (D8). Quem sabe qual foi é este processo, não a API.
    cerebro.reportar(tipo="pronto", voz=sintetizador.identificador)

    print(f"{CINZA}orquestrador em {config.api_url}{FIM}")
    print(f'\n{AMBAR}Diga "{frase_de_ativacao(config.wake_modelo)}". Ctrl+C encerra.{FIM}\n')

    # Sintetizada uma vez, no boot: a saudação é sempre a mesma frase, e pagar
    # 200ms de Piper a cada ativação seria latência gratuita bem no momento em
    # que o usuário está esperando.
    saudacao = sintetizador.sintetizar(SAUDACAO)

    # O alto-falante em uso, para o botão vermelho do painel alcançar.
    #
    # Numa caixa mutável porque ele é recriado a cada reabertura de áudio: uma
    # referência capturada apontaria para o `Falante` de antes de o fone
    # entrar, e calar o errado é o mesmo que não calar.
    em_uso: dict[str, Falante | None] = {"falante": None}

    # O ditado está ligado?
    #
    # Enquanto estiver, este pipeline captura **sem esperar "ei zelo"**:
    # ditar exigindo a palavra de ativação antes de cada frase é mais lento que
    # escrever à mão, e foi a primeira coisa que o uso mostrou. Quem sabe que
    # ligou é a API, que resolve a intenção; quem tem o microfone é este
    # processo. O aviso chega pelo canal de comandos.
    ditando: dict[str, bool] = {"ligado": False}

    # A fala vinda dos satélites, esperando o laço do microfone pegá-la.
    #
    # Carrega a **origem** junto: com dois cômodos escutando, saber o que foi
    # dito não basta — a resposta precisa voltar ao aparelho que perguntou.
    #
    # Tamanho 1 e não ilimitado: se uma volta ainda está sendo respondida, a
    # próxima frase espera; a terceira é descartada com aviso. Fila crescendo
    # aqui viraria o agente respondendo perguntas de dois minutos atrás.
    voz_remota: queue.Queue[tuple[str, np.ndarray]] = queue.Queue(maxsize=1)

    # Frases que a API manda dizer sem ninguém ter perguntado — o aviso da
    # câmera. Esperam o laço do microfone pelo mesmo motivo da fala remota:
    # quem é dono do alto-falante é ele, e falar por cima de uma resposta em
    # andamento embaralharia as duas. Aviso atrasado demais já não é aviso, e
    # campainha nova substitui a que ainda não tocou (`voice/avisos.py`).
    #
    # Com a campainha, o aviso toca o "dim-dom" antes e sai também em todo
    # navegador com o painel aberto — o celular e o outro computador. Com a
    # sirene, o mesmo caminho, com a sirene da zona de invasão.
    avisos = FilaDeAvisos()

    # Um estado por satélite (fase 9).
    #
    # Tudo abaixo é tocado **só** pela thread que recebe os comandos. O que
    # cruza para a thread principal é o array pronto, pela fila acima.
    #
    # Cada satélite tem o **próprio detector**, e não uma instância
    # compartilhada: o openWakeWord guarda estado entre quadros, e intercalar o
    # áudio da cozinha com o do quarto na mesma instância misturaria as duas
    # salas — o "ei" de uma e o "zelo" da outra virariam uma ativação que
    # ninguém fez. Nasce sob demanda porque carregar os três modelos custa
    # cerca de um segundo, e nem todo aparelho aberto usa a escuta contínua.
    satelites: dict[str, dict[str, object]] = {}

    # Teto de satélites simultâneos.
    #
    # Cada um segura um detector na memória, e a API avisa quando um socket
    # fecha — mas aba fechada de repente numa rede que caiu pode não avisar. O
    # teto é a rede embaixo disso: o mais antigo sai para o novo entrar.
    MAXIMO_DE_SATELITES = 6

    def _satelite(origem: str) -> dict[str, object]:
        estado = satelites.get(origem)
        if estado is not None:
            return estado

        if len(satelites) >= MAXIMO_DE_SATELITES:
            velho = next(iter(satelites))
            del satelites[velho]
            print(f"{CINZA}satélite antigo descartado ({velho[:8]}){FIM}")

        estado = {
            "nome": "",
            "continuo": False,
            "capturando": False,
            "detector": None,
            "fim": DetectorDeFim(),
            # O navegador manda blocos de 4096 amostras; o wake word consome
            # quadros de 1280. A sobra de um bloco abre o próximo.
            "sobra": np.zeros(0, dtype=np.int16),
            "trechos": [],
        }
        satelites[origem] = estado
        return estado

    def _rotulo(estado: dict[str, object]) -> str:
        nome = str(estado["nome"])
        return nome if nome else "celular"

    def _quadros_remotos(
        estado: dict[str, object], bloco: np.ndarray
    ) -> list[np.ndarray]:
        """Reparte o que veio do navegador em quadros do tamanho do detector."""
        junto = np.concatenate([estado["sobra"], bloco])
        inteiros = len(junto) // AMOSTRAS_POR_QUADRO
        corte = inteiros * AMOSTRAS_POR_QUADRO
        estado["sobra"] = junto[corte:]
        return [
            junto[i : i + AMOSTRAS_POR_QUADRO]
            for i in range(0, corte, AMOSTRAS_POR_QUADRO)
        ]

    def _entregar_voz(origem: str, estado: dict[str, object], audio: np.ndarray) -> None:
        if len(audio) > MAXIMO_DE_VOZ_REMOTA:
            audio = audio[-MAXIMO_DE_VOZ_REMOTA:]
            print(f"{AMBAR}  {_rotulo(estado)}: cortado nos últimos 25s{FIM}")
        try:
            voz_remota.put_nowait((origem, audio))
        except queue.Full:
            print(f"{AMBAR}  {_rotulo(estado)}: ainda respondendo à anterior{FIM}")

    def _garantir_detector(estado: dict[str, object]) -> bool:
        """Carrega o wake word deste satélite na primeira vez que for preciso.

        Devolve se há detector utilizável. Falhar aqui é falta de memória — o
        modelo local já carregou no boot — e vira aviso, não queda: o aparelho
        continua servindo pelo botão, e degradar é melhor que derrubar o
        pipeline inteiro.
        """
        if estado["detector"] is not None:
            return True
        try:
            estado["detector"] = Detector(
                modelo=config.wake_modelo,
                limiar=config.wake_limiar,
                verificador=config.wake_verificador,
            )
        except ModeloDeWakeIndisponivel as erro:
            estado["continuo"] = False
            print(f"{VERMELHO}  {_rotulo(estado)} sem wake word: {erro}{FIM}")
            return False
        return True

    def _escutar_continuo(
        origem: str, estado: dict[str, object], bloco: np.ndarray
    ) -> None:
        """O "ei zelo" dito no satélite, medido pelo detector daqui.

        É o mesmo modelo, com o mesmo `WAKE_LIMIAR` calibrado nesta voz (0,33,
        ver `voice/CLAUDE.md`). Rodar um detector dentro do navegador
        significaria `onnxruntime-web` e três modelos por cima de uma bateria
        de celular — mais peso para um resultado pior que o que já existe e já
        foi ajustado.
        """
        detector_remoto = estado["detector"]
        if detector_remoto is None:
            return

        for quadro in _quadros_remotos(estado, bloco):
            if not estado["capturando"]:
                if ditando["ligado"]:
                    # Ditando pelo satélite: quem abre é a voz, como no laço
                    # local. Sem isto, ditar do celular exigiria "ei zelo"
                    # antes de cada frase.
                    energia = float(
                        np.sqrt(np.mean(quadro.astype(np.float32) ** 2))
                    )
                    if energia < estado["fim"].limiar_rms:
                        continue
                    estado["capturando"] = True
                    estado["trechos"] = [quadro]
                    estado["fim"].reiniciar()
                    cerebro.reportar(tipo="ouvindo")
                    print(f"{AMBAR}● {_rotulo(estado).upper()} DITANDO{FIM}")
                    continue

                ativacao = detector_remoto.alimentar(quadro)
                if ativacao is None:
                    continue
                estado["capturando"] = True
                estado["trechos"] = []
                estado["fim"].reiniciar()
                confianca = round(float(ativacao.confianca), 3)
                cerebro.reportar(tipo="ouvindo", confianca=confianca)
                print(
                    f"{AMBAR}● {_rotulo(estado).upper()} ATIVADO{FIM}"
                    f"  {CINZA}({confianca:.2f}){FIM}"
                )

                # A saudação sai no satélite que chamou, como sai na máquina.
                #
                # Sem retorno sonoro a pessoa repete "ei zelo" achando que
                # não pegou — foi o que motivou trocar o bipe por uma frase.
                # Aqui vale ainda mais: no celular não há nem o LED do
                # microfone da máquina para olhar.
                #
                # Manda o array já sintetizado no boot, e não chama o
                # sintetizador: esta linha roda na thread que recebe comandos,
                # e o sintetizador é da thread principal. Só o `FalanteRemoto`
                # entra aqui, e ele apenas converte e reporta.
                #
                # De quebra, o navegador cala o microfone enquanto a saudação
                # toca — que é exatamente o que impede o aparelho de escutar a
                # si mesmo.
                saudar = FalanteRemoto(
                    cerebro, sintetizador.taxa_de_amostragem, destino=origem
                )
                saudar.enfileirar(saudacao)
                saudar.aguardar_silencio()
                continue

            estado["trechos"].append(quadro)
            if estado["fim"].alimentar(quadro):
                estado["capturando"] = False
                if estado["fim"].houve_fala:
                    _entregar_voz(
                        origem, estado, estado["fim"].recortar(estado["trechos"])
                    )
                else:
                    # Ativou e ninguém falou. Silêncio é resposta legítima aqui
                    # — foi falso positivo — e mandar isso ao Whisper custaria
                    # uma transcrição vazia e um "não ouvi nada" que ninguém
                    # pediu, no meio da sala.
                    print(f"{CINZA}  {_rotulo(estado)}: ativou e ninguém falou{FIM}")
                estado["trechos"] = []

    def atender_ordem(ordem: dict[str, object]) -> None:
        """Ordens do painel: calar, e os microfones dos satélites."""
        tipo = ordem.get("tipo")

        if tipo == "escuta.ditando":
            ditando["ligado"] = bool(ordem.get("ligado"))
            estado = "sem wake word" if ditando["ligado"] else "com wake word"
            print(f"{CINZA}ditado: escutando {estado}{FIM}")
            return

        if tipo == "falar":
            texto = str(ordem.get("texto", "")).strip()
            if texto:
                som = (
                    "sirene"
                    if ordem.get("sirene")
                    else "campainha"
                    if ordem.get("campainha")
                    else ""
                )
                avisos.por(texto, som, time.monotonic())
            return

        if tipo == "calar":
            falante = em_uso["falante"]
            if falante is None:
                return
            blocos = falante.calar()
            cerebro.reportar(tipo="calou", blocos=blocos)
            print(f"{AMBAR}calado pelo painel ({blocos} blocos descartados){FIM}")
            return

        origem = str(ordem.get("origem", ""))

        if tipo == "ouvir.fechar":
            # A aba fechou. Solta o detector junto — segurar um modelo na
            # memória para um cômodo que não existe mais é o tipo de vazamento
            # que só aparece depois de um dia ligado.
            if satelites.pop(origem, None) is not None:
                print(f"{CINZA}satélite saiu ({origem[:8]}){FIM}")
            return

        if tipo == "ouvir.abrir":
            estado = _satelite(origem)
            estado["nome"] = str(ordem.get("nome", "") or "")
            estado["continuo"] = bool(ordem.get("continuo"))
            estado["capturando"] = False
            estado["trechos"] = []
            estado["sobra"] = np.zeros(0, dtype=np.int16)

            if estado["continuo"] and not _garantir_detector(estado):
                return

            modo = "ei zelo" if estado["continuo"] else "botão"
            print(f"{CINZA}{_rotulo(estado)} escutando ({modo}){FIM}")
            return

        if tipo == "ouvir.trecho":
            pcm = ordem.get("pcm")
            if not isinstance(pcm, str):
                return
            try:
                bruto = base64.b64decode(pcm, validate=True)
            except binascii.Error:
                # Quadro corrompido não derruba a captura em andamento: o
                # navegador segue mandando, e perder 100ms de áudio é melhor
                # que perder a frase.
                return

            estado = _satelite(origem)

            # **Quem manda é o pedaço, não a memória daqui.**
            #
            # O modo vinha só do `ouvir.abrir`, e vivia só deste lado: bastava
            # o socket cair e voltar para os dois discordarem, sem nada que os
            # reconciliasse — o navegador mandando áudio contínuo e o pipeline
            # achando que era o botão. O "ei zelo" morria até alguém
            # recarregar a página, e só o botão continuava funcionando, porque
            # o botão é justamente o modo em que o pipeline tinha ficado preso.
            continuo = bool(ordem.get("continuo", estado["continuo"]))
            if continuo != estado["continuo"]:
                # Trocou de modo no meio: o que estava acumulado pertence ao
                # modo antigo e não vale mais.
                estado["continuo"] = continuo
                estado["capturando"] = False
                estado["trechos"] = []
                estado["sobra"] = np.zeros(0, dtype=np.int16)
                if continuo:
                    _garantir_detector(estado)

            bloco = np.frombuffer(bruto, dtype="<i2")
            if estado["continuo"]:
                _escutar_continuo(origem, estado, bloco)
            else:
                estado["trechos"].append(bloco)
            return

        if tipo == "ouvir.fim":
            estado = _satelite(origem)
            juntos = estado["trechos"]
            estado["trechos"] = []
            estado["sobra"] = np.zeros(0, dtype=np.int16)
            capturava = estado["capturando"]
            estado["capturando"] = False
            continuo = estado["continuo"]
            estado["continuo"] = False

            # No modo contínuo, `ouvir.fim` é "fechei o microfone", não
            # "transcreva". O que estava sendo capturado só vale se o wake word
            # já tinha disparado.
            if continuo and not capturava:
                print(f"{CINZA}{_rotulo(estado)} parou de escutar{FIM}")
                return
            if not juntos:
                return
            _entregar_voz(origem, estado, np.concatenate(juntos))

    cerebro.ao_comando = atender_ordem

    def escutar(entrada: int | None, saida: int | None) -> None:
        """Escuta até alguém mexer nos dispositivos de áudio.

        Volta quando a vigia acusa mudança — aparelho conectado, desconectado,
        ou escolha nova vinda do painel. Quem reabre os streams é o laço de
        fora; aqui só se sai.
        """
        nonlocal sessao_id, ativacoes

        with (
            Microfone(entrada) as microfone,
            Falante(
                sintetizador.taxa_de_amostragem,
                saida,
                # O Core reage à voz DELE também, não só à sua: o mesmo evento
                # de nível serve para os dois lados, porque a pergunta é a
                # mesma — quanta energia sonora está passando agora.
                ao_nivel=lambda valor: cerebro.reportar(
                    tipo="nivel", valor=round(valor, 3)
                ),
            ) as falante,
        ):
            em_uso["falante"] = falante
            _reportar_audio(cerebro, entrada, saida)
            # Sem isto, desconectar o aparelho deixaria `next(quadros)`
            # bloqueado para sempre: o stream morto não entrega mais nada.
            vigia.ao_mudar = microfone.despertar
            quadros = microfone.quadros()
            while True:
                quadro = next(quadros)
                if vigia.mudou.is_set():
                    return

                # Entre um quadro e outro, e não numa thread própria: quem é
                # dono do alto-falante é este laço. Ver `_turno_remoto`.
                try:
                    de_onde, do_celular = voz_remota.get_nowait()
                except queue.Empty:
                    pass
                else:
                    desfecho = _turno_remoto(
                        cerebro,
                        transcritor,
                        sintetizador,
                        do_celular,
                        sessao_id,
                        de_onde,
                    )
                    if desfecho is not None:
                        sessao_id = desfecho.sessao_id
                    # Nada de `descartar_acumulado` aqui: a resposta saiu no
                    # celular, e o microfone da máquina não ouviu eco nenhum.
                    # Jogar fora o acumulado engoliria um "ei zelo" dito
                    # nesta sala enquanto o telefone respondia.
                    continue

                aviso = avisos.tirar(time.monotonic())
                if aviso is not None:
                    rotulo = {"campainha": "CAMPAINHA", "sirene": "INVASÃO"}.get(
                        aviso.som, "AVISO"
                    )
                    print(f"{AMBAR}● {rotulo}{FIM}  {aviso.texto}")
                    # Todo aviso sai aqui e em todo painel aberto (o celular),
                    # com ou sem campainha antes.
                    _tocar_campainha(
                        cerebro, falante, sintetizador, aviso.texto, aviso.som
                    )
                    # A própria fala volta pela caixa: sem descartar, o "senhor"
                    # do aviso chegaria ao detector de wake word.
                    microfone.descartar_acumulado()
                    continue

                ativacao = detector.alimentar(quadro)
                if ativacao is None:
                    continue

                ativacoes += 1
                cronometro = Cronometro()
                cronometro.iniciar("captura")

                # A saudação primeiro, antes de qualquer I/O: é a única coisa
                # aqui que o usuário percebe, e é ela que evita ele repetir
                # "ei zelo" achando que não pegou.
                if ativacao is not None:
                    falante.enfileirar(saudacao)
                    print(
                        f"{AMBAR}● ESCUTANDO{FIM}"
                        f"  {CINZA}({ativacao.confianca:.2f}){FIM}"
                    )
                else:
                    # Sem saudação no ditado: uma frase falada entre cada frase
                    # ditada transformaria a transcrição num diálogo.
                    print(f"{AMBAR}● DITANDO{FIM}")
                cronometro.encerrar("captura")

                # Espera a saudação terminar e joga fora o que o microfone
                # capturou enquanto ela tocava.
                #
                # A premissa de fone fechado do voice/CLAUDE.md não vale mais:
                # com a saída numa caixa Bluetooth, a própria fala do agente
                # volta pelo mic. Sem isto o VAD dispara na voz dele, a captura
                # fecha antes de o usuário falar, e o Whisper transcreve o
                # Zelo cumprimentando a si mesmo.
                falante.aguardar_silencio()
                microfone.descartar_acumulado()

                # Antes da captura, não depois: o valor deste evento é acender
                # o indicador no momento em que ele te ouviu.
                #
                # Sem confiança no ditado: não houve palavra de ativação para
                # pontuar, e inventar 1.0 seria afirmar uma certeza que ninguém
                # mediu — o painel exibe esse número.
                if ativacao is None:
                    cerebro.reportar(tipo="ouvindo")
                else:
                    cerebro.reportar(
                        tipo="ouvindo",
                        confianca=round(float(ativacao.confianca), 3),
                    )

                # Eco não deve custar um "ei zelo" novo: se o que voltou foi
                # a própria fala do agente, ele descarta e **continua ouvindo**
                # a mesma ativação. O teto de tentativas existe para o caso de
                # a caixa estar tão alta que todo silêncio vire eco — aí para,
                # em vez de girar para sempre.
                transcricao = None
                audio = None
                for tentativa in range(3):
                    fim_da_fala.reiniciar()
                    capturado: list[np.ndarray] = []
                    ultimo_nivel = 0.0
                    for quadro_de_fala in quadros:
                        capturado.append(quadro_de_fala)
                        ultimo_nivel = _reportar_nivel(
                            cerebro, quadro_de_fala, ultimo_nivel
                        )
                        if fim_da_fala.alimentar(quadro_de_fala):
                            break

                    if not fim_da_fala.houve_fala:
                        break

                    audio = fim_da_fala.recortar(capturado)
                    cronometro.iniciar("transcricao")
                    if tentativa == 0:
                        cerebro.reportar(tipo="transcrevendo")
                    candidata = transcritor.transcrever(audio)
                    cronometro.encerrar("transcricao")

                    if candidata.vazia:
                        break

                    if eh_eco(candidata.texto):
                        print(
                            f"{CINZA}  eco ignorado: \"{candidata.texto}\""
                            f" — seguindo à escuta{FIM}"
                        )
                        microfone.descartar_acumulado()
                        continue

                    transcricao = candidata
                    break

                if transcricao is None or audio is None:
                    print(f"{CINZA}  nada foi dito{FIM}\n")
                    cerebro.reportar(tipo="silencio")
                    # Calado no ditado. Um "não ouvi nada, senhor" a cada
                    # respiração entre frases tornaria o modo insuportável — e
                    # aqui o silêncio é o caso comum, não o excepcional.
                    if not ditando["ligado"]:
                        _falar(falante, sintetizador, "Não ouvi nada, senhor.")
                    cerebro.reportar(tipo="ocioso")
                    microfone.descartar_acumulado()
                    continue

                # A tela mostra o que ele ouviu antes de a resposta existir:
                # é o que transforma a espera em progresso, e o que deixa
                # "entendeu errado" aparecer antes de a lâmpada se mexer.
                cerebro.reportar(
                    tipo="transcrito",
                    texto=transcricao.texto,
                    confianca=round(
                        max(0.0, min(1.0, float(transcricao.confianca))), 3
                    ),
                )
                print(f'  "{NEGRITO}{transcricao.texto}{FIM}"')
                # A espera até falar não entra em `captura`: o alvo de 200ms de
                # D6 é "wake word → início da captura", e somar o tempo em que
                # o agente aguarda o usuário deixaria a etapa sempre vermelha
                # por um motivo que não é lentidão do sistema.
                print(
                    f"{CINZA}  confiança {transcricao.confianca:.2f}"
                    f" · {duracao_segundos(audio):.1f}s de fala"
                    f" · esperou {fim_da_fala.espera_ate_falar_s:.1f}s para falar{FIM}"
                )

                desfecho = _responder(
                    cerebro,
                    sintetizador,
                    falante,
                    cronometro,
                    transcricao.texto,
                    sessao_id,
                    transcricao.confianca,
                )
                if desfecho is not None:
                    sessao_id = desfecho.sessao_id

                # Só volta a escutar depois de calar: o wake word não deve
                # concorrer com a própria resposta ainda tocando.
                falante.aguardar_silencio()
                # Aqui o alto-falante já esvaziou de verdade — `aguardar_silencio`
                # do `Falante` local espera a fila drenar. O painel pode voltar
                # ao repouso sem margem.
                cerebro.reportar(tipo="ocioso")
                microfone.descartar_acumulado()

                if desfecho is not None:
                    print(f"{CINZA}  entendido como: {desfecho.intencao}{FIM}")
                print(cronometro.relatorio())
                print()

    # A máquina reporta de segundo em segundo, numa thread só dela: a leitura
    # da GPU custa ~60ms, mais que o orçamento inteiro da primeira amostra.
    with vigia, MonitorDaMaquina(
        lambda medidas: cerebro.reportar(tipo="maquina", **medidas)
    ):
        while True:
            try:
                escutar(entrada, saida)
            except (MicrofoneIndisponivel, AltoFalanteIndisponivel) as erro:
                print(f"\n{VERMELHO}{erro}{FIM}\n")
                return 1
            except KeyboardInterrupt:
                print(f"\n{CINZA}{ativacoes} ativações nesta sessão.{FIM}\n")
                return 0

            vigia.reconhecer()
            # Os streams já fecharam: é a única janela em que dá para
            # reinicializar o PortAudio sem invalidar ponteiro de stream vivo.
            # Sem isto, reabrir olharia a mesma lista de quando o processo
            # subiu, e o fone recém-conectado continuaria não existindo.
            reinicializar_portaudio()

            saida, aviso_de_saida = achar_saida(alvo("saida"))
            if aviso_de_saida is not None:
                print(f"{AMBAR}{aviso_de_saida}{FIM}")
            if dispositivo is None:
                entrada, aviso_de_entrada = achar_entrada(alvo("entrada"))
                if aviso_de_entrada is not None:
                    print(f"{AMBAR}{aviso_de_entrada}{FIM}")

            print(f"{CINZA}áudio mudou — reabrindo os dispositivos.{FIM}")


def so_avisos(config: Config) -> int:
    """Perfil `baixo`: o Zelo **só fala** — avisos da câmera, campainha e sirene.

    Sem microfone, wake word nem Whisper: o cliente de i3 sem placa não paga
    por escuta que não usa (`docs/teste-performance.md`). O caminho dos avisos
    é o mesmo do laço completo — a `FilaDeAvisos` e o `_tocar_campainha`, que
    falam aqui e em todo painel aberto —, só que sem o microfone marcando o
    ritmo: a fila é olhada vinte vezes por segundo.
    """
    try:
        sintetizador = criar_sintetizador(config)
    except VozIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1
    print(f"{CINZA}voz carregada: {sintetizador.identificador}{FIM}")

    cerebro = Cerebro(config.api_url, token=config.api_token)
    avisos = FilaDeAvisos()
    em_uso: dict[str, Falante | None] = {"falante": None}
    avisado = {"escuta": False}

    def atender_ordem(ordem: dict[str, object]) -> None:
        tipo = ordem.get("tipo")
        if tipo == "falar":
            texto = str(ordem.get("texto", "")).strip()
            if texto:
                som = (
                    "sirene"
                    if ordem.get("sirene")
                    else "campainha"
                    if ordem.get("campainha")
                    else ""
                )
                avisos.por(texto, som, time.monotonic())
            return
        if tipo == "calar":
            falante = em_uso["falante"]
            if falante is not None:
                cerebro.reportar(tipo="calou", blocos=falante.calar())
            return
        if str(tipo).startswith("ouvir.") and not avisado["escuta"]:
            # O microfone de um celular chegando: neste perfil não há quem
            # transcreva. Uma linha só, para não encher o terminal.
            avisado["escuta"] = True
            print(f"{AMBAR}perfil sem escuta: o áudio dos painéis é ignorado{FIM}")

    cerebro.ao_comando = atender_ordem

    # A escolha do painel ganha do `.env`, como no laço completo: `None` é "o
    # painel nunca escolheu"; string vazia é "siga o padrão do Windows".
    escolha_do_painel: dict[str, str | None] = {"saida": None}

    def observar() -> object:
        """O que a vigia compara: os aparelhos do Windows e a saída do painel."""
        remota = cerebro.escolha_de_audio()
        if remota is not None and "saida" in remota:
            escolha_do_painel["saida"] = remota["saida"]
        return contar_dispositivos(), escolha_do_painel["saida"]

    def alvo() -> str | None:
        escolhido = escolha_do_painel["saida"]
        if escolhido is not None:
            return escolhido or None
        return config.voz_saida

    vigia = VigiaDeDispositivos(assinatura=observar)
    observar()

    saida, aviso_de_saida = achar_saida(alvo())
    if aviso_de_saida is not None:
        print(f"{AMBAR}{aviso_de_saida}{FIM}")

    cerebro.reportar(tipo="pronto", voz=sintetizador.identificador)
    print(f"\n{AMBAR}Perfil sem escuta: o Zelo só fala os avisos. Ctrl+C encerra.{FIM}\n")

    def falar_avisos(saida: int | None) -> None:
        """Fala os avisos até alguém mexer nos dispositivos de áudio."""
        with Falante(sintetizador.taxa_de_amostragem, saida) as falante:
            em_uso["falante"] = falante
            # Só o laço com escuta reportava, e neste perfil a camada de áudio
            # do painel ficava em "o pipeline de voz não reportou os
            # dispositivos" (2026-10-06). Sem microfone aberto: `None`.
            _reportar_audio(cerebro, None, saida)
            while not vigia.mudou.is_set():
                aviso = avisos.tirar(time.monotonic())
                if aviso is None:
                    time.sleep(0.05)
                    continue
                rotulo = {"campainha": "CAMPAINHA", "sirene": "INVASÃO"}.get(aviso.som, "AVISO")
                print(f"{AMBAR}● {rotulo}{FIM}  {aviso.texto}")
                _tocar_campainha(cerebro, falante, sintetizador, aviso.texto, aviso.som)
        em_uso["falante"] = None

    try:
        with vigia, MonitorDaMaquina(
            lambda medidas: cerebro.reportar(tipo="maquina", **medidas)
        ):
            while True:
                falar_avisos(saida)

                vigia.reconhecer()
                # O alto-falante já fechou: a única janela para o PortAudio
                # reler a lista sem invalidar um stream vivo.
                reinicializar_portaudio()
                saida, aviso_de_saida = achar_saida(alvo())
                if aviso_de_saida is not None:
                    print(f"{AMBAR}{aviso_de_saida}{FIM}")
                print(f"{CINZA}áudio mudou — reabrindo o alto-falante.{FIM}")
    except AltoFalanteIndisponivel as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 1
    except KeyboardInterrupt:
        return 0


def _prender_nucleos(nucleos: int) -> None:
    """A emulação de um i3/i5 pelo painel: o pipeline fica nos primeiros núcleos."""
    if nucleos <= 0:
        return
    try:
        import psutil

        psutil.Process().cpu_affinity(list(range(nucleos)))
        print(f"{CINZA}preso a {nucleos} processadores lógicos (emulação){FIM}")
    except Exception as erro:  # noqa: BLE001 — sem psutil, sem emulação de núcleos
        print(f"{AMBAR}não consegui limitar os núcleos: {erro}{FIM}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Pipeline de voz — fase 3")
    parser.add_argument("--dispositivo", type=int, default=None,
                        help="índice do microfone (veja: python -m voice.audio.listar)")
    parser.add_argument("--so-ouvir", action="store_true",
                        help="transcreve no console sem chamar o cérebro (fase 1)")
    parser.add_argument("--dizer", metavar="TEXTO", default=None,
                        help="pula o microfone: manda o texto e fala a resposta")
    parser.add_argument("--falsos-positivos", type=float, nargs="?", const=10.0,
                        metavar="MINUTOS", help="mede falsos positivos do wake word")
    parser.add_argument("--calibrar", action="store_true",
                        help="mostra a pontuação do wake word ao vivo, sem limiar")
    args = parser.parse_args(argv)

    try:
        config = carregar()
    except PerfilDeVozInvalido as erro:
        print(f"\n{VERMELHO}{erro}{FIM}\n")
        return 2

    _banner(config)

    if args.calibrar:
        return calibrar(config, args.dispositivo)
    if args.falsos_positivos is not None:
        return medir_falsos_positivos(config, args.dispositivo, args.falsos_positivos)
    if args.dizer is not None:
        return dizer(config, args.dizer)

    # Daqui para baixo o processo escuta o microfone, e dois ouvintes fazem o
    # agente responder em dobro. Os modos acima não escutam e podem conviver.
    if not travar_instancia():
        print(f"\n{VERMELHO}Já existe um pipeline de voz rodando.{FIM}")
        print(f"{CINZA}Dois pipelines ouvem o mesmo wake word e os dois{FIM}")
        print(f"{CINZA}respondem — o agente fala em dobro. Encerre o outro.{FIM}\n")
        return 1

    _prender_nucleos(config.nucleos)
    if args.so_ouvir:
        return escutar(config, args.dispositivo)
    if not config.escuta:
        return so_avisos(config)
    return conversar_por_voz(config, args.dispositivo)


if __name__ == "__main__":
    sys.exit(main())
