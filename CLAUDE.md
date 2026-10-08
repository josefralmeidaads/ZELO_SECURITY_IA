# CLAUDE.md

Contexto central do **ZELO_SECURITY_IA** — agente pessoal de voz com personalidade de mordomo britânico, que conhece o usuário e controla os dispositivos da casa.

Regras específicas ficam nos `CLAUDE.md` das subpastas — o Claude Code os carrega ao trabalhar nelas.

| Área                            | Arquivo                      |
| ------------------------------- | ---------------------------- |
| Painel web                      | `apps/web/CLAUDE.md`         |
| Orquestrador e domínio          | `apps/api/CLAUDE.md`         |
| Design system                   | `packages/ui/CLAUDE.md`      |
| Voz (wake word, STT, TTS)       | `voice/CLAUDE.md`            |
| Integrações de casa             | `integrations/CLAUDE.md`     |
| Infra e deploy                  | `infra/CLAUDE.md`            |
| Plano completo e justificativas | `docs/planejamento.md`       |
| Direção de UI/UX                | `docs/ui-referencia.md`      |
| Itens abertos fora do roadmap   | `docs/pendencias.md`         |
| **Perfil essencial (cliente)**  | `docs/essencial/BRIEFING.md` |

---

## O que é

Agente pessoal de voz que escuta uma palavra de ativação, entende comandos em linguagem natural, conversa, **lembra informações sobre o usuário** e controla dispositivos da casa (luzes Tuya hoje; qualquer equipamento compatível depois).

Roda **na máquina local** (RTX 5070). Nuvem é exceção, não padrão.

**Não é** um clone comercial da Alexa, não é serviço multi-usuário, não é produto para distribuição pública neste formato.

---

## Stack

| Camada       | Tecnologia                                                  |
| ------------ | ----------------------------------------------------------- |
| Monorepo     | Turborepo + pnpm workspaces                                 |
| Painel web   | React + Vite + TypeScript                                   |
| Estilo/UI    | Tailwind CSS + shadcn/ui                                    |
| Orquestrador | Node + Fastify + TypeScript (DDD)                           |
| Validação    | zod                                                         |
| Tempo real   | `@fastify/websocket`                                        |
| Voz          | Python — openWakeWord (`hey_jarvis`), faster-whisper, Piper |
| LLM          | **Ollama local** (padrão); nuvem sob autorização            |
| Casa         | Home Assistant + LocalTuya                                  |
| Persistência | **SQLite com WAL** (D11)                                    |
| Formatação   | Prettier no estilo Rocketseat + ESLint 10 flat              |

O agente **responde em português** com a voz Piper `pt_BR-faber-medium`. A personalidade britânica do Zelo — tratamento formal, respostas curtas, ironia seca — vive no **prompt**, não no timbre.

---

## Estrutura

```
ZELO_SECURITY_IA/
├── apps/
│   ├── web/            # painel de controle, histórico e memória
│   └── api/            # orquestrador (DDD)
├── packages/
│   ├── domain-core/    # entidades compartilhadas
│   ├── contracts/      # schemas zod
│   ├── ui/             # design system (shadcn)
│   └── config/         # eslint, tsconfig, tailwind
├── voice/              # Python — FORA do Turborepo
├── integrations/       # adapters de casa (HA, Tuya)
├── infra/
└── docs/
```

---

## Regra de dado pessoal — vale em todo o repositório

O agente guarda informações pessoais do usuário e as usa para responder melhor. Duas regras valem em qualquer camada:

1. **Ollama local é o padrão.** Nuvem é exceção, acionada quando a tarefa exige capacidade que o modelo local não entrega.
2. **Fato pessoal só sai da máquina com autorização pontual.** O agente pergunta antes, mostra o que vai enviar e para onde, e a autorização vale para aquela requisição — não para a sessão.

Nenhum caminho de código envia dado pessoal para fora sem passar pelo `AutorizadorDeCompartilhamento`. Adapter novo de LLM passa pelo mesmo portão.

Detalhes: `apps/api/CLAUDE.md`.

---

## Arquitetura — regra de ouro

**Dependency Inversion.** O domínio não conhece infraestrutura. Teste automatizado (dependency-cruiser) quebra o build se a seta for invertida — não desabilite.

Camadas, ports e agregados: `apps/api/CLAUDE.md`.

### O adapter de voz é plugável por design

`SintetizadorDeVoz` é uma port com pelo menos duas implementações: uma voz privada e uma voz pública genérica. A escolha vem de **variável de ambiente**, nunca de edição manual de código.

Isso não é preciosismo — é o mecanismo que impede a voz privada de vazar numa demo ou vídeo. Ver `voice/CLAUDE.md`.

---

## Convenções globais

