"""O que sai da ponte da câmera, e quando o Zelo avisa que viu alguém.

Sem dependência pesada de propósito: nada aqui importa PyAV, torch ou a DLL,
para poder ser testado em qualquer máquina.

**Formato do fluxo** (WebSocket em `/fluxo`), uma mensagem por quadro:

- **binária** — vídeo ou áudio, que a API repassa **como está** ao navegador:

      flags (1) | instante em ms (u32) | tamanho do JSON (u16) | JSON | dado

  `flags` bit 0 = quadro-chave; bit 1 = **áudio**. No vídeo, o JSON é a lista
  de pessoas vistas naquele quadro (coordenadas normalizadas) e o dado é
  H.264 Annex-B, uma unidade de acesso por mensagem, com SPS/PPS em todo IDR.
  Veículos vêm na mesma lista, com `k` (`carro`, `moto`, `veiculo`)
  e, com a placa lida, `p` (placa), `o` (cor), `m` (modelo), `a` (ano),
  `r` (situação) e `n` (o nome que o dono deu) — o painel pinta de verde o
  que tem placa. No áudio o JSON vem vazio e o dado é **um** quadro AAC-LC com cabeçalho
  ADTS, 16 kHz mono — o que a câmera manda, sem transcodificar.

- **texto** — evento em JSON: `estado` (fase da conexão), `pessoa` (alguém
  chegou), `pessoa_foto` (a foto, com a trilha do fotografado), `pessoa_saiu`
  (com quanto tempo ficou), `pessoa_na_porta` (chegou à grade da varanda: a
  campainha) ou `seguindo` (o modo de seguir desligou sozinho).

No sentido contrário, a API manda `{"tipo": "quadro-chave"}` quando alguém
novo começa a assistir, `{"tipo": "ptz", "direcao": "CIMA"}` para um passo
(com `"passos": n` para o giro pedido por voz), `{"tipo": "seguir", "ligar":
true}` e `{"tipo": "identidade", "trilha": 3, "nome": "José", "semelhanca":
0.91}` — quem a API reconheceu, para o overlay escrever o nome.

WebSocket e não HTTP em fluxo: no loopback a vazão é a mesma, mas o socket
separa as mensagens sozinho e leva os pedidos de volta pelo mesmo canal.

As caixas viajam **no mesmo quadro** do vídeo, e não num canal ao lado: o
navegador desenha a caixa em cima da imagem em que ela foi calculada, e não
na imagem de meio segundo depois.
"""

from __future__ import annotations

import json
import struct
from dataclasses import dataclass
from functools import lru_cache

QUADRO_CHAVE = 0x01
AUDIO = 0x02


@dataclass(frozen=True, slots=True)
class Pessoa:
    """Uma pessoa num quadro. Coordenadas de 0 a 1, canto superior esquerdo."""

    x: float
    y: float
    w: float
    h: float
    confianca: float
    id: int | None = None
    # `pessoa`, ou o veículo: `carro`, `moto`, `veiculo` (ônibus, caminhão).
    # O nome da classe ficou `Pessoa` por história: a caixa é a mesma.
    classe: str = "pessoa"

    def para_json(
        self, identidade: Identidade | None = None
    ) -> dict[str, float | int | str | None]:
        dado: dict[str, float | int | str | None] = {
            "x": round(self.x, 4),
            "y": round(self.y, 4),
            "w": round(self.w, 4),
            "h": round(self.h, 4),
            "c": round(self.confianca, 3),
            "id": self.id,
        }
        if self.classe != "pessoa":
            dado["k"] = self.classe
        if identidade is not None:
            dado["n"] = identidade[0]
            dado["s"] = round(identidade[1], 3)
        return dado


# O que o overlay escreve num veículo, já com as chaves curtas do quadro:
# `p` placa, `n` nome dado pelo dono, `m` modelo, `a` ano, `o` cor, `r`
# situação (`regular`/`irregular`, só com fonte que diga). O nome é só da
# placa — sem placa, sem nome.
RotuloDeVeiculo = dict[str, str]
CHAVES_DO_ROTULO = ("p", "n", "m", "a", "o", "r")


def veiculo_para_json(
    veiculo: Pessoa, rotulo: RotuloDeVeiculo | None = None
) -> dict[str, float | int | str | None]:
    dado = veiculo.para_json()
    if rotulo is not None:
        for chave in CHAVES_DO_ROTULO:
            if rotulo.get(chave):
                dado[chave] = rotulo[chave]
    return dado


