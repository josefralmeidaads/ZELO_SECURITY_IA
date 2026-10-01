# Briefing de UI/UX — ZELO_SECURITY_IA

Verificação do planejamento e briefing de execução do painel.
Produzido em 2026-08-06 com a skill `ui-ux-pro-max` v2.14.1 instalada em `.claude/skills/`.

Fontes: `CLAUDE.md` · `planejamento.md` · `ui-referencia.md` · banco `styles.csv` / `colors.csv` / `typography.csv` da skill.
Saída de design: `design-system/zelo_security_ia-painel/MASTER.md`.

---

## Parte 1 — Verificação

### 1.1 Estado real do repositório

O que existe hoje na raiz:

```
ZELO_SECURITY_IA/
├── CLAUDE.md
├── planejamento.md
├── ui-referencia.md
├── mnt/user-data/outputs/ZELO_SECURITY_IA/   (vazio)
└── .claude/skills/                       (instalado hoje)
```

**A fase 0 do roadmap não foi iniciada.** Não existem `apps/`, `packages/`, `voice/`, `integrations/`, `infra/`, `docs/`, `package.json`, `pnpm-workspace.yaml`, `turbo.json`. O projeto é hoje um conjunto de documentos de arquitetura — bem escritos, mas sem código.

Consequência direta: **o painel (fase 6) está a seis fases de distância.** Começar por telas agora contraria o próprio sequenciamento do `planejamento.md` §6.

### 1.2 Achados que precisam de decisão

| #   | Achado                                                                                                                                                                                                                   | Gravidade | Onde               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | ------------------ |
| 1   | **Não é repositório Git.** `planejamento.md` §7 define como mitigação de risco alto ".gitignore desde o commit 1" — mas não há commit 1. Se pesos de voz ou áudio entrarem antes do `git init`, a mitigação chega tarde. | **Alta**  | raiz               |
| 2   | `CLAUDE.md` referencia `docs/planejamento.md` e `docs/ui-referencia.md`; os arquivos estão na raiz.                                                                                                                      | Média     | `CLAUDE.md`        |
| 3   | `CLAUDE.md` referencia 6 `CLAUDE.md` de subpasta (`apps/web`, `apps/api`, `packages/ui`, `voice`, `integrations`, `infra`) — nenhum existe. As regras de dado pessoal e de voz plugável remetem a eles.                  | Média     | `CLAUDE.md`        |
| 4   | `ui-referencia.md` declara pendência: o vídeo de referência (`sl-ByvLRAP0`) nunca foi incorporado. A direção visual atual é derivada do produto, não da referência que você tinha em mente.                              | Média     | `ui-referencia.md` |
| 5   | `mnt/user-data/outputs/ZELO_SECURITY_IA/` vazio, resíduo de export.                                                                                                                                                      | Baixa     | raiz               |

### 1.3 Achados de design resolvidos no MASTER.md

Estes eu já resolvi ao curar o design system — registrados aqui porque são decisões, não detalhes:

**a) Âmbar de marca × âmbar de aviso.** `ui-referencia.md` pede acento âmbar/dourado e, ao mesmo tempo, exige que "cor comunique estado". Âmbar é a cor convencional de aviso — usar o mesmo tom para os dois apaga a distinção entre "elemento da interface" e "algo precisa de atenção".
→ **Decisão:** âmbar `#FBBF24` = atenção do agente (escutando, processando, foco). Aviso migra para laranja `#FB923C`, hue distinto.

**b) A borda sugerida pelo banco reprova acessibilidade.** A paleta _RPA/Automation Dashboard_ traz `border: #334155`, que dá **1.95:1** contra o fundo `#020617` — abaixo do mínimo 3:1 de WCAG 1.4.11 para limite de componente.
→ **Decisão:** dois tokens. `--border: #1E293B` para separador decorativo, `--border-strong: #5B6B85` (**3.73:1**) para limite de controle.

**c) O `--state-error` padrão falha sobre superfície elevada.** `#EF4444` rende **4.39:1** sobre `#1A1E2F`, abaixo de 4.5.
→ **Decisão:** `--state-error: #F87171` (**5.97:1** ali).

**d) O gerador automático da skill entregou o produto errado.** Rodando `search.py --design-system`, a saída foi o padrão _Bento Grid Showcase_ com estilo _Exaggerated Minimalism_ — hero, CTA, `font-size: clamp(3rem, 10vw, 12rem)`, scroll reveal com GSAP. É um template de landing page.
→ **Decisão:** `MASTER.md` foi reescrito à mão sobre _Data-Dense Dashboard_ + _Real-Time Monitoring_, com _HUD / Sci-Fi FUI_ rebaixado a tempero — o próprio banco marca esse estilo como `Acessibilidade: ⚠ Poor (thin lines)`, o que confirma o alerta que já estava no `ui-referencia.md`.

Todos os contrastes citados foram calculados (WCAG 2.1 relative luminance), não estimados.

---

## Parte 2 — Briefing

### 2.1 Produto, em uma frase

Console de observabilidade de um agente de voz doméstico: mostra **onde** o agente errou quando errar, e **o que** saiu da máquina quando sair.

### 2.2 Os dois requisitos que mandam

