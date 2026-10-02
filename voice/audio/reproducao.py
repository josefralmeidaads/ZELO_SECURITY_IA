"""Reprodução do áudio sintetizado, numa thread própria.

Por que thread e fila: enquanto a primeira frase toca, a segunda está sendo
sintetizada. Sem isso, cada frase pagaria a síntese da seguinte em silêncio, e
a resposta sairia picotada — o efeito de "agente travado" que
docs/planejamento.md §5 manda evitar.
"""

from __future__ import annotations

import queue
import re
import threading
import time
from collections.abc import Callable
from types import TracebackType

import numpy as np

# Acima disto o Core satura. O Piper entrega int16 com picos perto do máximo,
# e saturar no máximo real deixaria a bolha quase parada na fala normal.
NIVEL_MAXIMO_DA_FALA = 9000.0

# Mesmo compasso do nível do microfone: mais que isso é evento demais para
# mover os mesmos pixels.
INTERVALO_DE_NIVEL_S = 0.12

# Folga além da latência do stream, para o jitter do Bluetooth.
#
# Não é chute: a latência reportada pelo dispositivo é o valor nominal, e a
# conexão sem fio varia em torno dele. Errar para menos devolve o eco; errar
# para mais só atrasa a escuta em alguns milissegundos.
MARGEM_DE_ECO_S = 0.15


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


def campainha(taxa_de_amostragem: int, volume: float = 0.35) -> np.ndarray:
    """O "dim-dom" de campainha de porta, antes do aviso de quem chegou.

    Sintetizado aqui, e não lido de um arquivo: sai na taxa do sintetizador
    carregado (22050 no Piper, 24000 no XTTS), e é o mesmo som no PC e em todo
    navegador, porque viaja junto com a fala.

    Duas notas, mi e dó (a terça maior das campainhas de dois tons), cada uma
    com o segundo e o terceiro harmônicos e um decaimento longo — é o que faz
    soar como metal batido e não como bipe.
    """
    partes = []
    for frequencia, duracao in ((659.25, 0.55), (523.25, 1.1)):
        amostras = int(taxa_de_amostragem * duracao)
        tempo = np.arange(amostras, dtype=np.float32) / taxa_de_amostragem
        onda = (
            np.sin(2 * np.pi * frequencia * tempo)
            + 0.35 * np.sin(2 * np.pi * 2 * frequencia * tempo)
            + 0.12 * np.sin(2 * np.pi * 3 * frequencia * tempo)
        ) / 1.47
        envelope = np.exp(-tempo * 3.2).astype(np.float32)
        ataque = max(1, int(taxa_de_amostragem * 0.004))
        envelope[:ataque] *= np.linspace(0, 1, ataque, dtype=np.float32)
        envelope[-ataque:] *= np.linspace(1, 0, ataque, dtype=np.float32)
        partes.append(onda * envelope)
    # Um respiro antes da fala, para a frase não começar em cima do "dom".
    partes.append(np.zeros(int(taxa_de_amostragem * 0.25), dtype=np.float32))
    return (np.concatenate(partes) * volume * 32767).astype(np.int16)


def sirene(taxa_de_amostragem: int, segundos: float = 3.0, volume: float = 0.4) -> np.ndarray:
    """A sirene de polícia do aviso de invasão (pedido do Jose em 2026-10-02).

    O "uóóó-uóóó" de viatura: o tom sobe e desce entre 650 e 1350 Hz, duas
    voltas por segundo e meio, com o segundo harmônico para soar como corneta
    e não como apito. Sintetizada pelo mesmo motivo da campainha: sai na taxa
    do sintetizador e viaja junto com a fala até os navegadores.
    """
    amostras = int(taxa_de_amostragem * segundos)
    tempo = np.arange(amostras, dtype=np.float64) / taxa_de_amostragem
    frequencia = 1000.0 - 350.0 * np.cos(2 * np.pi * 0.75 * tempo)
    fase = 2 * np.pi * np.cumsum(frequencia) / taxa_de_amostragem
    onda = (np.sin(fase) + 0.3 * np.sin(2 * fase)) / 1.3
    rampa = max(1, int(taxa_de_amostragem * 0.05))
    envelope = np.ones(amostras)
    envelope[:rampa] = np.linspace(0, 1, rampa)
    envelope[-rampa:] = np.linspace(1, 0, rampa)
    som = onda * envelope
    som[0] = som[-1] = 0.0
    pausa = np.zeros(int(taxa_de_amostragem * 0.25))
    return (np.concatenate([som, pausa]) * volume * 32767).astype(np.int16)


class AltoFalanteIndisponivel(RuntimeError):
    """Nenhum dispositivo de saída utilizável."""


