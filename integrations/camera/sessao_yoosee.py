"""A sessão com a câmera Yoosee: login na conta e o canal de vídeo da DLL.

Portado do SAFE_HOUSE (`apps/protocol-bridge/adapters/native_camera_session.py`
e `yoosee_vendor_auth.py`), **só a parte que abre o vídeo ao vivo**. Ficaram de
fora o PTZ, o playback da nuvem e os comandos experimentais — cada um carrega
lá o histórico de engenharia reversa que o justifica, e nada disso é preciso
para assistir.

O que não se mexe sem reler o `MASTER_PLAN.md` do SAFE_HOUSE:

- As RVAs e os deslocamentos das estruturas vieram do `IOT_LIB.pdb` e de
  capturas com Frida do próprio Yoosee.exe. Nenhum é palpite.
- `definition` (av_req+0x14) escolhe a resolução **na negociação do link**:
  2 = 1920x1080, 1 = 640x360. Mudar depois não tem efeito.
- O registro tem **três formatos** (vídeo, áudio, e os dois juntos). Ler o
  tamanho sempre em +8 descartava 32% do vídeo — era o "borrão" do PTZ.
- `iv_stop_av_link` nunca pode rodar enquanto outra thread está dentro de
  `iv_get_data_link_chn`: isso matou o processo com ACCESS_VIOLATION. O
  `_trava_do_canal` existe para isso.
- **Uma sessão por processo, vários links.** O Yoosee.exe chama
  `iv_access_init` uma vez só e mostra várias câmeras (MASTER_PLAN do
  SAFE_HOUSE, §4 "one-time iv_access_init"). Inicializar de novo por cima, com
  a primeira câmera ainda aberta, derrubou a ponte em 2026-10-01 — ao trocar a
  Entrada pelo Quintal. Agora a sessão é do processo, e cada câmera é só um
  `start_av_link`. Toda chamada à DLL passa pela mesma trava.
"""

from __future__ import annotations

import ctypes
import hashlib
import json
import os
import threading
import time
import urllib.request
from dataclasses import dataclass

PASTA_DO_YOOSEE = os.environ.get("YOOSEE_PASTA", r"C:\Program Files (x86)\Yoosee")
CAMINHO_DA_DLL = os.path.join(PASTA_DO_YOOSEE, "IOT_LIB.dll")

# --- login na conta (HTTPS/JSON, capturado do Yoosee.PC) ---------------------

URL_DE_LOGIN = "https://openapi-iot.cloudlinks.cn/openapi/app/user/login/account"

# A sessão da DLL é do processo (ver o topo do módulo). A trava cobre toda
# chamada, de qualquer câmera: ler uma enquanto a outra fecha é o mesmo
# ACCESS_VIOLATION de sempre. Os buffers do init ficam aqui para sempre — a
# DLL guarda os ponteiros, e coletá-los com a primeira câmera fechada seria
# memória solta debaixo dela.
_TRAVA_DA_DLL = threading.RLock()
_SESSAO_INICIADA = False
_SEGURAR_DA_SESSAO: list[object] = []

# Constantes do cliente "Yoosee.PC", lidas do log dele. Não são segredo de
# conta nenhuma: valem para qualquer instalação do Yoosee.PC.
APP_ID = "adf33ae6eaa1439b48841fc330ffef11"
APP_TOKEN = "60ded395c2bdad3a2610ac6150550f551bb911eb6e6f7106c40c3bb1457bb07d"
UNIQUE_ID = "e130fe19df4c4271ad98877153fe3280"


class FalhaNoLogin(RuntimeError):
    """A conta Yoosee recusou o login, ou a nuvem não respondeu."""


@dataclass(frozen=True, slots=True)
class Credencial:
    access_id: int
    access_token: str