1. **Latência percebida** (`planejamento.md` §5) — a interface existe para tornar visível o gargalo de um alvo de 3s ponta a ponta. Cada etapa da timeline carrega sua própria latência; quem estourou o alvo fica colorido.
2. **Fronteira do dado pessoal** (`planejamento.md` §4) — toda saída para a nuvem é registrada e autorizada pontualmente. `--state-info` (`#60A5FA`) é reservado a isso e não aparece em nenhum outro contexto: quando aquela cor acende, algo saiu da máquina.

Um terceiro requisito é de segurança operacional, não de produto: o **badge de voz ativa** existe para tornar impossível gravar uma demo sem perceber qual voz está no ar.

### 2.3 Direção visual — resumo

|                    |                                                                   |
| ------------------ | ----------------------------------------------------------------- |
| Tema               | Escuro único. Sem tema claro.                                     |
| Fundo / superfície | `#020617` / `#0E1223` / `#1A1E2F`                                 |
| Acento             | Âmbar `#FBBF24` — atenção do agente                               |
| Estado             | ok `#22C55E` · aviso `#FB923C` · erro `#F87171` · nuvem `#60A5FA` |
| Tipografia         | IBM Plex Sans (interface) + JetBrains Mono (dados). Teto de 20px. |
| Densidade          | 8/10 — padding 12px, linha 32px, corpo 12–14px                    |
| Movimento          | 2/10 — só transição de estado. Zero scroll reveal.                |
| Forma              | Raio ≤ 8px, sem sombra, borda de 1px                              |

Especificação completa e tokens: `design-system/zelo_security_ia-painel/MASTER.md`.

### 2.4 Escopo de tela, por prioridade

1. **Linha do tempo de interação** — a razão de o painel existir. Cadeia `áudio → transcrição → intenção → comando → resultado`, ao vivo por WebSocket, latência por etapa, registro de saída para a nuvem.
2. **Dispositivos** — cards por cômodo, ação rápida, marcação de estado possivelmente desatualizado.
3. **Memória pessoal** — busca, sensibilidade, esquecer sem fricção.
4. **Rotinas** — editor de sequência.
5. **Diagnóstico** — latência por etapa, falsos positivos, taxa de desambiguação.

### 2.5 Onde começar — e por quê aqui

O roadmap coloca o painel na fase 6, depois da memória. Isso não muda. Mas há trabalho de UI que **não** depende das fases 1–5 e que, feito agora, elimina retrabalho depois:

| Passo | Entrega                                                                                 | Fase | Depende de |
| ----- | --------------------------------------------------------------------------------------- | ---- | ---------- |
| **A** | `git init` + `.gitignore` com pesos de voz e áudio de treino já bloqueados              | 0    | —          |
| **B** | Scaffold Turborepo + pnpm workspaces: `apps/`, `packages/`, `turbo.json`, tsconfig base | 0    | A          |
| **C** | `packages/config` — preset Tailwind com os tokens do `MASTER.md` como CSS variables     | 0    | B          |
| **D** | `packages/ui` — shadcn/ui inicializado sobre o preset, tema escuro fixado               | 0    | C          |
| **E** | Dependency-cruiser + CI de lint e teste de arquitetura                                  | 0    | B          |
| **F** | Os 5 componentes críticos em isolamento, com dados falsos                               | 0→6  | D          |
| **G** | Telas ligadas ao orquestrador real                                                      | 6    | fase 5     |

**Por que F antes de 6:** os cinco componentes críticos (badge de voz, diálogo de autorização, indicador de escuta, card de dispositivo, item de fato pessoal) são justamente onde as regras de segurança do projeto viram pixel. Construí-los cedo, com dado falso, permite testar contraste, foco, `prefers-reduced-motion` e o peso visual de "Negar" **antes** de haver pressa para integrar. Nada neles depende do domínio existir.

**Por que não ir direto às telas:** sem `ResolvedorDeIntencao` e sem `AutorizadorDeCompartilhamento`, a timeline não teria o que mostrar e o diálogo de autorização não teria o que autorizar. Seria maquete, e maquete se joga fora.

### 2.6 Pendências suas — não bloqueiam A–F

1. **O vídeo de referência.** Descreva o que te chamou atenção (layout, paleta, animação, telas) e o `ui-referencia.md` e o `MASTER.md` são atualizados. Até lá a direção é derivada do produto.
2. **Nomeação dos dispositivos.** `planejamento.md` §7 lista "comando executado no alvo errado" como risco médio-alto e aponta nomeação distinta como parte da mitigação. Isso é decisão sua sobre a casa, e afeta o layout dos cards por cômodo.
3. **Confirmar o item 1.2#2:** mover `planejamento.md` e `ui-referencia.md` para `docs/`, ou corrigir os caminhos no `CLAUDE.md`.

---

## Como usar a skill daqui pra frente

```bash
# consulta pontual
python .claude/skills/ui-ux-pro-max/scripts/search.py "device status card" -d style -n 3
python .claude/skills/ui-ux-pro-max/scripts/search.py "timeline trace" -d ux --stack shadcn

# override por tela (não sobrescreve o MASTER)
python .claude/skills/ui-ux-pro-max/scripts/search.py "<query>" --design-system \
  --project-name "ZELO_SECURITY_IA Painel" --page timeline -o .
```

O `MASTER.md` foi curado à mão. **Não rode `--design-system --force` sobre ele** — isso restaura o template de landing page descrito em 1.3(d).
