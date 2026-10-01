"""O que sai da ponte da câmera, e quando o Jarvis avisa que viu alguém.

Sem dependência pesada de propósito: nada aqui importa PyAV, torch ou a DLL,
para poder ser testado em qualquer máquina.

**Formato do fluxo** (WebSocket em `/fluxo`), uma mensagem por quadro:

- **binária** — vídeo ou áudio, que a API repassa **como está** ao navegador:

      flags (1) | instante em ms (u32) | tamanho do JSON (u16) | JSON | dado

  `flags` bit 0 = quadro-chave; bit 1 = **áudio**. No vídeo, o JSON é a lista
  de pessoas vistas naquele quadro (coordenadas normalizadas) e o dado é
  H.264 Annex-B, uma unidade de acesso por mensagem, com SPS/PPS em todo IDR.
  No áudio o JSON vem vazio e o dado é **um** quadro AAC-LC com cabeçalho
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
        if identidade is not None:
            dado["n"] = identidade[0]
            dado["s"] = round(identidade[1], 3)
        return dado


# Quem a API reconheceu numa trilha: (nome, semelhança de 0 a 1).
Identidade = tuple[str, float]


def quadro_de_video(
    h264: bytes,
    instante_ms: int,
    chave: bool,
    pessoas: list[Pessoa],
    identidades: dict[int, Identidade] | None = None,
) -> bytes:
    rotulos = identidades or {}
    deteccoes = json.dumps(
        [
            p.para_json(rotulos.get(p.id) if p.id is not None else None)
            for p in pessoas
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
    return json.dumps(dado, ensure_ascii=False)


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

    Avisar a cada quadro com gente seria o Jarvis repetindo a frase sem parar
    enquanto alguém atravessa o quintal; avisar por track id seria repetir a
    cada vez que o rastreador perde e reencontra a mesma pessoa atrás de uma
    árvore. O que o dono quer saber é **que alguém apareceu**, e depois
    **quanto tempo ficou**.

    A saída só é declarada depois de `ausencia_s` sem ninguém: quem some atrás
    do muro e volta em dois segundos continua na mesma passagem. O tempo de
    permanência não conta essa espera — vai até a última vez que foi visto.
    """

    def __init__(self, ausencia_s: float = 10.0, confirmacao: int = 3) -> None:
        self._ausencia_s = ausencia_s
        self._confirmacao = confirmacao
        self._chegada: float | None = None
        self._ultima_vista: float | None = None
        # Antes da chegada: quantas vezes seguidas foi visto, e desde quando.
        self._vistas = 0
        self._primeira_vista: float | None = None

    @property
    def ocupada(self) -> bool:
        return self._chegada is not None

    def observar(self, ha_pessoa: bool, agora: float) -> Chegada | Saida | None:
        """**A chegada exige `confirmacao` detecções seguidas** (1s entre elas).

        Medido no uso de 2026-09-30: passagens de "1 segundo" chegaram ao
        WhatsApp — uma caixa num quadro só, que uma pessoa de verdade, vista a
        15 fps, nunca produz. Três seguidas matam o fantasma e atrasam o aviso
        real em ~200ms. A permanência conta desde a primeira das três.
        """
        if ha_pessoa:
            if self._chegada is not None:
                self._ultima_vista = agora
                return None
            if self._primeira_vista is None or (
                self._ultima_vista is not None and agora - self._ultima_vista > 1.0
            ):
                self._primeira_vista = agora
                self._vistas = 0
            self._vistas += 1
            self._ultima_vista = agora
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

        if (
            self._ultima_vista is not None
            and agora - self._ultima_vista >= self._ausencia_s
        ):
            duracao = self._ultima_vista - self._chegada
            self._chegada = None
            self._ultima_vista = None
            self._primeira_vista = None
            self._vistas = 0
            return Saida(duracao)
        return None


def herdar_identidade(
    identidades: dict[int, Identidade], pessoas: list[Pessoa]
) -> dict[int, Identidade]:
    """O nome passa para a trilha nova quando o rastreador troca o id.

    O BoT-SORT perde a trilha de quem some atrás do portão ou da moto e a
    reabre com outro número — e o nome sumiria do overlay no meio da mesma
    passagem. Só herda quando não há dúvida: **um** nome conhecido, a trilha
    dele fora do quadro, e **uma** pessoa sem nome no quadro. Com duas pessoas
    em cena não há como saber qual é qual, e nome errado é pior que nenhum.
    """
    if len(identidades) != 1:
        return identidades
    (trilha, identidade), = identidades.items()
    presentes = {p.id for p in pessoas if p.id is not None}
    if trilha in presentes or len(presentes) != 1:
        return identidades
    return {presentes.pop(): identidade}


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