# Quem a API reconheceu numa trilha: (nome, semelhança de 0 a 1).
Identidade = tuple[str, float]


def quadro_de_video(
    h264: bytes,
    instante_ms: int,
    chave: bool,
    pessoas: list[Pessoa],
    identidades: dict[int, Identidade] | None = None,
    veiculos: list[Pessoa] | None = None,
    rotulos_de_veiculos: dict[int, RotuloDeVeiculo] | None = None,
) -> bytes:
    rotulos = identidades or {}
    dos_veiculos = rotulos_de_veiculos or {}
    deteccoes = json.dumps(
        [
            p.para_json(rotulos.get(p.id) if p.id is not None else None)
            for p in pessoas
        ]
        + [
            veiculo_para_json(v, dos_veiculos.get(v.id) if v.id is not None else None)
            for v in veiculos or []
        ],
        separators=(",", ":"),
    ).encode("utf-8")
    cabecalho = struct.pack(
        ">BIH",
        QUADRO_CHAVE if chave else 0,
        instante_ms & 0xFFFFFFFF,
        len(deteccoes),
    )
    return cabecalho + deteccoes + h264


def quadro_de_audio(adts: bytes, instante_ms: int) -> bytes:
    return struct.pack(">BIH", AUDIO, instante_ms & 0xFFFFFFFF, 0) + adts


def separar_adts(payload: bytes) -> list[bytes]:
    """Quebra um registro de áudio em quadros ADTS inteiros.

    Um registro pode trazer mais de um quadro, e o decodificador do navegador
    quer um por pedaço. O tamanho vem do próprio cabeçalho (13 bits em 30–43).
    Lixo que não começa com a palavra de sincronismo é descartado.
    """
    quadros: list[bytes] = []
    cursor = 0
    while cursor + 7 <= len(payload):
        if payload[cursor] != 0xFF or payload[cursor + 1] & 0xF0 != 0xF0:
            break
        tamanho = (
            ((payload[cursor + 3] & 0x03) << 11)
            | (payload[cursor + 4] << 3)
            | (payload[cursor + 5] >> 5)
        )
        if tamanho < 7 or cursor + tamanho > len(payload):
            break
        quadros.append(payload[cursor : cursor + tamanho])
        cursor += tamanho
    return quadros


def evento(dado: dict[str, object]) -> str:
    return json.dumps(dado, ensure_ascii=False, default=_do_numpy)


def _do_numpy(valor: object) -> object:
    """Um escalar do numpy que escapou para o evento vira o do Python.

    Rede de segurança: em 2026-10-02 um `numpy.bool` no estado fez o
    `json.dumps` explodir dentro das threads do vídeo e do YOLO, e a câmera
    ficou "ao vivo" sem quadro nenhum até alguém reiniciar.
    """
    item = getattr(valor, "item", None)
    if callable(item):
        return item()
    tolist = getattr(valor, "tolist", None)
    if callable(tolist):
        return tolist()
    raise TypeError(f"{type(valor).__name__} não vira JSON")


def pessoa_inteira(pessoa: Pessoa, margem: float = 0.01) -> bool:
    """A caixa não encosta em borda nenhuma: a pessoa entrou por completo.

    Pedido do Jose depois da foto das 14:34 — o ciclista cortado ao meio na
    borda esquerda, detectado no primeiro quadro em que apareceu. A detecção
    pode (e deve) sair na hora; a foto espera.
    """
    return (
        pessoa.x > margem
        and pessoa.y > margem
        and pessoa.x + pessoa.w < 1 - margem
        and pessoa.y + pessoa.h < 1 - margem
    )


def qualidade_da_foto(pessoa: Pessoa) -> float:
    """Para escolher o melhor quadro quando ninguém entrou por inteiro.

    Maior é melhor (mais pixel de gente), e cortada na borda vale um terço —
    uma pessoa grande pela metade ainda perde para uma inteira menor.
    """
    area = pessoa.w * pessoa.h
    return area if pessoa_inteira(pessoa) else area * 0.3


