"""Ponte entre o orquestrador e as lâmpadas Tuya na LAN.

D21 (docs/decisoes.md): existe porque o TuyAPI do Node para no protocolo 3.3 e
esta casa tem lâmpada 3.5. Portar a negociação de sessão AES-GCM para
TypeScript seria criptografia escrita à mão — onde se erra caro.

**A conexão é persistente de propósito.** Medido: sessão nova custa 1026ms,
sessão viva custa 96ms. Um script por comando jogaria fora justamente isso.

Só stdlib além do `tinytuya`: um `http.server` numa thread resolve, e trazer
FastAPI para três rotas seria peso sem contrapartida.

    python -m integrations.tuya.ponte
"""

from __future__ import annotations

import json
import sys
import threading
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

# UTF-8 na saída: escrevendo num pipe, o Python cai para a codepage do
# sistema e morre no primeiro acento. Mesmo motivo de voice/principal.py.
for _fluxo in (sys.stdout, sys.stderr):
    if hasattr(_fluxo, "reconfigure"):
        _fluxo.reconfigure(encoding="utf-8", errors="replace")

RAIZ = Path(__file__).resolve().parent
CASA = RAIZ / "casa.json"

# Datapoint de liga/desliga nas lâmpadas Tuya (categoria `dj`).
LIGA_DESLIGA = "20"


class CasaIndisponivel(RuntimeError):
    """Configuração ausente ou ilegível."""


@dataclass(frozen=True, slots=True)
class Aparelho:
    id: str
    nome: str
    comodo: str
    tipo: str
    ip: str
    chave: str
    versao: float


def carregar_casa() -> tuple[list[Aparelho], list[dict[str, Any]]]:
    if not CASA.is_file():
        raise CasaIndisponivel(
            f"{CASA} não existe.\n"
            f"Copie {CASA.with_name('casa.exemplo.json')} para casa.json e preencha.\n"
            "O arquivo fica fora do Git: local_key é credencial."
        )

    dados = json.loads(CASA.read_text(encoding="utf-8"))
    aparelhos = [
        Aparelho(
            id=item["id"],
            nome=item["nome"],
            comodo=item["comodo"],
            tipo=item.get("tipo", "luz"),
            ip=item["ip"],
            chave=item["chave"],
            versao=float(item.get("versao", 3.5)),
        )
        for item in dados["dispositivos"]
    ]

    # As rotinas passam adiante como vieram: quem as interpreta é o domínio,
    # do outro lado. Esta ponte não decide o que "boa noite" significa.
    return aparelhos, list(dados.get("rotinas", []))


class Lampadas:
    """Conexões vivas, uma por aparelho, protegidas por lock.

    O `tinytuya` não é seguro para uso concorrente na mesma conexão: dois
    comandos simultâneos embaralham a sessão e o segundo volta com lixo. O
    lock por aparelho serializa sem bloquear a casa inteira.
    """

    def __init__(self, aparelhos: list[Aparelho]) -> None:
        import tinytuya

        self._tinytuya = tinytuya
        self._aparelhos = {aparelho.id: aparelho for aparelho in aparelhos}
        self._conexoes: dict[str, Any] = {}
        self._travas = {aparelho.id: threading.Lock() for aparelho in aparelhos}

    def _conexao(self, aparelho: Aparelho) -> Any:  # noqa: ANN401
        existente = self._conexoes.get(aparelho.id)
        if existente is not None:
            return existente

        lampada = self._tinytuya.BulbDevice(aparelho.id, aparelho.ip, aparelho.chave)
        lampada.set_version(aparelho.versao)
        lampada.set_socketPersistent(True)
        lampada.set_socketTimeout(5)
        self._conexoes[aparelho.id] = lampada
        return lampada

    def _esquecer(self, id_do_aparelho: str) -> None:
        """Descarta a conexão para a próxima tentativa reconectar.

        Lâmpada que reinicia ou muda de IP deixa a sessão inválida, e insistir
        nela devolve timeout para sempre.
        """
        conexao = self._conexoes.pop(id_do_aparelho, None)
        if conexao is not None:
            try:
                conexao.close()
            except Exception:  # noqa: BLE001
                pass

    def listar(self) -> list[dict[str, Any]]:
        saida = []
        for aparelho in self._aparelhos.values():
            ligado, alcancavel = self._estado(aparelho)
            saida.append(
                {
                    "id": aparelho.id,
                    "nome": aparelho.nome,
                    "comodo": aparelho.comodo,
                    "tipo": aparelho.tipo,
                    "ligado": ligado,
                    "alcancavel": alcancavel,
                }
            )
        return saida

    def _estado(self, aparelho: Aparelho) -> tuple[bool, bool]:
        with self._travas[aparelho.id]:
            try:
                resposta = self._conexao(aparelho).status()
            except Exception:  # noqa: BLE001 — rede é imprevisível por natureza
                self._esquecer(aparelho.id)
                return False, False

        dps = resposta.get("dps") if isinstance(resposta, dict) else None
        if not dps:
            self._esquecer(aparelho.id)
            return False, False
        return bool(dps.get(LIGA_DESLIGA, False)), True

    def aplicar(self, id_do_aparelho: str, ligar: bool) -> dict[str, Any]:
        """Aplica e **confirma lendo** — D21.

        O que volta é o que a lâmpada respondeu, não o que se pediu. Adapter
        otimista que devolve "ligado" porque enviou o comando é o defeito que
        o teste do `ControladorFalso` já cobre.
        """
        aparelho = self._aparelhos.get(id_do_aparelho)
        if aparelho is None:
            return {"ligado": False, "alcancavel": False, "erro": "desconhecido"}

        with self._travas[aparelho.id]:
            try:
                self._conexao(aparelho).set_value(LIGA_DESLIGA, ligar)
            except Exception:  # noqa: BLE001
                self._esquecer(aparelho.id)
                return {"ligado": False, "alcancavel": False}

        ligado, alcancavel = self._estado(aparelho)
        return {"ligado": ligado, "alcancavel": alcancavel}


