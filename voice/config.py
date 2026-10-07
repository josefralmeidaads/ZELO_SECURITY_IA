"""Configuração do pipeline de voz, lida do ambiente.

Regra do voice/CLAUDE.md: a escolha de voz vem de variável de ambiente,
nunca de edição de código. `publica` é o padrão — se `VOICE_PROFILE` não
estiver definida, o sistema usa a voz genérica. Nunca o contrário.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Literal

PerfilDeVoz = Literal["publica", "privada"]

# openWakeWord e faster-whisper trabalham em 16kHz mono.
TAXA_DE_AMOSTRAGEM = 16_000

# openWakeWord consome quadros de 80ms.
AMOSTRAS_POR_QUADRO = 1_280


class PerfilDeVozInvalido(ValueError):
    """VOICE_PROFILE com valor que não existe."""


@dataclass(frozen=True, slots=True)
class Config:
    perfil_de_voz: PerfilDeVoz
    wake_modelo: str
    wake_limiar: float
    wake_verificador: str | None
    stt_modelo: str
    stt_idioma: str
    stt_device: str
    voz_modelo_publico: str
    ponte_voz_url: str
    voz_saida: str | None
    voz_entrada: str | None
    api_url: str
    api_token: str
    # Perfil da máquina (2026-10-03, docs/teste-performance.md). Sem escuta,
    # o pipeline só fala os avisos: nada de microfone, wake word ou Whisper.
    escuta: bool = True
    # Processadores lógicos a que o pipeline fica preso — a emulação de um
    # i3/i5 pelo painel. 0 = todos.
    nucleos: int = 0
    # Branch aux (2026-10-07): o Piper só carrega na primeira fala, e volta a
    # soltar a memória depois de tanto tempo calado (0 = nunca). O perfil
    # `essencial` só fala avisos: eram ~750 MB residentes para quase nada.
    voz_preguicosa: bool = False
    voz_descarregar_apos_s: float = 0.0

    @property
    def voz_privada_ativa(self) -> bool:
        return self.perfil_de_voz == "privada"


def carregar(ambiente: dict[str, str] | None = None) -> Config:
    if ambiente is None:
        # O `.env` da raiz não chega ao processo sozinho. Ver voice/ambiente.py.
        from .ambiente import carregar_dotenv

        carregar_dotenv()

    env = os.environ if ambiente is None else ambiente

    perfil = env.get("VOICE_PROFILE", "publica").strip().lower()
    if perfil not in ("publica", "privada"):
        raise PerfilDeVozInvalido(
            f'VOICE_PROFILE="{perfil}" não existe. Use "publica" ou "privada". '
            "Na dúvida, deixe vazio: o padrão é publica."
        )

    verificador = env.get("WAKE_VERIFICADOR", "").strip()

    return Config(
        perfil_de_voz=perfil,  # type: ignore[arg-type]  # validado acima
        wake_modelo=env.get("WAKE_MODELO", "hey_jarvis").strip(),
        wake_limiar=float(env.get("WAKE_LIMIAR", "0.5")),
        wake_verificador=verificador or None,
        stt_modelo=env.get("STT_MODELO", "small").strip(),
        stt_idioma=env.get("STT_IDIOMA", "pt").strip(),
        stt_device=env.get("STT_DEVICE", "cuda").strip(),
        voz_modelo_publico=env.get(
            "VOICE_MODELO_PUBLICO", "pt_BR-faber-medium"
        ).strip(),
        # Onde a ponte da voz privada atende. O caminho do áudio de referência
        # NÃO passa por aqui de propósito (voice/CLAUDE.md, inegociável 3):
        # quem o conhece é a ponte, que roda noutro processo e o recebe do
        # `.env`. Este processo só sabe de uma URL local.
        #
        # D5 de novo: a ponte também só escuta em 127.0.0.1.
        ponte_voz_url=env.get(
            "PONTE_VOZ_URL", "http://127.0.0.1:8788"
        ).strip(),
        # Pedaço do nome do dispositivo de saída, ou índice. Vazio = padrão do
        # sistema. Por nome porque o índice muda quando algo conecta, e caixa
        # Bluetooth desconecta o tempo todo.
        voz_saida=(env.get("VOICE_SAIDA", "").strip() or None),
        voz_entrada=(env.get("VOICE_ENTRADA", "").strip() or None),
        # D5: a API vive em 127.0.0.1. O pipeline de voz roda na mesma máquina.
        api_url=env.get("API_URL", "http://127.0.0.1:3333").strip(),
        # Vazio no uso normal: a API só cobra token quando está exposta, e por
        # padrão nem de quem vem da própria máquina. Atrás de um proxy — o
        # `tailscale serve` faz tudo chegar como loopback — ela passa a cobrar
        # de todo mundo, e o pipeline precisa apresentar.
        api_token=env.get("API_TOKEN", "").strip(),
        # Quem define é o `infra/dev.mjs`, pelo perfil escolhido no painel.
        escuta=env.get("VOICE_ESCUTA", "ligada").strip().lower() != "desligada",
        nucleos=int(env.get("VOICE_NUCLEOS", "0").strip() or 0),
        voz_preguicosa=env.get("VOICE_CARGA_PREGUICOSA", "").strip().lower()
        in ("1", "ligada", "ligado", "sim"),
        voz_descarregar_apos_s=float(
            env.get("VOICE_DESCARREGAR_APOS_S", "0").strip() or 0
        ),
    )


def frase_de_ativacao(modelo: str) -> str:
    """O que dizer para ativar, pelo nome do modelo: `hey_jarvis` → "hey jarvis",
    `.../ei_zelo.onnx` → "ei zelo". É o que os avisos de "diga …" mostram — a
    palavra que funciona, e não a que se gostaria que funcionasse.
    """
    nome = modelo.replace("\\", "/").rsplit("/", 1)[-1]
    nome = nome.rsplit(".", 1)[0] if nome.endswith((".onnx", ".tflite")) else nome
    return nome.replace("_", " ").strip() or "ei zelo"