def dentro(ponto: Ponto, zona: tuple[Ponto, ...]) -> bool:
    """Ponto no polígono, pelo raio que atravessa as arestas."""
    x, y = ponto
    resposta = False
    anterior = zona[-1]
    for atual in zona:
        (x1, y1), (x2, y2) = anterior, atual
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            resposta = not resposta
        anterior = atual
    return resposta


def pes(pessoa: Pessoa) -> Ponto:
    """Onde a pessoa pisa: o meio da base da caixa. É o chão que diz onde ela está."""
    return (pessoa.x + pessoa.w / 2, pessoa.y + pessoa.h)


@dataclass(frozen=True, slots=True)
class NaPorta:
    """Alguém chegou à porta. `motivo`: `entrou` (passou pela grade) ou `parada`."""

    trilha: int
    motivo: str


@dataclass(slots=True)
class _Rastro:
    veio_de_fora: bool
    ultima_vista: float
    dentro_desde: float | None = None
    vistas_dentro: int = 0
    avisado: bool = False


class VigiaDaPorta:
    """Decide quando tocar a campainha — **chegar à porta**, não passar na rua.

    A zona é o chão junto à grade da varanda. Quem conta é a trilha que foi
    vista **fora** dela e depois entrou — e então:

    - **sumiu dentro** dela (`sumico_s` sem ser vista): passou pela grade e
      entrou na varanda. É o caso do vídeo de 2026-10-01;
    - ou **ficou parada** nela por `permanencia_s`: está esperando na porta.

    Por que "vista fora antes": quem sai de casa nasce na grade, e a campainha
    tocando para o próprio dono a cada saída seria ruído. Quem passa pela
    calçada atravessa a zona em menos de `permanencia_s` e some lá na frente,
    não nela.

    Uma trilha toca uma vez só, e entre dois toques há `intervalo_s`: o
    rastreador troca o id de quem fica meio encoberto pela grade.
    """

    def __init__(
        self,
        zona: tuple[Ponto, ...],
        permanencia_s: float = 3.0,
        sumico_s: float = 1.0,
        intervalo_s: float = 60.0,
        confirmacao: int = 3,
    ) -> None:
        self.zona = zona
        self._permanencia_s = permanencia_s
        self._sumico_s = sumico_s
        self._intervalo_s = intervalo_s
        self._confirmacao = confirmacao
        self._rastros: dict[int, _Rastro] = {}
        self._visto_fora_em: float | None = None
        self._ultimo_toque: float | None = None

    def observar(self, pessoas: list[Pessoa], agora: float) -> NaPorta | None:
        toque: NaPorta | None = None
        presentes: set[int] = set()

        for pessoa in pessoas:
            if pessoa.id is None:
                continue
            presentes.add(pessoa.id)
            na_zona = dentro(pes(pessoa), self.zona)
            rastro = self._rastros.get(pessoa.id)
            if rastro is None:
                # Trilha nova já na grade: só conta como vinda de fora se outra
                # acabou de ser vista fora — é o BoT-SORT trocando o id de quem
                # ficou meio encoberto, não alguém saindo de casa.
                herdou = (
                    self._visto_fora_em is not None
                    and agora - self._visto_fora_em <= 2.0
                )
                rastro = _Rastro(veio_de_fora=not na_zona or herdou, ultima_vista=agora)
                self._rastros[pessoa.id] = rastro
            rastro.ultima_vista = agora

            if not na_zona:
                rastro.veio_de_fora = True
                rastro.dentro_desde = None
                rastro.vistas_dentro = 0
                self._visto_fora_em = agora
                continue

            rastro.vistas_dentro += 1
            if rastro.dentro_desde is None:
                rastro.dentro_desde = agora
            if (
                self._pode_tocar(rastro)
                and agora - rastro.dentro_desde >= self._permanencia_s
            ):
                toque = toque or self._tocar(pessoa.id, rastro, "parada", agora)

        for trilha, rastro in list(self._rastros.items()):
            if trilha in presentes or agora - rastro.ultima_vista < self._sumico_s:
                continue
            if rastro.dentro_desde is not None and self._pode_tocar(rastro):
                toque = toque or self._tocar(trilha, rastro, "entrou", agora)
            del self._rastros[trilha]

        return toque

    def _pode_tocar(self, rastro: _Rastro) -> bool:
        return (
            rastro.veio_de_fora
            and not rastro.avisado
            and rastro.vistas_dentro >= self._confirmacao
        )

    def _tocar(
        self, trilha: int, rastro: _Rastro, motivo: str, agora: float
    ) -> NaPorta | None:
        rastro.avisado = True
        if (
            self._ultimo_toque is not None
            and agora - self._ultimo_toque < self._intervalo_s
        ):
            return None
        self._ultimo_toque = agora
        return NaPorta(trilha, motivo)