class EsperaDaFoto:
    """Segura a foto da chegada até a pessoa estar inteira no quadro.

    Com prazo: quem passa colado na borda nunca fica inteiro, e sem foto
    nenhuma o aviso do WhatsApp não sairia. Vencido o prazo, vale o melhor
    quadro visto até ali (`qualidade_da_foto`).
    """

    def __init__(self, prazo_s: float = 6.0) -> None:
        self._prazo_s = prazo_s
        self._inicio: float | None = None

    @property
    def pendente(self) -> bool:
        return self._inicio is not None

    def comecar(self, agora: float) -> None:
        self._inicio = agora

    def vencida(self, agora: float) -> bool:
        return self._inicio is not None and agora - self._inicio >= self._prazo_s

    def pronta(self, pessoas: list[Pessoa]) -> bool:
        """Este quadro serve: há alguém inteiro nele."""
        return self._inicio is not None and any(pessoa_inteira(p) for p in pessoas)

    def concluir(self) -> None:
        self._inicio = None


class EscolhaDoRosto:
    """Espera o rosto **assentar** antes de tirar a foto — até `janela_s`.

    Pedido do Jose em 2026-10-03, com o MELHORIA_3.mp4: a foto saía no primeiro
    quadro em que a pessoa estava inteira, que é o pior — ela acabou de entrar,
    está andando, e a câmera gasta poucos bits no que se move. O rosto saiu
    metade liso, metade lixo de compressão, e o GFPGAN desenhou óculos em cima.
    Dois segundos depois, parada na grade, o rosto estava limpo.

    Medido naquele vídeo, a 15 fps:

    - andando: a caixa anda 3 a 15 milésimos do quadro por detecção, e o rosto
      de um quadro parece 0,56 a 0,68 com o do anterior (cosseno do SFace);
    - parada: menos de 1,5 milésimo, e 0,88 a 1,00.

    A `qualidade` sozinha não serve de juiz: ela mede nitidez, e bloco de
    compressão é "nítido" — o quadro estragado de 17:42 tirou 0,71. Por isso a
    nota é **qualidade × firmeza**, e firmeza é o rosto parado **e** igual ao
    do quadro anterior.

    Fotografa quando a nota passa de `nota_boa`, quando a janela vence (com o
    melhor quadro visto), ou em `sem_rosto_s` se ninguém mostrou o rosto — quem
    passa de costas não tem por que esperar.
    """

    # Abaixo disto, dois quadros seguidos não são o mesmo rosto limpo.
    COSSENO_RUIM, COSSENO_BOM = 0.6, 0.9
    # Fração do quadro por segundo: 0,10 é andando; parada fica abaixo de 0,02.
    VELOCIDADE_DE_QUEM_ANDA = 0.10

    def __init__(
        self, janela_s: float = 2.0, nota_boa: float = 0.5, sem_rosto_s: float = 0.5
    ) -> None:
        self._janela_s = janela_s
        self._nota_boa = nota_boa
        self._sem_rosto_s = sem_rosto_s
        self._inicio: float | None = None
        self._anterior: tuple[float, tuple[float, float], tuple[float, ...]] | None = None
        self._viu_rosto = False
        self.melhor_nota = -1.0
        # A firmeza (0 a 1) do melhor quadro: é ela que libera a foto por IA.
        self.firmeza_do_melhor = 0.0

    @property
    def aberta(self) -> bool:
        return self._inicio is not None

    def comecar(self, agora: float) -> None:
        self._inicio = agora
        self._anterior = None
        self._viu_rosto = False
        self.melhor_nota = -1.0
        self.firmeza_do_melhor = 0.0

    def concluir(self) -> None:
        self._inicio = None
        self._anterior = None

    def observar(
        self,
        agora: float,
        pessoa: Pessoa,
        qualidade: float | None,
        assinatura: list[float] | tuple[float, ...] | None,
    ) -> tuple[bool, bool]:
        """`(melhorou, fotografar)`: este é o melhor quadro até aqui; é hora da foto."""
        if self._inicio is None:
            self.comecar(agora)
        firmeza = 0.0
        if assinatura is None or qualidade is None:
            # Sem rosto: entre estes, vale o de sempre — mais pixel de gente.
            nota = qualidade_da_foto(pessoa) * 0.01
            self._anterior = None
        else:
            self._viu_rosto = True
            centro = (pessoa.x + pessoa.w / 2, pessoa.y + pessoa.h / 2)
            atual = tuple(assinatura)
            if self._anterior is not None:
                quando, onde, rosto = self._anterior
                cosseno = sum(a * b for a, b in zip(atual, rosto, strict=False))
                estavel = (cosseno - self.COSSENO_RUIM) / (self.COSSENO_BOM - self.COSSENO_RUIM)
                passo = ((centro[0] - onde[0]) ** 2 + (centro[1] - onde[1]) ** 2) ** 0.5
                velocidade = passo / max(agora - quando, 1e-3)
                parado = 1 - velocidade / self.VELOCIDADE_DE_QUEM_ANDA
                firmeza = max(0.0, min(1.0, estavel)) * max(0.0, min(1.0, parado))
            self._anterior = (agora, centro, atual)
            # Um quarto da nota é da qualidade sozinha: quem nunca para ainda
            # tem um melhor quadro.
            nota = 0.02 + qualidade * (0.25 + 0.75 * firmeza)

        melhorou = nota > self.melhor_nota
        if melhorou:
            self.melhor_nota = nota
            self.firmeza_do_melhor = firmeza
        passou = agora - self._inicio
        fotografar = (
            self.melhor_nota >= self._nota_boa
            or passou >= self._janela_s
            or (not self._viu_rosto and passou >= self._sem_rosto_s)
        )
        return melhorou, fotografar


