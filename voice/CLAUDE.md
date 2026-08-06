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
└── service/       # FastAPI expondo o pipeline
```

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

**O agente responde em português.** "Britânico" aqui é jeito, não sotaque: em português não existe timbre britânico, e forçar um rende sotaque estrangeiro ruim. A sensação de Jarvis — tratamento formal, concisão, ironia seca — vem do prompt da persona em `apps/api`. Ver §Personalidade vs. voz.

### Inegociáveis

1. **`voices/` está no `.gitignore`.** Pesos de modelo de voz e áudio de treino nunca entram no Git — nem em commit que "depois a gente remove", porque o histórico persiste.
2. **`publica` é o padrão.** Se `VOICE_PROFILE` não estiver definida, o sistema usa a voz genérica. Nunca o contrário.
3. **Nenhuma referência à voz privada fora de `tts/engines/`.** Nada de caminho hardcoded em script de demo, README ou exemplo.
4. **O identificador da voz ativa é exposto pela API** e mostrado no painel, para não haver dúvida durante gravações.

### Sobre o material de treino

A clonagem parte de áudio que **você possui legalmente**. Não é papel deste repositório contornar proteção de mídia nem obter material de fontes não autorizadas — nenhum script aqui deve fazer isso.

Pipeline de preparação, dado que o áudio já está em mãos:

1. **Separação de voz** — `Demucs` ou UVR isolam a fala de música e efeitos. Filme é o pior caso possível: trilha, explosão e diálogo sobrepostos.
2. **Segmentação por locutor** — `pyannote.audio` separa quem fala o quê
3. **Filtragem de qualidade** — descarte trechos com música residual, reverb forte ou fala sobreposta. Amostra ruim piora o clone mais que amostra faltando.
4. **Normalização** — 22kHz ou 24kHz mono, loudness normalizada
5. **Volume necessário** — XTTS-v2 faz clonagem few-shot com **3–10 minutos de fala limpa**. Mais áudio sujo rende pior que menos áudio limpo.

> Se o resultado ficar aquém, o gargalo quase sempre é qualidade do áudio, não quantidade nem hiperparâmetro.

---

## Personalidade vs. voz

São coisas separadas, e a maior parte da sensação de "Jarvis" vem da **personalidade**, não do timbre: tratamento formal, concisão, ironia leve, relatórios proativos.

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

A execução no dispositivo fica **fora** do caminho crítico — o agente fala antes de a luz responder.

Acima disso o agente "parece travado" e a experiência degrada rápido. Prefira modelo menor com resposta rápida a modelo grande com resposta lenta — em assistente de voz, latência pesa mais que qualidade.
