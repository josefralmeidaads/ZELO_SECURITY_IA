# CLAUDE.md

Contexto central do **IRON_MAN_IA** — agente pessoal de voz com personalidade estilo Jarvis, que conhece o usuário e controla os dispositivos da casa.

Regras específicas ficam nos `CLAUDE.md` das subpastas — o Claude Code os carrega ao trabalhar nelas.

| Área                            | Arquivo                  |
| ------------------------------- | ------------------------ |
| Painel web                      | `apps/web/CLAUDE.md`     |
| Orquestrador e domínio          | `apps/api/CLAUDE.md`     |
| Design system                   | `packages/ui/CLAUDE.md`  |
| Voz (wake word, STT, TTS)       | `voice/CLAUDE.md`        |
| Integrações de casa             | `integrations/CLAUDE.md` |
| Infra e deploy                  | `infra/CLAUDE.md`        |
| Plano completo e justificativas | `docs/planejamento.md`   |
| Direção de UI/UX                | `docs/ui-referencia.md`  |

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
| Voz          | Python — openWakeWord/Porcupine, faster-whisper, Piper/XTTS |
| LLM          | **Ollama local** (padrão); nuvem sob autorização            |
| Casa         | Home Assistant + LocalTuya                                  |
| Persistência | SQLite (local) ou PostgreSQL                                |

---

## Estrutura

```
IRON_MAN_IA/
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
- **Domínio escrito em português** (`Comando`, `Intencao`, `Dispositivo`, `Rotina`, `Sessao`, `Enunciado`, `FatoPessoal`). Infraestrutura e libs em inglês.
- Erros de domínio são classes em `domain/errors/`, nunca strings soltas.
- Commits em português, imperativo ("adiciona detector de palavra de ativação").

---

## Roadmap

| Fase | Entrega                                                    | Depende de |
| ---- | ---------------------------------------------------------- | ---------- |
| 0    | Scaffold do monorepo, CI, lint, teste de arquitetura       | —          |
| 1    | Pipeline de voz mínimo: wake word → STT → texto no console | —          |
| 2    | Home Assistant + Tuya; acender/apagar luz por comando      | 1          |
| 3    | Domínio e orquestrador: intenções, dispositivos, rotinas   | 2          |
| 4    | TTS com voz genérica + personalidade Jarvis via prompt     | 3          |
| 5    | Memória pessoal + roteamento local/nuvem com autorização   | 3          |
| 6    | Painel web: histórico, dispositivos, memória, configuração | 5          |
| 7    | Voz privada como adapter alternativo                       | 4          |
| 8    | Satélites de áudio em outros cômodos                       | 4          |

**Sequenciamento:** a fase 7 vem depois da 4 de propósito. Ter a voz genérica funcionando primeiro garante que o sistema nunca dependa da voz privada para operar.

---

## Antes de implementar

- Verifique a fase do roadmap. Pular fases gera retrabalho.
- Leia o `CLAUDE.md` da subpasta onde vai trabalhar.

## Não faça sem pedido explícito

- Trocar stack ou adicionar framework
- Mover processamento para a nuvem (o projeto é local por decisão)
- Versionar pesos de modelo de voz ou áudio de treino (ver `voice/CLAUDE.md`)
- Hardcodar qualquer referência à voz privada fora do adapter
- Criar rota que envie dado pessoal sem passar pelo `AutorizadorDeCompartilhamento`