@dataclass(frozen=True, slots=True)
class Chegada:
    """Alguém apareceu. É o quadro em que o aviso sai e a foto é tirada."""

    instante: float


@dataclass(frozen=True, slots=True)
class Saida:
    """A passagem terminou. `duracao_s` vai da primeira à última vez visto."""

    duracao_s: float


class VigiaDePessoa:
    """Decide quando avisar — uma chegada e uma saída por passagem.

    Avisar a cada quadro com gente seria o Zelo repetindo a frase sem parar
    enquanto alguém atravessa o quintal; avisar por track id seria repetir a
    cada vez que o rastreador perde e reencontra a mesma pessoa atrás de uma
    árvore. O que o dono quer saber é **que alguém apareceu**, e depois
    **quanto tempo ficou**.

    A saída só é declarada depois de um tempo sem ninguém, e o tempo depende
    de **por onde** a pessoa foi vista pela última vez (pedido do Jose em
    2026-10-03, MELHORIA_4.mp4: a frase "saiu da entrada" vinha 10 s depois de
    ele entrar em casa, e parecia que ainda estava lá):

    - **na zona da porta**: entrou em casa. 2 s.
    - **na borda da imagem**: saiu de cena — ou está parada meio fora do
      quadro, sumindo e voltando. 3 s: no ERROS.mp4 quem ficava na borda do
      Quintal sumia por 2,4 e 2,8 s, e com 2 s cada sumiço virava uma saída e
      uma chegada novas.
    - **no meio da cena**: pode estar atrás do muro e voltar. `ausencia_s`.

    Quem diz qual é o caso é a ponte, a cada vez que vê a pessoa (`espera_s`).
    O tempo de permanência não conta essa espera — vai até a última vez que foi
    visto.
    """

    # Quanto esperar pela pessoa vista por último na porta e na borda.
    SAIDA_PELA_PORTA_S = 2.0
    SAIDA_PELA_BORDA_S = 3.0

    def __init__(self, ausencia_s: float = 5.0, confirmacao: int = 3) -> None:
        self._ausencia_s = ausencia_s
        self._espera_s: float | None = None
        self._confirmacao = confirmacao
        self._chegada: float | None = None
        self._ultima_vista: float | None = None
        # Antes da chegada: quantas vezes seguidas foi visto, e desde quando.
        self._vistas = 0
        self._primeira_vista: float | None = None

    @property
    def ocupada(self) -> bool:
        return self._chegada is not None

    def observar(
        self, ha_pessoa: bool, agora: float, espera_s: float | None = None
    ) -> Chegada | Saida | None:
        """**A chegada exige `confirmacao` detecções seguidas** (1s entre elas).

        Medido no uso de 2026-09-30: passagens de "1 segundo" chegaram ao
        WhatsApp — uma caixa num quadro só, que uma pessoa de verdade, vista a
        15 fps, nunca produz. Três seguidas matam o fantasma e atrasam o aviso
        real em ~200ms. A permanência conta desde a primeira das três.
        """
        if ha_pessoa:
            if self._chegada is not None:
                self._ultima_vista = agora
                self._espera_s = espera_s
                return None
            if self._primeira_vista is None or (
                self._ultima_vista is not None and agora - self._ultima_vista > 1.0
            ):
                self._primeira_vista = agora
                self._vistas = 0
            self._vistas += 1
            self._ultima_vista = agora
            self._espera_s = espera_s
            if self._vistas >= self._confirmacao:
                self._chegada = self._primeira_vista
                return Chegada(self._primeira_vista)
            return None

        if self._chegada is None:
            # Candidato que sumiu antes de confirmar: era fantasma.
            if self._ultima_vista is not None and agora - self._ultima_vista > 1.0:
                self._primeira_vista = None
                self._vistas = 0
            return None

        if self._ultima_vista is not None and agora - self._ultima_vista >= (
            self._ausencia_s if self._espera_s is None else self._espera_s
        ):
            duracao = self._ultima_vista - self._chegada
            self._chegada = None
            self._ultima_vista = None
            self._primeira_vista = None
            self._vistas = 0
            return Saida(duracao)
        return None