def entrar(email: str, senha: str) -> Credencial:
    """Login na conta Yoosee, igual ao que o Yoosee.PC faz.

    A senha vai como MD5 porque é o formato que a API espera; quem protege o
    transporte é o TLS.
    """
    corpo = {
        "action": "account",
        "apiVersion": "10",
        "appId": APP_ID,
        "appName": "Yoosee.PC",
        "appToken": APP_TOKEN,
        "appVersion": "10",
        "email": email,
        "language": "en",
        "loginMode": "email",
        "pkgName": "Yoosee.PC",
        "pwd": hashlib.md5(senha.encode("utf-8")).hexdigest(),  # noqa: S324 — formato da API
        "terminalOS": 1,
        "uniqueId": UNIQUE_ID,
    }
    pedido = urllib.request.Request(  # noqa: S310 — URL fixa, HTTPS
        URL_DE_LOGIN,
        data=json.dumps(corpo).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(pedido, timeout=15) as resposta:  # noqa: S310
            dado = json.loads(resposta.read())
    except OSError as erro:
        raise FalhaNoLogin(f"a nuvem da Yoosee não respondeu: {erro}") from erro

    if dado.get("code") != 0:
        # O corpo da resposta não carrega a senha; pode ir para o log.
        raise FalhaNoLogin(f"login recusado: {dado.get('msg') or dado.get('code')}")
    conta = dado["data"]
    return Credencial(int(conta["accessId"]), conta["accessToken"])


# --- enquadramento dos registros (função pura, testável sem DLL) ------------

MAGICO = b"\xff\xff\xff\x88"
CABECALHO = 28
TAMANHO_MAXIMO = 200_000


def separar_registros(buf: bytearray) -> list[bytes]:
    """Extrai os registros completos de `buf` e consome esses bytes.

    O que sobrar no fim (registro pela metade) fica para a próxima leitura.

    Os três formatos, validados no SAFE_HOUSE contra capturas reais — 1037 de
    1037 registros caindo exatamente no próximo `MAGICO`:

    - byte 6 == 0                   → só vídeo: tamanho u32 em +8, dado em +28
    - byte 6 == 1 e u32 em +8 == 0  → só áudio: tamanho u16 em +28, dado em +30
    - byte 6 == 1 e u32 em +8 != 0  → os dois: áudio (u16 em +28) e **depois**
      o vídeo (u32 em +8)

    Devolve os payloads na ordem do fio. Vídeo começa com start code Annex-B.
    """
    registros: list[bytes] = []
    n = len(buf)
    cursor = 0
    while cursor + CABECALHO <= n:
        if buf[cursor : cursor + 4] != MAGICO:
            cursor += 1
            continue

        tamanho_video = int.from_bytes(buf[cursor + 8 : cursor + 12], "little")
        tem_audio = buf[cursor + 6] == 1
        if tem_audio:
            if cursor + CABECALHO + 2 > n:
                break
            tamanho_audio = int.from_bytes(
                buf[cursor + CABECALHO : cursor + CABECALHO + 2], "little"
            )
            inicio = cursor + CABECALHO + 2
        else:
            tamanho_audio = 0
            inicio = cursor + CABECALHO
        tamanho = tamanho_audio + tamanho_video

        if tamanho <= 0 or tamanho > TAMANHO_MAXIMO:
            cursor += 1
            continue
        if inicio + tamanho > n:
            break

        if tamanho_audio:
            registros.append(bytes(buf[inicio : inicio + tamanho_audio]))
        if tamanho_video:
            registros.append(bytes(buf[inicio + tamanho_audio : inicio + tamanho]))
        cursor = inicio + tamanho

    del buf[:cursor]
    return registros


def eh_video(payload: bytes) -> bool:
    return payload.startswith((b"\x00\x00\x00\x01", b"\x00\x00\x01"))


def tipo_nal_hevc(payload: bytes) -> int | None:
    """Tipo da NAL HEVC logo depois do start code. 32 = VPS."""
    if payload.startswith(b"\x00\x00\x00\x01"):
        deslocamento = 4
    elif payload.startswith(b"\x00\x00\x01"):
        deslocamento = 3
    else:
        return None
    if len(payload) <= deslocamento:
        return None
    return (payload[deslocamento] >> 1) & 0x3F


# --- a DLL -------------------------------------------------------------------

# RVAs contra o ImageBase 0x180000000 do Ghidra.
RVA_VERSAO = 0x18000C56D - 0x180000000
RVA_ACCESS_INIT = 0x18000C126 - 0x180000000
RVA_SET_ACCESS_TOKEN = 0x18000C9E1 - 0x180000000
RVA_START_AV_LINK = 0x18000E0F7 - 0x180000000
RVA_STOP_AV_LINK = 0x18000C3D3 - 0x180000000
RVA_GET_DATA_LINK_CHN = 0x180002EE6 - 0x180000000
# O envio de "user data" no mesmo canal do vídeo: é por onde os botões de PTZ
# do Yoosee.exe passam (MASTER_PLAN §4ab). O irmão `iv_send_data_link_chn`
# aceita e ignora — foi o engano das quatro primeiras tentativas lá.
RVA_SEND_USER_DATA_LINK_CHN = 0x1800071E9 - 0x180000000

TAMANHO_INIT = 0x1C0
TAMANHO_AV_REQ = 0xC0

# Os 16 callbacks e os dois contextos são endereços DENTRO da própria DLL
# (valores capturados do Yoosee.exe), reaproveitados contra a base carregada
# aqui. Nenhum callback precisa ser escrito do zero.
BASE_DA_CAPTURA = 0x7FFB864D0000
CALLBACKS = {
    0x124: 0x7FFB864D927D,  # iv_discon_av_link
    0x12C: 0x7FFB864D7AEF,  # set_mode_callback
    0x134: 0x7FFB864D3F03,  # event_callback
    0x13C: 0x7FFB864DC3CE,  # send_server_callback
    0x144: 0x7FFB864D9F43,  # send_pass_through_msg_callback
    0x14C: 0x7FFB864D1E5B,  # send_pass_through_ack_callback
    0x154: 0x7FFB864DB9F6,  # get_mode_callback
    0x164: 0x7FFB864DAD26,  # p2p_log_callback
    0x16C: 0x7FFB864D9D13,  # app_access_srv_callback
    0x174: 0x7FFB864D2ECD,  # onlmesg_callback
    0x17C: 0x7FFB864D5A0B,  # getCurrentLocalIp
    0x184: 0x7FFB864D3C97,  # rcv_speed_test_result
    0x18C: 0x7FFB864D3AF8,  # subscribe_with_devid_resp_cb
    0x194: 0x7FFB864DA6B4,  # common_get_cb_sdk
    0x19C: 0x7FFB864DB8AC,  # common_set_cb_sdk
    0x1A4: 0x7FFB864D12EE,  # iv_notify_connect_state_cb
}
CONTEXTO_A = (0x1B0, 0x7FFB864D137F)
CONTEXTO_B = (0x1B8, 0x7FFB864D6474)

URL_P2P = b"|list.iotvideo.cloudlinks.cn\x00"

# av_link_req_param_s, do PDB.
AV_DESTINO = 0x00
AV_TIPO_DE_CONEXAO = 0x0C  # 1 = MONITOR (ao vivo)
AV_ACAO = 0x10  # 1 = tocar
AV_DEFINICAO = 0x14  # 1 = 640x360, 2 = 1920x1080
AV_DEV_FUNC_CFG = 0x3C

MONITOR = 1
FULL_HD = 2

# As mensagens de PTZ do próprio Yoosee.exe, byte a byte (extraídas do binário,
# `SendUserDataController::execute`). `dir`: 0=esquerda 1=direita 2=cima 3=baixo.
PTZ = {
    "ESQUERDA": b'{"type":2,"data":{"dir":0}}',
    "DIREITA": b'{"type":2,"data":{"dir":1}}',
    "CIMA": b'{"type":2,"data":{"dir":2}}',
    "BAIXO": b'{"type":2,"data":{"dir":3}}',
}


def enquadrar_user_data(payload: bytes) -> bytes:
    """O quadro de 16 bytes que o SDK põe na frente da mensagem.

    Capturado com Frida na entrada de `iv_send_user_data_link_chn` do
    Yoosee.exe, em quatro cliques reais: `ffffff88 0002 <len+8> 01ff 0000
    <tick>` e o JSON. Mandar o JSON cru foi aceito e ignorado quatro vezes.
    """
    tick = int(time.monotonic() * 1_000_000) & 0xFFFFFFFF
    return (
        MAGICO
        + b"\x00\x02"
        + (len(payload) + 8).to_bytes(2, "little")
        + b"\x01\xff\x00\x00"
        + tick.to_bytes(4, "little")
        + payload
    )


def _i32(valor: int) -> bytes:
    return valor.to_bytes(4, "little", signed=True)


def _u64(valor: int) -> bytes:
    return valor.to_bytes(8, "little", signed=False)


def _i16(valor: int) -> bytes:
    return valor.to_bytes(2, "little", signed=True)


class CanalDeVideo:
    """Uma sessão da DLL com um link de vídeo aberto, lido por polling.

    O Yoosee.exe deixa os callbacks de dados nulos e puxa com
    `iv_get_data_link_chn`; fazemos igual.
    """

    def __init__(self, credencial: Credencial, device_id: str, definicao: int = FULL_HD):
        if hasattr(os, "add_dll_directory"):
            os.add_dll_directory(PASTA_DO_YOOSEE)
        self._segurar: list[object] = []  # buffers que a DLL aponta; não podem ser coletados
        self._dll = ctypes.WinDLL(CAMINHO_DA_DLL)
        self._base = self._dll._handle  # noqa: SLF001
        self._credencial = credencial
        self._device_id = device_id
        self._definicao = definicao
        self._canal: int | None = None
        self._acumulado = bytearray()
        # A trava é a da DLL inteira, e não deste canal: com duas câmeras, o
        # `stop` de uma não pode cruzar o `get_data` da outra.
        self._trava_do_canal = _TRAVA_DA_DLL
        self._leitura = (ctypes.c_ubyte * 0x20000)()

    def _chamar(self, rva: int, assinatura, *argumentos):  # noqa: ANN001, ANN202
        return assinatura(self._base + rva)(*argumentos)

    def _bloco_de_init(self):  # noqa: ANN202
        buf = bytearray(TAMANHO_INIT)
        token = self._credencial.access_token
        buf[0x000:0x004] = _i32(4)  # sdk_mode
        buf[0x004:0x008] = _i32(1)  # net_mode
        buf[0x008:0x010] = self._credencial.access_id.to_bytes(8, "little", signed=True)

        texto_do_token = ctypes.create_string_buffer(token.encode("ascii") + b"\x00")
        self._segurar.append(texto_do_token)
        buf[0x010:0x018] = _u64(ctypes.cast(texto_do_token, ctypes.c_void_p).value or 0)
        buf[0x018:0x01C] = _i32(len(token))
        buf[0x01C : 0x01C + len(URL_P2P)] = URL_P2P
        buf[0x11C:0x11E] = _i16(0)  # idioma
        buf[0x11E:0x120] = _i16(1)  # tipo de aparelho
        buf[0x120:0x124] = _i32(411041792)  # versão
        buf[0x1AC:0x1B0] = _i32(0)  # tipo de porta p2p

        for deslocamento, endereco in CALLBACKS.items():
            buf[deslocamento : deslocamento + 8] = _u64(
                self._base + endereco - BASE_DA_CAPTURA
            )
        for deslocamento, endereco in (CONTEXTO_A, CONTEXTO_B):
            buf[deslocamento : deslocamento + 8] = _u64(
                self._base + endereco - BASE_DA_CAPTURA
            )

        bloco = (ctypes.c_ubyte * TAMANHO_INIT).from_buffer_copy(bytes(buf))
        self._segurar.append(bloco)
        return bloco

    def _pedido_de_link(self):  # noqa: ANN202
        buf = bytearray(TAMANHO_AV_REQ)
        destino = ctypes.create_string_buffer(self._device_id.encode("ascii") + b"\x00")
        self._segurar.append(destino)
        buf[AV_DESTINO : AV_DESTINO + 8] = _u64(ctypes.cast(destino, ctypes.c_void_p).value or 0)
        buf[AV_TIPO_DE_CONEXAO : AV_TIPO_DE_CONEXAO + 4] = _i32(MONITOR)
        buf[AV_ACAO : AV_ACAO + 4] = _i32(1)
        buf[AV_DEFINICAO : AV_DEFINICAO + 4] = _i32(self._definicao)
        buf[AV_DEV_FUNC_CFG : AV_DEV_FUNC_CFG + 4] = _i32(0)  # o que o Yoosee.exe manda

        pedido = (ctypes.c_ubyte * TAMANHO_AV_REQ).from_buffer_copy(bytes(buf))
        self._segurar.append(pedido)
        return pedido

    def _iniciar_sessao(self) -> None:
        """access_init → set_access_token, **uma vez por processo**."""
        global _SESSAO_INICIADA  # noqa: PLW0603 — a sessão é do processo
        self._chamar(RVA_VERSAO, ctypes.WINFUNCTYPE(ctypes.c_int))

        bloco = self._bloco_de_init()
        retorno = self._chamar(
            RVA_ACCESS_INIT,
            ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_void_p),
            ctypes.cast(bloco, ctypes.c_void_p),
        )
        if retorno != 0:
            raise RuntimeError(f"iv_access_init falhou: {retorno}")

        token = self._credencial.access_token
        texto = ctypes.create_string_buffer(token.encode("ascii") + b"\x00")
        self._segurar.append(texto)
        retorno = self._chamar(
            RVA_SET_ACCESS_TOKEN,
            ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_char_p, ctypes.c_int),
            texto.raw,
            len(token),
        )
        if retorno != 0:
            raise RuntimeError(f"iv_set_access_token falhou: {retorno}")
        _SEGURAR_DA_SESSAO.extend(self._segurar)
        _SESSAO_INICIADA = True

    def _iniciar_link(self) -> int:
        erro = ctypes.c_int(0)
        with self._trava_do_canal:
            canal = self._chamar(
                RVA_START_AV_LINK,
                ctypes.WINFUNCTYPE(
                    ctypes.c_int, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)
                ),
                ctypes.cast(self._pedido_de_link(), ctypes.c_void_p),
                ctypes.byref(erro),
            )
        if canal <= 0:
            raise RuntimeError(
                f"iv_start_av_link falhou: ret={canal} erro={erro.value}. "
                "Outra sessão (o SAFE_HOUSE, o Yoosee) pode estar com a câmera."
            )
        return canal

    def abrir(self, espera_da_descoberta_s: float = 5.0) -> None:
        """Sessão (a primeira vez) → descoberta na LAN → start_av_link."""
        with self._trava_do_canal:
            primeira = not _SESSAO_INICIADA
            if primeira:
                self._iniciar_sessao()

        if primeira:
            # A DLL acha a câmera na LAN sozinha, pelo device_id. Sem esperar,
            # o start_av_link sai antes de ela ter sido encontrada.
            time.sleep(espera_da_descoberta_s)
            canal = self._iniciar_link()
        else:
            # Sessão já de pé: a descoberta está rodando desde o início. Se
            # esta câmera ainda não foi achada, espera a mesma janela e tenta
            # de novo — uma vez.
            try:
                canal = self._iniciar_link()
            except RuntimeError:
                time.sleep(espera_da_descoberta_s)
                canal = self._iniciar_link()
        with self._trava_do_canal:
            self._canal = canal

    def fechar(self) -> None:
        """Fecha o link. Espera uma leitura em andamento terminar — ver módulo."""
        with self._trava_do_canal:
            if self._canal is None:
                return
            self._chamar(
                RVA_STOP_AV_LINK, ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_int), self._canal
            )
            self._canal = None

    def mover(self, direcao: str) -> int:
        """Um passo de PTZ, igual a um clique no Yoosee.exe. 0 = aceito.

        O passo é do firmware; mover mais longe é mandar de novo, e quem dita
        o ritmo é quem chama (esta câmera já parou de responder a tudo sob
        rajada — MASTER_PLAN §1).
        """
        if direcao not in PTZ:
            raise ValueError(f"direção desconhecida: {direcao}")
        quadro = enquadrar_user_data(PTZ[direcao])
        buf = (ctypes.c_ubyte * len(quadro)).from_buffer_copy(quadro)
        with self._trava_do_canal:
            if self._canal is None:
                raise RuntimeError("o canal da câmera não está aberto")
            return self._chamar(
                RVA_SEND_USER_DATA_LINK_CHN,
                ctypes.WINFUNCTYPE(ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.c_short),
                self._canal,
                ctypes.cast(buf, ctypes.c_void_p),
                len(quadro),
            )

    def ler(self) -> tuple[int, list[bytes]]:
        """Uma leitura do canal: bytes lidos e os registros completos que houver.

        Os bytes voltam à parte porque "li, mas o registro ainda está pela
        metade" e "não havia nada" pedem coisas diferentes do laço: o primeiro
        lê de novo na hora, o segundo dorme. Dormir no primeiro caso é atraso
        gratuito no vídeo.

        Zero com o canal fechado: sair do laço durante o `fechar` é o caminho
        normal de encerramento, não um erro.
        """
        with self._trava_do_canal:
            if self._canal is None:
                return 0, []
            lidos = self._chamar(
                RVA_GET_DATA_LINK_CHN,
                ctypes.WINFUNCTYPE(
                    ctypes.c_int, ctypes.c_int, ctypes.c_void_p, ctypes.c_int, ctypes.c_int
                ),
                self._canal,
                ctypes.cast(self._leitura, ctypes.c_void_p),
                len(self._leitura),
                1,
            )
            if lidos > 0:
                self._acumulado.extend(bytes(self._leitura[:lidos]))
        if lidos <= 0:
            return 0, []
        return lidos, separar_registros(self._acumulado)
