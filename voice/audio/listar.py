"""Lista e escolhe os dispositivos de áudio.

    python -m voice.audio.listar              # mostra entradas e saídas
    python -m voice.audio.listar --escolher   # escolhe e grava no .env

Existe porque o índice do sounddevice muda quando qualquer aparelho conecta ou
desconecta — trocar a caixa pelo fone renumera a lista inteira. O `.env` guarda
um **pedaço do nome**, que sobrevive à renumeração.

Nenhuma escolha é obrigatória: campo vazio significa "use o que o Windows
estiver usando", que é o comportamento certo para quem alterna entre fone e
caixa o dia todo.
"""

from __future__ import annotations

import sys
from pathlib import Path

from .reproducao import pipeline_abre

RAIZ = Path(__file__).resolve().parents[2]
ENV = RAIZ / ".env"


def _oferecivel(dispositivo: dict, campo: str) -> bool:
    """Vale a pena mostrar este aparelho para quem vai escolher?

    Só entra na lista o que tem canal do lado certo **e** o que o pipeline
    consegue mesmo abrir. Oferecer um aparelho WDM-KS é oferecer um boot
    quebrado: o PortAudio não o abre como o pipeline pede, e quem clicou não tem como saber
    disso pelo nome. Ver `HOSTS_QUE_NAO_ABREM`.
    """
    if int(dispositivo[campo]) < 1:
        return False
    return pipeline_abre(dispositivo)


def inventario(entrada: bool) -> list[dict[str, object]]:
    """Os dispositivos de um lado, como o PortAudio os enxerga **agora**.

    Serve à listagem no terminal e ao que vai para o painel — uma função só,
    porque duas listas montadas em lugares diferentes divergem no dia em que
    alguém mexer numa delas.

    Depois de conectar um aparelho, chame `reinicializar_portaudio` antes:
    o PortAudio fotografa a lista ao inicializar e não a atualiza sozinho.
    """
    import sounddevice

    campo = "max_input_channels" if entrada else "max_output_channels"
    padrao = sounddevice.default.device[0 if entrada else 1]

    return [
        {
            "indice": indice,
            "nome": str(dispositivo["name"]),
            "canais": int(dispositivo[campo]),
            "padraoDoSistema": indice == padrao,
        }
        for indice, dispositivo in enumerate(sounddevice.query_devices())
        if _oferecivel(dispositivo, campo)
    ]


def _mostrar(titulo: str, entrada: bool) -> list[tuple[int, str, int, int]]:
    import sounddevice

    campo = "max_input_channels" if entrada else "max_output_channels"
    padrao = sounddevice.default.device[0 if entrada else 1]

    achados = [
        (
            indice,
            str(dispositivo["name"]),
            int(dispositivo[campo]),
            int(dispositivo["default_samplerate"]),
        )
        for indice, dispositivo in enumerate(sounddevice.query_devices())
        if _oferecivel(dispositivo, campo)
    ]

    print(f"\n{titulo}:\n")
    for indice, nome, canais, taxa in achados:
        marca = "  <- padrão do Windows" if indice == padrao else ""
        print(f"  [{indice:>2}] {nome}  ({canais}ch, {taxa}Hz){marca}")
    if not achados:
        print("  nenhum encontrado")
    return achados


def _perguntar(
    lado: str, achados: list[tuple[int, str, int, int]]
) -> str | None:
    """Devolve o pedaço de nome escolhido, ou `None` para seguir o Windows."""
    print(
        f"\nQual {lado}? Digite o número, ou Enter para seguir o padrão do "
        "Windows."
    )
    escolha = input("> ").strip()
    if escolha == "":
        return None

    if not escolha.isdigit():
        print("Não entendi. Nada foi alterado.")
        raise SystemExit(1)

    for indice, nome, _, _ in achados:
        if indice == int(escolha):
            # Grava o nome, não o índice: o índice muda amanhã.
            return nome

    print(f"[{escolha}] não está na lista. Nada foi alterado.")
    raise SystemExit(1)


def _gravar(valores: dict[str, str]) -> None:
    """Atualiza só as chaves pedidas, preservando o resto do arquivo."""
    if not ENV.is_file():
        print(
            f"\n{ENV} não existe. Copie o .env.example para .env e rode de novo."
        )
        raise SystemExit(1)

    linhas = ENV.read_text(encoding="utf-8").splitlines()
    restantes = dict(valores)

    for posicao, linha in enumerate(linhas):
        for chave in list(restantes):
            if linha.startswith(f"{chave}=") or linha.startswith(f"# {chave}="):
                linhas[posicao] = f"{chave}={restantes.pop(chave)}"
                break

    for chave, valor in restantes.items():
        linhas.append(f"{chave}={valor}")

    ENV.write_text("\n".join(linhas) + "\n", encoding="utf-8")


def main() -> int:
    try:
        import sounddevice  # noqa: F401
    except ImportError:
        print(
            "sounddevice não instalado. Rode: pip install -r voice/requirements.txt"
        )
        return 1

    entradas = _mostrar("Entradas (microfone)", entrada=True)
    saidas = _mostrar("Saídas (alto-falante)", entrada=False)

    if "--escolher" not in sys.argv:
        print(
            "\nPara escolher e gravar no .env:"
            "\n  python -m voice.audio.listar --escolher\n"
        )
        return 0

    entrada = _perguntar("entrada", entradas)
    saida = _perguntar("saída", saidas)

    _gravar({"VOICE_ENTRADA": entrada or "", "VOICE_SAIDA": saida or ""})

    print("\nGravado no .env:")
    print(f"  VOICE_ENTRADA={entrada or ''}  {'(padrão do Windows)' if not entrada else ''}")
    print(f"  VOICE_SAIDA={saida or ''}  {'(padrão do Windows)' if not saida else ''}")
    print("\nSuba de novo com `pnpm dev`.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