- **pnpm** como gerenciador. Não usar npm ou yarn.
- TypeScript estrito. `any` só com justificativa em comentário.
- **Domínio escrito em português** (`Comando`, `Intencao`, `Dispositivo`, `Rotina`, `Sessao`, `Enunciado`, `FatoPessoal`, `Interacao`). Infraestrutura e libs em inglês.
- Formatação por **Prettier** (`.prettierrc.json`), no estilo do `@rocketseat/eslint-config`: 80 colunas, aspas simples, sem ponto e vírgula, trailing comma em tudo. O pacote da Rocketseat em si não entra — é `.eslintrc` com peer `eslint@^8` e empacota `@typescript-eslint@6`, que suporta TypeScript `<5.4`.
- `pnpm verificar` roda formato, lint, typecheck, teste e arquitetura. É o que o CI roda.
- Erros de domínio são classes em `domain/errors/`, nunca strings soltas.
- Commits em português, imperativo ("adiciona detector de palavra de ativação").

---

## Roadmap

Revisado em `docs/decisoes.md`. A ordem prioriza **ver o agente conversando antes de integrar a casa**.

| Fase | Entrega                                                                 | Depende de |
| ---- | ----------------------------------------------------------------------- | ---------- |
| 0    | Scaffold, CI, lint, teste de arquitetura, bind local, tokens de design  | —          |
| 1    | **Ouvido** — wake word `hey_jarvis` → faster-whisper → texto no console | 0          |
| 2    | **Cérebro** — Ollama + persona Zelo, texto→texto, streaming             | 1          |
| 3    | **Voz** — Piper, streaming LLM→TTS. _O agente conversa._                | 2          |
| 4    | **Domínio** — `Interacao`, intenções, `ControladorDeDispositivos` falso | 3          |
| 5    | **Painel** — timeline, escuta, badge de voz, diagnóstico                | 4          |
| 6    | **Memória** — `FatoPessoal`, `SeletorDeModelo`, autorização + telas     | 5          |
| 7    | **Casa** — Home Assistant + LocalTuya; troca o falso pelo real. Rotinas | 4          |
| 8    | Voz privada como adapter alternativo                                    | 3          |
| 9    | Satélites de áudio em outros cômodos                                    | 3          |

**Sequenciamento:**

- A fase 8 vem depois da 3 de propósito. Ter a voz genérica funcionando primeiro garante que o sistema nunca dependa da voz privada para operar.
- A fase 7 é **folha**: nada depende dela. A fase 2 antiga interpretava linguagem natural sem `ResolvedorDeIntencao`, o que forçava `if`s no adapter — exatamente o que `docs/planejamento.md` §2 condena. Sem essa interpretação, a integração da casa se move livremente.
- O painel (5) vem antes da memória (6) para que o diálogo de autorização exista quando a nuvem for ligada. A **tela** de memória continua nascendo junto com a memória.
- Fase 3 fecha o orçamento de latência de ponta a ponta antes de existir uma linha de domínio — latência é o requisito não-funcional dominante.

---

## Antes de implementar

- Verifique a fase do roadmap. Pular fases gera retrabalho.
- Leia o `CLAUDE.md` da subpasta onde vai trabalhar.

## Perfil `essencial` — o Zelo do cliente (2026-10-08)

O `essencial` roda no notebook do **MR Despachante** (i5-1235U, Iris Xe, 8 GB),
não na RTX daqui. O plano é `docs/essencial/BRIEFING.md`; as frentes,
`docs/essencial/specs/`; o `ANALISE_PERFORMANCE.md` antigo foi para
`docs/performance/historico/` e não vale mais para o `essencial`.

- **Branch:** o cliente roda a `mr_despachante_teste_performance`. Trabalho
  novo nasce na `mr_despachante_teste_performance_aux` (ou a partir dela) e só
  vai para a do cliente depois de medido lá.
- **Desligado = hoje:** toda mudança do `essencial` fica atrás do perfil ou de
  uma variável; sem ela, nada muda — nem nos outros perfis.
- **Escopo:** pessoa e veículo (carro, moto, veículo), campainha, invasão,
  push, WhatsApp, Alarme Intelbras e a voz que fala os avisos (Piper, só
  avisos). **Sem** rosto, roupa, biometria, placa, cor, escuta (Whisper, wake
  word), XTTS, Ollama, Tuya e Alexa.
- **Fixo por decisão:** a biblioteca do WhatsApp (`whatsapp-web.js`) não
  muda; torch e ultralytics ficam.
- **Câmera fechada não ocupa memória**, em nenhum perfil (spec E4).
- **Medir antes e depois** (`infra\medir-notebook.ps1`); sem ganho, sai.
- Agents `essencial-*` em `.claude/agents/`; skills `perfil-essencial`,
  `medir-no-notebook` e `teste-no-cliente` em `.claude/skills/`.

## Não faça sem pedido explícito

- Trocar stack ou adicionar framework
- Mover processamento para a nuvem (o projeto é local por decisão)
- Versionar pesos de modelo de voz ou áudio de treino (ver `voice/CLAUDE.md`)
- Hardcodar qualquer referência à voz privada fora do adapter
- Criar rota que envie dado pessoal sem passar pelo `AutorizadorDeCompartilhamento`
- Tirar a API de `127.0.0.1` (D5). O painel é operado só nesta máquina; expor sem `API_TOKEN` aborta o boot de propósito
- Oferecer troca de voz pela interface. A tela **exibe** qual voz está ativa e de onde veio a decisão; trocar continua exigindo variável de ambiente