def herdar_identidade(
    identidades: dict[int, Identidade],
    pessoas: list[Pessoa],
    sumiu: tuple[float, Pessoa] | None,
    agora: float,
    janela_s: float = 1.5,
    distancia: float = 0.15,
) -> dict[int, Identidade]:
    """O nome passa para a trilha nova quando o rastreador troca o id.

    O BoT-SORT perde a trilha de quem some atrás do portão ou da moto e a
    reabre com outro número — e o nome sumiria do overlay no meio da mesma
    passagem. Só herda quando não há dúvida: **um** nome conhecido, a trilha
    dele fora do quadro, e **uma** pessoa sem nome no quadro. Com duas pessoas
    em cena não há como saber qual é qual, e nome errado é pior que nenhum.

    E só a troca de id de verdade: a trilha nova nasce **logo** (`janela_s`) e
    **onde** a nomeada sumiu (`distancia`, entre os centros das caixas).
    Sem isso, em 2026-10-01 às 13:26, o Bruno saiu do quadro, uma mulher
    entrou sozinha segundos depois do outro lado da rua e virou "Bruno
    Toledo 100%". `sumiu` é a última vez e a última caixa da trilha nomeada.
    """
    if len(identidades) != 1 or sumiu is None:
        return identidades
    (trilha, identidade), = identidades.items()
    presentes = [p for p in pessoas if p.id is not None]
    if any(p.id == trilha for p in presentes) or len(presentes) != 1:
        return identidades
    instante, antes = sumiu
    nova = presentes[0]
    perto = (
        abs((nova.x + nova.w / 2) - (antes.x + antes.w / 2)) <= distancia
        and abs((nova.y + nova.h / 2) - (antes.y + antes.h / 2)) <= distancia
    )
    if agora - instante > janela_s or not perto:
        return identidades
    return {nova.id: identidade}  # type: ignore[dict-item] — `id` não é None aqui


def direcao_para_centralizar(
    pessoa: Pessoa, zona_x: float = 0.12, zona_y: float = 0.18
) -> str | None:
    """Para onde girar a câmera para trazer a pessoa ao centro — ou nada.

    Zona morta no meio: sem ela a câmera caçaria o centro exato e ficaria
    tremendo de um lado para o outro. Mais larga na vertical porque a caixa
    de quem está perto é alta, e o centro dela mexe a cada passo que a pessoa
    dá. Um eixo por vez, o que está mais longe da zona.
    """
    dx = pessoa.x + pessoa.w / 2 - 0.5
    dy = pessoa.y + pessoa.h / 2 - 0.5
    fora_x = abs(dx) - zona_x
    fora_y = abs(dy) - zona_y
    if fora_x <= 0 and fora_y <= 0:
        return None
    if fora_x >= fora_y:
        return "DIREITA" if dx > 0 else "ESQUERDA"
    return "BAIXO" if dy > 0 else "CIMA"


@dataclass(frozen=True, slots=True)
class FimDoSeguir:
    """O modo de seguir desligou sozinho: ninguém à vista por tempo demais."""

    motivo: str


