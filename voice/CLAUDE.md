# voice — CLAUDE.md

Pipeline de voz: palavra de ativação, transcrição e síntese. Python.

**Fora do Turborepo** — não adicione ao `pnpm-workspace.yaml`. Comunica-se com a API por HTTP/WebSocket.

Regras globais: `CLAUDE.md` da raiz.

---

## Estrutura

```
voice/
├── wake/          # detecção de palavra de ativação
├── stt/           # fala → texto
├── tts/           # texto → fala
│   ├── engines/   # implementações (piper, xtts, ...)
│   └── voices/    # ⚠️ NUNCA versionado — ver abaixo
├── audio/         # captura, VAD, pré-processamento
├── ponte_xtts.py  # a voz privada, em processo e venv próprios (D23)
├── bancada_xtts.py# medição do gate de D6
└── service/       # FastAPI expondo o pipeline
```

**Dois ambientes Python, de propósito.** `voice/.venv` roda o pipeline;
`voice/.venv-xtts` (`requirements-xtts.txt`) roda só a voz privada. O
coqui-tts arrasta torch, transformers e numba e rebaixa o numpy — instalado
junto, um `pip install` da voz privada poderia quebrar a pública. Ver D23.

---

## Componentes

| Etapa | Ferramenta | Nota |
|---|---|---|
| Wake word | **openWakeWord** ou **Porcupine** | Porcupine já traz "Jarvis" pronto como palavra de ativação |
| VAD | **Silero VAD** | corta silêncio antes do STT, economiza muito processamento |
| STT | **faster-whisper** | roda na RTX 5070; modelo `medium` ou `large-v3` |
| TTS | **Piper** (rápido) ou **XTTS-v2** (qualidade) | ver seção de vozes |

Rode o wake word em CPU e mantenha o STT carregado em GPU — carregar o modelo a cada ativação adiciona segundos de latência perceptível.

---

## Vozes — regras rígidas

O projeto usa **duas vozes**, escolhidas por variável de ambiente (`VOICE_PROFILE`):

- `publica` — voz TTS genérica: Piper `pt_BR-faber-medium`. **Padrão.**
- `privada` — voz clonada, uso doméstico exclusivo

**O agente responde em português.** "Britânico" aqui é jeito, não sotaque: em português não existe timbre britânico, e forçar um rende sotaque estrangeiro ruim. A sensação de Zelo — tratamento formal, concisão, ironia seca — vem do prompt da persona em `apps/api`. Ver §Personalidade vs. voz.

### Inegociáveis

1. **`voices/` está no `.gitignore`.** Pesos de modelo de voz e áudio de treino nunca entram no Git — nem em commit que "depois a gente remove", porque o histórico persiste.
2. **`publica` é o padrão.** Se `VOICE_PROFILE` não estiver definida, o sistema usa a voz genérica. Nunca o contrário.
3. **Nenhuma referência à voz privada fora de `tts/engines/`.** Nada de caminho hardcoded em script de demo, README ou exemplo. O caminho do áudio de referência não existe em código nenhum — vem de `VOICE_REFERENCIA` no `.env` e só a ponte o recebe.
4. **O identificador da voz ativa é exposto pela API** e mostrado no painel, para não haver dúvida durante gravações. Ele é o perfil (`piper:pt_BR-faber-medium`, `xtts:privada`), nunca o arquivo.

### Como alternar

Três linhas no `.env`, e `pnpm dev`:

```
VOICE_PROFILE=privada
VOICE_REFERENCIA=./voice/tts/voices/referencia-privada.wav
COQUI_TOS_AGREED=1
```

Voltar é `VOICE_PROFILE=publica`. Nada mais muda — o `pnpm dev` só sobe a
ponte do XTTS quando o perfil pede, e recusa a subir dizendo o que falta.

**Não existe botão no painel, e isso é decisão.** O painel mostra qual voz
está ativa; trocar exige um ato deliberado fora dele. É o mesmo raciocínio do
`planejamento.md:49`: o padrão inverso falha na primeira distração.

### Sobre o material de treino