# Host APIs que o PortAudio enumera mas que o pipeline não consegue abrir.
#
# O WDM-KS não implementa a API bloqueante: `OutputStream.write` devolve
# `Blocking API not supported yet [-9999]` em **qualquer** dispositivo dele.
# Na entrada, ele não converte taxa: pedir 16kHz a um microfone que roda a
# 48kHz dá `Invalid device [-9996]`. Não é limitação do aparelho — é do
# backend. E como todo aparelho real aparece também no MME, no DirectSound e
# no WASAPI, esconder o WDM-KS da escolha não tira opção nenhuma; só tira a
# que nunca funcionaria.
#
# Isto custou dois boots: uma caixa Bluetooth escolhida pelo painel caiu no
# WDM-KS e o pipeline morreu no `Falante`; depois, o microfone USB só batia
# pelo nome com a entrada WDM-KS dele, e o PortAudio recusou abri-la.
HOSTS_QUE_NAO_ABREM = frozenset({"Windows WDM-KS"})


def pipeline_abre(dispositivo: dict) -> bool:
    """Este aparelho aceita o modo de captura e reprodução do pipeline?

    Host API que o PortAudio não reconhece passa: vetar o desconhecido
    esconderia um dispositivo bom por causa de uma versão nova da lib.
    """
    import sounddevice

    try:
        host = sounddevice.query_hostapis(int(dispositivo["hostapi"]))
    except Exception:  # noqa: BLE001 — host desconhecido não é motivo de veto
        return True
    return str(host["name"]) not in HOSTS_QUE_NAO_ABREM


def _normalizar(nome: str) -> str:
    """Nome sem o prefixo numérico que o Windows põe e tira.

    Trocar o USB de porta vira "Microfone (USB Audio Device)" em
    "Microfone (5- USB Audio Device)". É o mesmo aparelho; a escolha salva
    não pode deixar de reconhecê-lo por isso.
    """
    return re.sub(r"\(\d+-\s*", "(", nome.strip().lower())


def achar_dispositivo(
    procurado: str | None, entrada: bool
) -> tuple[int | None, str | None]:
    """Resolve um pedaço do nome do dispositivo no índice dele.

    Devolve `(indice, aviso)`. `indice` `None` significa **usar o padrão do
    Windows** — o dispositivo que o sistema já considera o atual.

    Por nome e não por índice porque o índice do sounddevice muda quando
    qualquer dispositivo conecta ou desconecta — e caixa Bluetooth desconecta
    o tempo todo. `AL-007 Stereo` continua valendo amanhã; `[5]` não.

    **Nome configurado que sumiu não derruba o agente.** Trocar a caixa pelo
    fone é rotina; o `VOICE_SAIDA` de ontem não vale hoje, e abortar o boot por
    isso transformava uma troca de fone em pipeline inteiro fora do ar. Cai no
    padrão do sistema e **avisa** — silêncio aqui esconderia que o agente está
    falando na caixa errada.

    **Prefira o perfil Stereo (A2DP) ao Hands-Free (HFP)** na saída. O
    Hands-Free tem 1 canal a 16kHz e, pior, assume também o microfone — o mic
    USB deixa de ser usado e a captura piora sem aviso nenhum.
    """
    if not procurado:
        return None, None

    import sounddevice

    alvo = procurado.strip().lower()
    campo = "max_input_channels" if entrada else "max_output_channels"
    lado = "entrada" if entrada else "saída"

    if alvo.isdigit():
        indice = int(alvo)
        try:
            dispositivo = sounddevice.query_devices(indice)
        except Exception:
            return None, (
                f"Não existe dispositivo de índice {indice}. "
                f"Usando a {lado} padrão do Windows."
            )
        if dispositivo[campo] <= 0:
            return None, (
                f"O dispositivo [{indice}] não tem canal de {lado}. "
                f"Usando a {lado} padrão do Windows."
            )
        if not pipeline_abre(dispositivo):
            return None, (
                f"O dispositivo [{indice}] está no WDM-KS, que o pipeline não "
                f"consegue abrir. Usando a {lado} padrão do Windows."
            )
        return indice, None

    for indice, dispositivo in enumerate(sounddevice.query_devices()):
        if dispositivo[campo] <= 0:
            continue
        if not pipeline_abre(dispositivo):
            continue
        if _normalizar(alvo) in _normalizar(str(dispositivo["name"])):
            return indice, None

    return None, (
        f'Nenhum dispositivo de {lado} com "{procurado}" no nome. '
        f"Usando a {lado} padrão do Windows.\n"
        "  Para escolher: python -m voice.audio.listar --escolher"
    )


def achar_entrada(procurado: str | None) -> tuple[int | None, str | None]:
    return achar_dispositivo(procurado, entrada=True)


def achar_saida(procurado: str | None) -> tuple[int | None, str | None]:
    return achar_dispositivo(procurado, entrada=False)