class Seguidor:
    """"Siga a pessoa": gira a câmera para mantê-la no centro do quadro.

    Segue **uma** trilha: a escolhida é a maior pessoa em cena (a mais perto),
    e ela continua sendo o alvo enquanto o rastreador a enxergar — outra que
    entre depois não rouba a câmera. Perdida a trilha, o alvo passa a ser de
    novo a maior.

    **Um passo por vez, com intervalo.** O passo de PTZ leva um tempo para
    aparecer na imagem, e a detecção vê o quadro de antes do giro; mandar um a
    cada quadro faria a câmera passar do ponto e voltar. Sem ninguém à vista
    por `paciencia_s`, desliga e avisa.
    """

    def __init__(self, intervalo_s: float = 0.35, paciencia_s: float = 20.0) -> None:
        self._intervalo_s = intervalo_s
        self._paciencia_s = paciencia_s
        self.ligado = False
        self._alvo: int | None = None
        self._ultimo_passo = 0.0
        self._ultima_vista = 0.0

    def ligar(self, agora: float) -> None:
        self.ligado = True
        self._alvo = None
        self._ultima_vista = agora

    def desligar(self) -> None:
        self.ligado = False
        self._alvo = None

    def decidir(self, pessoas: list[Pessoa], agora: float) -> str | FimDoSeguir | None:
        if not self.ligado:
            return None
        if not pessoas:
            if agora - self._ultima_vista >= self._paciencia_s:
                self.desligar()
                return FimDoSeguir("a pessoa sumiu da câmera")
            return None
        self._ultima_vista = agora

        alvo = next((p for p in pessoas if p.id is not None and p.id == self._alvo), None)
        if alvo is None:
            alvo = max(pessoas, key=lambda p: p.w * p.h)
            self._alvo = alvo.id

        if agora - self._ultimo_passo < self._intervalo_s:
            return None
        direcao = direcao_para_centralizar(alvo)
        if direcao is not None:
            self._ultimo_passo = agora
        return direcao


# --- a porta da varanda --------------------------------------------------------

Ponto = tuple[float, float]

# A faixa de chão junto à grade da varanda, no enquadramento de sempre da
# câmera. Medida no vídeo de 2026-10-01 08:09 com o YOLO desta ponte: parado na
# calçada, de mão na grade, os pés ficam em x≈0,67–0,70; ao passar pela grade,
# em x≈0,72–0,76, e a trilha some ali. A borda em 0,71 separa os dois.
ZONA_DA_PORTA_PADRAO = "0.71,0.60;0.90,0.60;0.90,0.98;0.71,0.98"


def ler_zona(texto: str) -> tuple[Ponto, ...] | None:
    """`"x,y;x,y;x,y"` em coordenadas de 0 a 1 → polígono, ou nada se inválido.

    Vazio desliga a porta. Três pontos no mínimo: menos que isso não cerca chão
    nenhum.
    """
    pontos: list[Ponto] = []
    for par in texto.split(";"):
        par = par.strip()
        if not par:
            continue
        try:
            x, y = (float(v) for v in par.split(","))
        except ValueError:
            return None
        if not (0 <= x <= 1 and 0 <= y <= 1):
            return None
        pontos.append((x, y))
    return tuple(pontos) if len(pontos) >= 3 else None


# A grade em que o contorno da zona é pintado: cada célula é 1/256 da imagem
# (~7 px num quadro de 1920), fina para a borda e barata de preencher.
CELULAS_DA_ZONA = 256


def dentro(ponto: Ponto, zona: tuple[Ponto, ...]) -> bool:
    """Ponto em tudo o que o contorno desenhado cerca.

    Não é o raio par-ímpar: a zona é desenhada à mão, clique a clique, e a
    linha cruza sobre si mesma. Pelo par-ímpar, onde duas voltas se sobrepõem
    a área se cancela — a Entrada de 2026-10-01, com 13 pontos, ficou reduzida
    a uma faixa fina, e quem pisava no meio da zona estava "fora". Vale o que
    o dono vê: o que nenhum caminho de fora alcança sem cruzar a linha.
    """
    x, y = ponto
    lado = CELULAS_DA_ZONA + 2
    coluna = 1 + min(CELULAS_DA_ZONA - 1, int(x * CELULAS_DA_ZONA))
    linha = 1 + min(CELULAS_DA_ZONA - 1, int(y * CELULAS_DA_ZONA))
    return not _fora_da_zona(zona)[linha * lado + coluna]


