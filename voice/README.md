# voice/

Stack Python do pipeline de voz. **Fora do Turborepo de propósito** — ver `CLAUDE.md` na raiz.

Vazio até a fase 1. O que entra aqui, na ordem:

| Fase | Entrega | Ferramenta |
|---|---|---|
| 1 | Wake word | openWakeWord — modelo `hey_jarvis` **pré-treinado**, sem treino necessário |
| 1 | Verificador de locutor | *custom verifier model* do openWakeWord, treinado com poucas amostras da sua voz |
| 1 | STT | faster-whisper, idioma fixo em `pt` (sem detecção — economiza latência) |
| 3 | TTS | Piper, voz `pt_BR-faber-medium` |
| 8 | Voz privada | adapter alternativo, com gate de latência da D6 |

## Regras que valem desde já

**Pesos e áudio nunca entram no Git.** Já bloqueados no `.gitignore` da raiz: `*.onnx`, `*.pth`, `*.wav`, `voice/modelos/`, `voice/dados/`. Histórico de Git não esquece — por isso o bloqueio veio antes do primeiro arquivo.

**A voz é escolhida por variável de ambiente** (`VOZ_ADAPTER`), nunca por edição de código. `publica` é o padrão. Isso é o que impede a voz privada de vazar numa gravação por distração.

**Britânico aqui é jeito, não sotaque.** O agente responde em português com `pt_BR-faber-medium`. A personalidade Jarvis — tratamento formal, respostas curtas, ironia seca — vive no prompt do LLM, não no timbre. `planejamento.md` §3 já defendia isso: a sensação vem da personalidade.

## Latência

O orçamento da D6 é 2,9s percebidos, e este diretório responde por três das cinco etapas:

| Etapa | Alvo |
|---|---|
| Wake word → captura | < 200ms |
| Fim da fala → transcrição | < 800ms |
| TTS → primeira amostra | < 300ms |

Modelos ficam **carregados em memória**, nunca sob demanda.