class Falante:
    """Fila de reprodução. Use como context manager."""

    def __init__(
        self,
        taxa_de_amostragem: int,
        dispositivo: int | None = None,
        ao_nivel: Callable[[float], None] | None = None,
    ) -> None:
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
        # Chamado com o nível do bloco que **acabou de ir para o alto-falante**.
        # Medir aqui e não na síntese importa: a síntese roda muito à frente da
        # reprodução, e um Core reagindo ao que ainda não se ouve não está
        # refletindo a fala — está adiantando-a.
        self._ao_nivel = ao_nivel
        self._ultimo_aviso = 0.0

    def _abrir(self, dispositivo: int | None):  # noqa: ANN202
        stream = self._sd.OutputStream(
            samplerate=self._taxa,
            channels=1,
            dtype="int16",
            device=dispositivo,
        )
        stream.start()
        return stream

    def __enter__(self) -> Falante:
        """Abre a saída — e, se a escolhida recusar, a padrão do Windows.

        Mesmo raciocínio de `achar_dispositivo`: existir na lista não é o
        mesmo que abrir. Aparelho Bluetooth troca de perfil sozinho, driver
        fica ocupado, host API não aceita o modo que este código usa. Morrer
        aqui joga fora wake word, STT e Piper já carregados por causa do
        alto-falante — e o agente sabe falar em outro.

        O erro do PortAudio vai junto no aviso: sem ele, "não consegui abrir"
        não diz se foi taxa, canal ou host API, e a próxima sessão começa
        adivinhando.
        """
        try:
            self._stream = self._abrir(self._dispositivo)
        except Exception as erro:
            if self._dispositivo is None:
                raise AltoFalanteIndisponivel(
                    f"Não consegui abrir a saída de áudio: {erro}\n"
                    "Rode `python -m voice.audio.listar` para ver os "
                    "dispositivos."
                ) from erro

            print(
                f"[audio] A saída escolhida recusou abrir: {erro}\n"
                "[audio] Usando a saída padrão do Windows."
            )
            try:
                self._stream = self._abrir(None)
                self._dispositivo = None
            except Exception as recaida:
                raise AltoFalanteIndisponivel(
                    f"Não consegui abrir a saída de áudio: {recaida}\n"
                    "Rode `python -m voice.audio.listar` para ver os "
                    "dispositivos."
                ) from recaida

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

    def calar(self) -> int:
        """Descarta o que ainda não tocou. Devolve quantos blocos morreram.

        O bloco que **já está** no `write` termina — abortá-lo no meio produz
        um estalo, e o que se quer é ele parar de falar, não um defeito de
        áudio. Com blocos de dezenas de milissegundos, isso é imperceptível.

        Existe para o botão vermelho do modo ligação. Um agente de voz que não
        dá para interromper é irritante em uso diário, e "esperar ele terminar"
        não é resposta quando a resposta já saiu errada na primeira frase.
        """
        descartados = 0
        while True:
            try:
                item = self._fila.get_nowait()
            except queue.Empty:
                break
            # `None` é o sinal de encerramento do `__exit__`. Engoli-lo deixaria
            # a thread viva para sempre; devolve para a fila e para de limpar.
            if item is None:
                self._fila.put(None)
                self._fila.task_done()
                break
            self._fila.task_done()
            descartados += 1
        return descartados

    def aguardar_silencio(self) -> None:
        """Bloqueia até o som ter **saído do alto-falante**, não só da fila.

        `Queue.join()` volta quando o último bloco foi entregue ao driver — e
        o driver ainda tem um buffer inteiro pela frente. Medido nesta casa
        com caixa Bluetooth: 183ms de latência de stream.

        Isso importa porque o microfone continua ouvindo. Com saída em caixa
        (e não fone fechado, a premissa original do voice/CLAUDE.md), a cauda
        da própria fala do agente chega ao mic a RMS 613 — quase o dobro do
        limiar 350 do VAD. Sem esta espera, ele dispara na própria voz, a
        captura fecha antes de o usuário falar, e o Whisper transcreve o
        agente cumprimentando a si mesmo.

        A margem cobre o jitter do Bluetooth, que não é constante.
        """
        self._fila.join()

        if self._stream is None:
            return

        latencia = float(getattr(self._stream, "latency", 0.0) or 0.0)
        time.sleep(latencia + MARGEM_DE_ECO_S)

    def _reproduzir(self) -> None:
        while True:
            item = self._fila.get()
            if item is None:
                self._fila.task_done()
                return
            try:
                if self._stream is not None:
                    self._avisar_nivel(item)
                    self._stream.write(item.reshape(-1, 1))
            finally:
                self._fila.task_done()

    def _avisar_nivel(self, bloco: np.ndarray) -> None:
        """Reporta a energia do bloco, no ritmo em que o Core consegue usar.

        `write` bloqueia até o bloco caber no buffer, então este laço já anda
        no compasso do áudio — mas um pedaço do Piper pode ter poucos
        milissegundos, e avisar em cada um seria dezenas de eventos por
        segundo para mover a mesma bolha.

        Nunca deixa uma falha aqui derrubar a reprodução: o Core é
        conveniência, ouvir a resposta é a função.
        """
        if self._ao_nivel is None or bloco.size == 0:
            return

        agora = time.monotonic()
        if agora - self._ultimo_aviso < INTERVALO_DE_NIVEL_S:
            return
        self._ultimo_aviso = agora

        try:
            rms = float(np.sqrt(np.mean(bloco.astype(np.float32) ** 2)))
            self._ao_nivel(min(1.0, rms / NIVEL_MAXIMO_DA_FALA))
        except Exception:  # noqa: BLE001 — ver docstring
            pass