@lru_cache(maxsize=16)
def _fora_da_zona(zona: tuple[Ponto, ...]) -> bytearray:
    """Pinta o contorno e inunda a grade a partir da borda: 1 = fora.

    A grade tem uma célula de folga em volta, para o lado de fora ser um só
    mesmo com a zona encostada na borda da imagem. A linha é pintada em passos
    de meia célula — contínua na diagonal —, e a inundação anda só em cruz:
    não escapa por entre duas células de linha que se tocam pela quina.
    """
    lado = CELULAS_DA_ZONA + 2
    linha_da_zona = bytearray(lado * lado)
    anterior = zona[-1]
    for atual in zona:
        (x1, y1), (x2, y2) = anterior, atual
        passos = 1 + int(2 * CELULAS_DA_ZONA * max(abs(x2 - x1), abs(y2 - y1)))
        for i in range(passos + 1):
            t = i / passos
            coluna = 1 + min(CELULAS_DA_ZONA - 1, int((x1 + (x2 - x1) * t) * CELULAS_DA_ZONA))
            linha = 1 + min(CELULAS_DA_ZONA - 1, int((y1 + (y2 - y1) * t) * CELULAS_DA_ZONA))
            linha_da_zona[linha * lado + coluna] = 1
        anterior = atual

    fora = bytearray(lado * lado)
    pilha = [0]
    fora[0] = 1
    while pilha:
        celula = pilha.pop()
        linha, coluna = divmod(celula, lado)
        for vizinha, existe in (
            (celula - lado, linha > 0),
            (celula + lado, linha < lado - 1),
            (celula - 1, coluna > 0),
            (celula + 1, coluna < lado - 1),
        ):
            if existe and not fora[vizinha] and not linha_da_zona[vizinha]:
                fora[vizinha] = 1
                pilha.append(vizinha)
    return fora


# Onde a caixa é testada: uma grade de 5x5 por dentro dela e a linha da base.
_GRADE = (0.1, 0.3, 0.5, 0.7, 0.9)
PONTOS_DO_CORPO = tuple((fx, fy) for fx in _GRADE for fy in (*_GRADE, 1.0))


def encosta(pessoa: Pessoa, zona: tuple[Ponto, ...]) -> bool:
    """**Qualquer parte do corpo** na zona — pedido do Jose em 2026-10-02.

    "Se o meu corpo ou pés ou qualquer parte tocar a área, deve imediatamente
    soar a campainha." Antes valia só a base da caixa (os pés), e no Quintal,
    que olha de cima com a imagem girada, a base era a cabeça: no ERRO_2.mp4
    o pé dele cruzou a linha aos 33 s e nada tocou. A caixa é testada numa
    grade de 5x5 por dentro e na linha da base.

    O preço, numa câmera inclinada (a Entrada): a cabeça de quem passa na
    calçada pode cobrir, na imagem, o chão da zona. Desenhe a zona só onde
    ninguém passa sem estar chegando.
    """
    return any(
        dentro((pessoa.x + pessoa.w * fx, pessoa.y + pessoa.h * fy), zona)
        for fx, fy in PONTOS_DO_CORPO
    )


# Quanto da caixa precisa estar dentro da zona de ignorar para ela sumir: 24
# dos 30 pontos do `PONTOS_DO_CORPO` (uma coluna inteira da grade pode ficar
# de fora — a caixa do YOLO raramente coincide com o desenho).
FRACAO_PARA_IGNORAR = 0.8


def coberta(caixa: Pessoa, zona: tuple[Ponto, ...], fracao: float = FRACAO_PARA_IGNORAR) -> bool:
    """A caixa está (quase) inteira dentro da zona de ignorar (spec E3.6).

    O contrário do `encosta`: lá, qualquer parte do corpo na zona conta; aqui,
    só some o que está quase todo dentro dela. É o expositor do Canal 3
    ("Pessoa 67%") ou a caixa de papelão da Garagem, desenhados com folga em
    volta. Quem passa na frente deles é maior que o desenho, ou sai dele, e
    continua contando.
    """
    pontos = sum(
        dentro((caixa.x + caixa.w * fx, caixa.y + caixa.h * fy), zona)
        for fx, fy in PONTOS_DO_CORPO
    )
    return pontos >= fracao * len(PONTOS_DO_CORPO)


@dataclass(frozen=True, slots=True)
class NaPorta:
    """Alguém chegou à porta. `motivo`: `entrou` (passou pela grade) ou `parada`."""

    trilha: int
    motivo: str