def criar_handler(
    lampadas: Lampadas, rotinas: list[dict[str, Any]]
) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def _responder(self, codigo: int, corpo: Any) -> None:  # noqa: ANN401
            dados = json.dumps(corpo).encode("utf-8")
            self.send_response(codigo)
            self.send_header("content-type", "application/json; charset=utf-8")
            self.send_header("content-length", str(len(dados)))
            self.end_headers()
            self.wfile.write(dados)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/saude":
                self._responder(200, {"ok": True})
            elif self.path == "/dispositivos":
                self._responder(200, {"dispositivos": lampadas.listar()})
            elif self.path == "/rotinas":
                self._responder(200, {"rotinas": rotinas})
            else:
                self._responder(404, {"erro": "rota desconhecida"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/comando":
                self._responder(404, {"erro": "rota desconhecida"})
                return

            tamanho = int(self.headers.get("content-length", "0"))
            try:
                pedido = json.loads(self.rfile.read(tamanho))
                resultado = lampadas.aplicar(
                    pedido["dispositivoId"], bool(pedido["ligar"])
                )
            except (KeyError, ValueError, json.JSONDecodeError) as erro:
                self._responder(400, {"erro": str(erro)})
                return

            self._responder(200, resultado)

        def log_message(self, *_args: Any) -> None:  # noqa: ANN401
            """Silêncio. O orquestrador já registra a interação inteira."""

    return Handler


class ServidorSilencioso(ThreadingHTTPServer):
    """Cliente que fecha a conexão não é erro.

    Com `HTTP/1.1` e keep-alive, todo cliente que encerra deixa um
    `ConnectionResetError` subindo pelo socketserver, que imprime um traceback
    de vinte linhas. No terminal compartilhado do `pnpm dev` isso afoga a saída
    da voz — e não indica problema nenhum.
    """

    def handle_error(self, request: Any, client_address: Any) -> None:  # noqa: ANN401
        erro = sys.exc_info()[1]
        if isinstance(erro, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


def main() -> int:
    try:
        aparelhos, rotinas = carregar_casa()
    except (CasaIndisponivel, KeyError, json.JSONDecodeError) as erro:
        print(f"\n{erro}\n", file=sys.stderr)
        return 1

    lampadas = Lampadas(aparelhos)
    porta = 8787

    # D5 vale aqui também: 127.0.0.1. Esta ponte controla a casa e não tem
    # autenticação nenhuma — não pode existir na rede.
    servidor = ServidorSilencioso(
        ("127.0.0.1", porta), criar_handler(lampadas, rotinas)
    )

    print(f"ponte tuya em http://127.0.0.1:{porta}")
    for aparelho in aparelhos:
        print(f"  {aparelho.nome} ({aparelho.comodo}) em {aparelho.ip}")
    for rotina in rotinas:
        frases = ", ".join(rotina.get("frases", []))
        print(f"  rotina \"{rotina.get('nome')}\": {frases}")

    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
