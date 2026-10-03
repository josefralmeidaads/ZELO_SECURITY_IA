# infra — CLAUDE.md

Ambiente, execução e hardware. Regras globais: `CLAUDE.md` da raiz.

---

## Topologia

```
┌─────────────────── PC (Windows, RTX 5070) ────────────────────┐
│  voice/ (Python)  ──  apps/api (Node)  ──  apps/web (Vite)    │
│       │                     │                                  │
│   Ollama (LLM local)    SQLite/Postgres                        │
└────────────────────────────┬───────────────────────────────────┘
                             │ LAN
                    ┌────────▼────────┐        ┌──────────────┐
                    │ Home Assistant  │───────►│ Luzes Tuya   │
                    └─────────────────┘        └──────────────┘
                             ▲
                    ┌────────┴────────┐
                    │ Satélites áudio │  (fase 8)
                    └─────────────────┘
```

LLM em nuvem, quando acionado, sai daqui — sempre passando pelo `AutorizadorDeCompartilhamento` se houver dado pessoal no contexto.

---

## Ambiente de desenvolvimento

Windows com WSL2 é o caminho mais previsível: o stack Python de áudio e ML tem muito menos atrito no Linux, e a GPU funciona via WSL2 com driver NVIDIA atualizado.

- **PyTorch com CUDA 12.8+** — RTX 5070 é Blackwell; builds com CUDA 12.1 não reconhecem `sm_120`
- Home Assistant em container Docker
- Ollama nativo ou em container, com acesso à GPU

---

## Perfil da máquina (2026-10-03)

O `dev.mjs` lê `apps/api/dados/perfil-da-maquina.json` (gravado pelo painel,
camada "máquina", atalho `m`) e passa a cada peça as variáveis do perfil:
`baixo` (só YOLO, sem Ollama e sem escuta), `medio` (+ escuta), `alto` (+
Ollama 3B), `ultra` (tudo, como sempre). **Sem o arquivo, nada muda.**

O arquivo é **vigiado**: gravar outro perfil derruba e sobe de novo câmera,
API e voz, na ordem do boot (`trocarPerfil`). A casa e o painel ficam. Filho
derrubado de propósito vai para `parados` e não conta como queda. Números e
regras: `docs/teste-performance.md`.

---

## Hardware de captura

O PC é o servidor. Cada cômodo precisa de microfone e alto-falante:

| Opção                      | Nota                                            |
| -------------------------- | ----------------------------------------------- |
| **ESP32-S3-BOX**           | Feito para isso, integra bem com Home Assistant |
| **Raspberry Pi + mic USB** | Mais flexível, mais caro                        |
| **Celular antigo**         | Zero custo para prototipar                      |

Comece com o microfone do próprio PC nas fases 1–6. Satélites só na fase 8 — resolver captura multi-cômodo antes do pipeline funcionar é otimização prematura.

**Qualidade de microfone importa mais que modelo de STT.** Mic com array e cancelamento de eco muda mais a taxa de acerto do wake word que trocar `medium` por `large-v3`.

---

## Segredos

- `local_key` e `device_id` dos dispositivos Tuya
- Tokens do Home Assistant
- Chaves de API de LLM em nuvem

Tudo em `.env` fora do Git, com `.env.example` documentando as variáveis sem valores.

---

## O que NÃO versionar

```
voice/tts/voices/     # pesos de modelo de voz
voice/**/datasets/    # áudio de treino
.env
artifacts/
data/memoria*         # banco com fatos pessoais
```

Isso não é organização — é a proteção que impede material privado e dados pessoais de virarem públicos num commit. Configure **antes do primeiro commit**, não depois.

---

## Observabilidade

- **latência por etapa** (wake → STT → LLM → TTS) — identifica o gargalo real
- **falsos positivos do wake word** — ativação sem ninguém falando é o que mais incomoda no dia a dia
- **taxa de desambiguação** — se sobe, o problema costuma estar na nomeação dos dispositivos
- **falhas de dispositivo** — distingue problema de rede de problema de integração
- **saídas de dado pessoal para nuvem** — quantas, quais fatos, autorizadas ou negadas
