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

    @property
    def voz_privada_ativa(self) -> bool:
        return self.perfil_de_voz == "privada"


def carregar(ambiente: dict[str, str] | None = None) -> Config:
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
    )
