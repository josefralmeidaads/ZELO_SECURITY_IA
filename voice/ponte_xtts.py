r"""Ponte da voz privada — XTTS-v2 num processo separado, falando PCM por HTTP.

Existe pelo mesmo motivo da ponte da casa (D21), com um porquê diferente: lá o
Node não falava o protocolo da lâmpada; aqui os dois lados são Python, mas os
**ambientes** não podem ser o mesmo. O coqui-tts arrasta torch, transformers,
librosa, numba e tensorboard, e rebaixa o numpy. Instalar isso no venv das
fases 1–7 significaria que um `pip install` da voz privada pode quebrar a voz
pública — exatamente a dependência que `planejamento.md:139` existe para
impedir. O venv separado transforma essa garantia em estrutura, não em
disciplina.

**O modelo fica residente.** Carga a frio medida em 10,9s (D22). Um processo
por frase jogaria fora o gate inteiro.

**Os latentes do locutor vão para cache em disco.** Custam ~515ms e não mudam
enquanto a referência não muda; recalculá-los a cada boot é meio segundo de
espera por nada.

Roda no venv do XTTS, por caminho — não como módulo, porque `voice/__init__.py`
importa coisas que só existem no venv principal:

    $env:COQUI_TOS_AGREED='1'
    .\voice\.venv-xtts\Scripts\python.exe voice\ponte_xtts.py --referencia <wav>

A referência é obrigatória e não tem padrão. voice/CLAUDE.md, inegociável 3:
nenhum caminho para a voz privada hardcoded fora de `tts/engines/`. Quem sabe
onde ela está é o seu `.env`.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# UTF-8 na saída: escrevendo num pipe, o Python cai para a codepage do sistema
# e morre no primeiro acento. Mesmo motivo de integrations/tuya/ponte.py.
for _fluxo in (sys.stdout, sys.stderr):
    if hasattr(_fluxo, "reconfigure"):
        _fluxo.reconfigure(encoding="utf-8", errors="replace")

MODELO = "tts_models/multilingual/multi-dataset/xtts_v2"
TAXA = 24_000

# D22: o padrão 20 do coqui dá 272ms de mediana e 328ms de pior caso, contra o
# alvo de 300ms. Com 10 a mediana cai para 151ms e o RTF continua em 2,5x.
CHUNK_PADRAO = 10


class Voz:
    """O modelo carregado, com os latentes prontos e uma síntese por vez.

    O lock não é zelo: são 12GB de VRAM dividida com o faster-whisper, e duas
    inferências simultâneas competindo por ela rendem duas respostas lentas em
    vez de uma rápida. O agente fala uma frase de cada vez, de qualquer forma.
    """

    def __init__(self, referencia: Path, chunk: int) -> None:
        import torch

        self._torch = torch
        self._chunk = chunk
        self._lock = threading.Lock()

        if not torch.cuda.is_available():
            raise SystemExit(
                "sem CUDA. O gate de D22 vale para GPU; em CPU o XTTS não "
                "chega perto dos 300ms e a voz privada não deve subir."
            )

        self._corrigir_leitura_de_audio()

        from TTS.tts.configs.xtts_config import XttsConfig
        from TTS.tts.models.xtts import Xtts
        from TTS.utils.manage import ModelManager

        inicio = time.perf_counter()
        caminho, _, _ = ModelManager().download_model(MODELO)
        config = XttsConfig()
        config.load_json(str(Path(caminho) / "config.json"))
        self._modelo = Xtts.init_from_config(config)
        self._modelo.load_checkpoint(config, checkpoint_dir=str(caminho), eval=True)
        self._modelo.cuda()
        print(f"modelo residente ({(time.perf_counter() - inicio) * 1000:.0f}ms)")

        self._latentes, self._embedding = self._condicionar(referencia)

        # Primeira inferência compila kernels e aloca buffers; sem isto o
        # primeiro "hey jarvis" do dia paga por todos os outros.
        for pedaco in self._modelo.inference_stream(
            "Aquecimento.", "pt", self._latentes, self._embedding
        ):
            del pedaco
            break
        torch.cuda.synchronize()
        print(f"pronta. vram: {torch.cuda.memory_allocated() / 1e9:.2f} GB")

    @staticmethod
    def _corrigir_leitura_de_audio() -> None:
        """Lê a referência com soundfile em vez de torchaudio.

        Do torch 2.9 em diante o `torchaudio.load` delega para o torchcodec,
        que só carrega FFmpeg 4 a 7 — esta máquina tem a 8, e o carregamento
        morre com `libtorchcodec_core*.dll não encontrada`. A referência é um
        WAV, formato que o soundfile lê sem FFmpeg nenhum.

        Troca só a leitura do áudio-fonte. Não encosta na inferência.
        """
        import torch
        from TTS.tts.models import xtts as modulo_xtts

        def carregar(caminho, taxa_alvo):  # noqa: ANN001, ANN202
            import soundfile as sf
            import torchaudio

            dados, taxa = sf.read(str(caminho), dtype="float32", always_2d=True)
            audio = torch.from_numpy(dados.T)
            if audio.size(0) != 1:
                audio = audio.mean(dim=0, keepdim=True)
            if taxa != taxa_alvo:
                audio = torchaudio.functional.resample(audio, taxa, taxa_alvo)
            return audio.clip_(-1, 1)

        modulo_xtts.load_audio = carregar

    def _condicionar(self, referencia: Path):  # noqa: ANN202
        """Latentes do locutor, do cache quando a referência não mudou.

        A chave é tamanho + mtime do arquivo. Trocar a referência invalida
        sozinho, que é o caso que importa: gravar um áudio melhor e o agente
        continuar falando com o antigo seria uma depuração desagradável.
        """
        assinatura = [referencia.stat().st_size, int(referencia.stat().st_mtime)]
        cache = referencia.with_suffix(referencia.suffix + ".latentes")

        if cache.is_file():
            guardado = self._torch.load(cache, weights_only=True)
            if guardado.get("assinatura") == assinatura:
                print("latentes do cache")
                return guardado["gpt"].cuda(), guardado["locutor"].cuda()

        inicio = time.perf_counter()
        latentes, embedding = self._modelo.get_conditioning_latents(
            audio_path=[str(referencia)]
        )
        print(f"latentes calculados ({(time.perf_counter() - inicio) * 1000:.0f}ms)")

        self._torch.save(
            {
                "assinatura": assinatura,
                "gpt": latentes.cpu(),
                "locutor": embedding.cpu(),
            },
            cache,
        )
        return latentes, embedding

    def sintetizar(self, texto: str):  # noqa: ANN202
        """Gera int16 little-endian, pedaço a pedaço, enquanto ainda sintetiza."""
        import numpy as np

        with self._lock:
            for pedaco in self._modelo.inference_stream(
                texto, "pt", self._latentes, self._embedding,
                stream_chunk_size=self._chunk,
            ):
                amostras = pedaco.cpu().numpy()
                yield (np.clip(amostras, -1, 1) * 32767).astype("<i2").tobytes()


def criar_manipulador(voz: Voz, chunk: int):  # noqa: ANN202
    class Manipulador(BaseHTTPRequestHandler):
        # HTTP/1.1 para poder responder em `chunked`: o cliente precisa receber
        # o primeiro pedaço antes de a frase inteira existir, senão a ponte
        # devolve a latência que o gate acabou de economizar.
        protocol_version = "HTTP/1.1"

        def log_message(self, *_args: object) -> None:
            """Silêncio. Uma linha por frase sintetizada só suja o terminal."""

        def _json(self, codigo: int, corpo: dict[str, object]) -> None:
            dados = json.dumps(corpo, ensure_ascii=False).encode("utf-8")
            self.send_response(codigo)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(dados)))
            self.end_headers()
            self.wfile.write(dados)

        def do_GET(self) -> None:  # noqa: N802
            if self.path != "/saude":
                self._json(404, {"erro": "rota desconhecida"})
                return
            # `voz` é o identificador que aparece no painel. É o perfil, nunca
            # o arquivo — voice/CLAUDE.md §4 pede que a voz ativa seja visível,
            # não que o caminho dela seja.
            self._json(200, {"pronta": True, "voz": "xtts:privada",
                             "taxa": TAXA, "chunk": chunk})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/falar":
                self._json(404, {"erro": "rota desconhecida"})
                return

            try:
                tamanho = int(self.headers.get("Content-Length", "0"))
                pedido = json.loads(self.rfile.read(tamanho) or b"{}")
                texto = str(pedido["texto"]).strip()
            except (KeyError, ValueError, json.JSONDecodeError):
                self._json(400, {"erro": 'esperava {"texto": "..."}'})
                return

            if not texto:
                self._json(400, {"erro": "texto vazio"})
                return

            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()

            try:
                for bloco in voz.sintetizar(texto):
                    self.wfile.write(f"{len(bloco):X}\r\n".encode("ascii"))
                    self.wfile.write(bloco)
                    self.wfile.write(b"\r\n")
                    self.wfile.flush()
                self.wfile.write(b"0\r\n\r\n")
            except (BrokenPipeError, ConnectionResetError):
                # O cliente desistiu no meio — acontece quando o agente é
                # interrompido. Não é erro da ponte.
                pass
            except Exception as erro:  # noqa: BLE001
                # Já respondemos 200; não há como virar 500. Encerra o corpo e
                # deixa o rastro no terminal, que é onde alguém vai procurar.
                print(f"falha ao sintetizar: {erro}", file=sys.stderr)
                self.wfile.write(b"0\r\n\r\n")

    return Manipulador


def principal() -> int:
    ap = argparse.ArgumentParser(description="Ponte da voz privada (XTTS-v2).")
    ap.add_argument("--referencia", required=True, type=Path)
    ap.add_argument("--porta", type=int, default=8788)
    ap.add_argument("--chunk", type=int, default=CHUNK_PADRAO)
    args = ap.parse_args()

    # Sem isto o ModelManager abre um prompt de licença no stdin e a ponte fica
    # pendurada em silêncio dentro do `pnpm dev`. Aceitar por conta própria não
    # é opção: a CPML é não comercial, e concordar é ato seu.
    if os.environ.get("COQUI_TOS_AGREED") != "1":
        print(
            "COQUI_TOS_AGREED não está definida.\n"
            "O XTTS-v2 é licenciado sob a CPML (não comercial). Para aceitar e "
            "seguir, defina COQUI_TOS_AGREED=1 no .env.",
            file=sys.stderr,
        )
        return 1

    if not args.referencia.is_file():
        print(
            f"referência não encontrada: {args.referencia}\n"
            "É um WAV com 3 a 10 minutos de fala limpa sua. Ele nunca entra no "
            "Git — voice/tts/voices/ está no .gitignore.",
            file=sys.stderr,
        )
        return 1

    voz = Voz(args.referencia, args.chunk)

    # D5 vale aqui também: só esta máquina fala com a ponte.
    servidor = ThreadingHTTPServer(("127.0.0.1", args.porta),
                                   criar_manipulador(voz, args.chunk))
    print(f"ponte da voz privada em http://127.0.0.1:{args.porta}")
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(principal())