@dataclass(slots=True)
class _Rastro:
    ultima_vista: float
    dentro_desde: float | None = None
    vistas_dentro: int = 0
    # Armada: o próximo pé na zona toca. Desarma ao tocar; rearma depois de
    # `rearme_s` com os pés fora da zona.
    armada: bool = True
    fora_desde: float | None = None


class VigiaDaPorta:
    """Decide quando tocar a campainha: **pisou na zona, toca**.

    Pedido do Jose em 2026-10-01, testando com o próprio pé: "tem que
    funcionar em cima". A zona é o chão junto à grade da varanda, e qualquer
    pessoa que **encoste** nela (`encosta`, algum pé, `confirmacao` quadros
    seguidos) toca — quem chega da rua e quem sai de casa.

    "Encostar" é qualquer parte do corpo (`encosta`), não só o pé.

    A versão anterior tocava uma vez por trilha, só para quem tinha sido visto
    fora da zona antes, e esperava 60 s entre toques: pisar, sair e pisar de
    novo não tocava, e sair de casa também não.

    - **Pisou, sai, pisa de novo**: toca de novo — a trilha rearma depois de
      `rearme_s` com os pés fora da zona.
    - **Parado na zona**: um toque só, até sair.
    - **Passou rápido demais para confirmar** e sumiu dentro dela (atravessou
      a grade): toca também (`sumico_s`).
    - **O rastreador trocou o id** de quem ficou meio encoberto pela grade:
      a trilha que nasce já na zona até `troca_s` depois de outra ter sido
      vista nela nasce desarmada — é a mesma pessoa, não uma segunda
      campainha. E entre dois toques quaisquer, `intervalo_s`.
    """

    def __init__(
        self,
        zona: tuple[Ponto, ...],
        sumico_s: float = 1.0,
        intervalo_s: float = 3.0,
        rearme_s: float = 1.0,
        troca_s: float = 2.0,
        confirmacao: int = 2,
    ) -> None:
        self.zona = zona
        self._sumico_s = sumico_s
        self._intervalo_s = intervalo_s
        self._rearme_s = rearme_s
        self._troca_s = troca_s
        self._confirmacao = confirmacao
        self._rastros: dict[int, _Rastro] = {}
        self._ultimo_toque: float | None = None
        # A última vez que alguém foi visto com o pé na zona, e qual trilha.
        self._na_zona: tuple[float, int] | None = None

    def observar(self, pessoas: list[Pessoa], agora: float) -> NaPorta | None:
        toque: NaPorta | None = None
        presentes: set[int] = set()

        for pessoa in pessoas:
            if pessoa.id is None:
                continue
            presentes.add(pessoa.id)
            pisa = encosta(pessoa, self.zona)
            rastro = self._rastros.get(pessoa.id)
            if rastro is None:
                trocou_id = (
                    pisa
                    and self._na_zona is not None
                    and self._na_zona[1] != pessoa.id
                    and agora - self._na_zona[0] <= self._troca_s
                )
                rastro = _Rastro(ultima_vista=agora, armada=not trocou_id)
                self._rastros[pessoa.id] = rastro
            rastro.ultima_vista = agora

            if not pisa:
                rastro.dentro_desde = None
                rastro.vistas_dentro = 0
                if rastro.fora_desde is None:
                    rastro.fora_desde = agora
                if not rastro.armada and agora - rastro.fora_desde >= self._rearme_s:
                    rastro.armada = True
                continue

            rastro.fora_desde = None
            self._na_zona = (agora, pessoa.id)
            rastro.vistas_dentro += 1
            if rastro.dentro_desde is None:
                rastro.dentro_desde = agora
            if rastro.armada and rastro.vistas_dentro >= self._confirmacao:
                toque = toque or self._tocar(pessoa.id, rastro, "parada", agora)

        for trilha, rastro in list(self._rastros.items()):
            if trilha in presentes or agora - rastro.ultima_vista < self._sumico_s:
                continue
            if rastro.dentro_desde is not None and rastro.armada:
                toque = toque or self._tocar(trilha, rastro, "entrou", agora)
            del self._rastros[trilha]

        return toque

    def _tocar(
        self, trilha: int, rastro: _Rastro, motivo: str, agora: float
    ) -> NaPorta | None:
        rastro.armada = False
        if (
            self._ultimo_toque is not None
            and agora - self._ultimo_toque < self._intervalo_s
        ):
            return None
        self._ultimo_toque = agora
        return NaPorta(trilha, motivo)