A clonagem parte de áudio que **você possui legalmente**. Não é papel deste repositório contornar proteção de mídia nem obter material de fontes não autorizadas — nenhum script aqui deve fazer isso.

**Para gravar a própria voz**, `voice/gravar_referencia.py` faz o caminho
inteiro: mede o ruído da sala, grava frase a frase em 24kHz mono, reprova
tomada estourada ou baixa demais, apara silêncio e normaliza o pico. O destino
sai de `--saida` ou de `VOICE_REFERENCIA` — sem padrão, pelo inegociável 3.
Gravado assim, o pipeline abaixo não é necessário: ele existe para áudio que
veio de outra fonte.

Pipeline de preparação, dado que o áudio já está em mãos:

1. **Separação de voz** — `Demucs` ou UVR isolam a fala de música e efeitos. Filme é o pior caso possível: trilha, explosão e diálogo sobrepostos.
2. **Segmentação por locutor** — `pyannote.audio` separa quem fala o quê
3. **Filtragem de qualidade** — descarte trechos com música residual, reverb forte ou fala sobreposta. Amostra ruim piora o clone mais que amostra faltando.
4. **Normalização** — 22kHz ou 24kHz mono, loudness normalizada
5. **Volume necessário** — XTTS-v2 faz clonagem few-shot com **3–10 minutos de fala limpa**. Mais áudio sujo rende pior que menos áudio limpo.

> Se o resultado ficar aquém, o gargalo quase sempre é qualidade do áudio, não quantidade nem hiperparâmetro.

---

## Personalidade vs. voz

São coisas separadas, e a maior parte da sensação de "Zelo" vem da **personalidade**, não do timbre: tratamento formal, concisão, ironia leve, relatórios proativos.

Isso vive no prompt da persona em `apps/api`, não aqui. A camada de voz só sintetiza o texto que recebe.

Teste a persona com a voz `publica` antes de investir na clonagem — é comum já estar satisfeito nesse ponto.

---

## Latência — orçamento alvo

| Etapa | Alvo |
|---|---|
| Wake word → início da captura | < 200ms |
| Fim da fala (VAD) → transcrição | < 800ms |
| LLM → primeira palavra da resposta | < 1,5s |
| **TTS → primeira amostra de áudio** | **< 300ms** |
| **Total percebido** | **< 2,9s** |

Medido nesta máquina (D22, D23): Piper 56ms de mediana; XTTS-v2 152ms
através da ponte, com `stream_chunk_size=10`. O padrão 20 do coqui dá 272ms e
estoura no pior caso — não use.

Isso só vale porque a síntese **transmite**: `sintetizar_em_pedacos` entrega o
primeiro pedaço sem esperar a frase fechar. Quem sintetizar frase inteira
antes de tocar paga o áudio todo dividido pelo RTF (2,9x no XTTS) e joga o
orçamento fora.

A execução no dispositivo fica **fora** do caminho crítico — o agente fala antes de a luz responder.

Acima disso o agente "parece travado" e a experiência degrada rápido. Prefira modelo menor com resposta rápida a modelo grande com resposta lenta — em assistente de voz, latência pesa mais que qualidade.

---

## Perfil essencial (2026-10-08)

Decisão do Jose: no `essencial` a voz **fica só para falar os avisos** (o
`so_avisos` de `principal.py`, como já é hoje): o Piper fala as frases e toca
a campainha e a sirene nas caixas do PC. **Escuta não existe** — nem
microfone, nem Whisper, nem wake word. O `faster_whisper` e o `openwakeword`
só são importados quando há escuta; mantenha assim, para o modo só avisos não
carregar nem exigir os dois.

- `requirements-essencial.txt` instala só o que o modo só avisos usa (sem
  Whisper, wake word e as bibliotecas CUDA).
- `VOICE_CARGA_PREGUICOSA` e `VOICE_DESCARREGAR_APOS_S` (Piper só na primeira
  fala, solto depois de calado) estão na branch aux, desligados; o sábado
  (2026-10-10) mede se valem para o `essencial`.

Spec: `docs/essencial/specs/E2-servicos.md`.
