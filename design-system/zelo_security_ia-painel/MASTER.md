# Design System Master — ZELO_SECURITY_IA Painel

> **LÓGICA:** ao construir uma tela, verifique antes `design-system/zelo_security_ia-painel/pages/[tela].md`.
> Se existir, as regras dele **sobrescrevem** este arquivo. Se não existir, siga estritamente o que está aqui.

**Projeto:** ZELO_SECURITY_IA — painel de monitoramento e depuração do agente de voz
**Categoria real:** Observability / Real-Time Monitoring (não é landing page, não é site institucional)
**Fonte de verdade de produto:** `docs/ui-referencia.md` · `docs/planejamento.md`
**Gerado com:** ui-ux-pro-max v2.14.1 (`.claude/skills/ui-ux-pro-max`), curado à mão contra `ui-referencia.md`
**Data:** 2026-08-06

---

## 0. O que este painel é — e o que ele não é

Interface de **leitura periférica**: fica aberta em segundo plano enquanto o agente é operado por voz. O usuário olha para ela quando algo deu errado, não para navegar.

| É                                    | Não é                         |
| ------------------------------------ | ----------------------------- |
| Console de observabilidade           | Landing page                  |
| Densidade alta, leitura em varredura | Leitura linear                |
| Cor = estado                         | Cor = decoração               |
| Tema escuro único                    | Tema claro                    |
| Animação com significado             | Scroll reveal, parallax, hero |

**Regra que resolve empates:** contraste e latência de leitura vencem estética. Sempre.

---

## 1. Dials

| Dial     | Valor | Consequência                                                       |
| -------- | ----- | ------------------------------------------------------------------ |
| Variance | 3/10  | Layout previsível em grid. Nada assimétrico.                       |
| Motion   | 2/10  | Só transição de estado. Sem scroll reveal, sem GSAP/ScrollTrigger. |
| Density  | 8/10  | Padding 8–12px, linha de tabela 32–36px, corpo 12–14px.            |

---

## 2. Base de estilo

Combinação de dois estilos do banco `styles.csv`, nesta ordem de precedência:

1. **Data-Dense Dashboard** — grid de 12 colunas, gap 8px, padding 12px, corpo 12–14px, cabeçalhos fixos, tabelas roláveis.
2. **Real-Time Monitoring** — indicadores de estado, atualização via WebSocket, indicador de conexão, alerta crítico em destaque, fallback offline.
3. **HUD / Sci-Fi FUI — apenas como tempero.** O banco marca este estilo como `Acessibilidade: ⚠ Poor (thin lines)`. Ele entra **só** em: linha de 1px nos separadores, fonte mono nos números, glow no indicador de escuta ativa. **Proibido:** ciano neon como cor de sistema, `text-shadow` em texto de conteúdo, bordas decorativas, transparência sobre texto.

---

## 3. Cor

Base: paleta _RPA / Automation Dashboard_ (`colors.csv` — "Dark terminal + running green + failed red + queued amber"), com o acento trocado de verde para **âmbar**, conforme `ui-referencia.md`.

### 3.1 Superfícies e texto

| Token                | Hex       | Contraste vs. `background` | Uso                                         |
| -------------------- | --------- | -------------------------- | ------------------------------------------- |
| `--background`       | `#020617` | —                          | Fundo da aplicação                          |
| `--surface`          | `#0E1223` | —                          | Card, painel, linha de timeline             |
| `--surface-muted`    | `#1A1E2F` | —                          | Cabeçalho de tabela, linha alternada, hover |
| `--foreground`       | `#F8FAFC` | **19.28** AAA              | Texto primário                              |
| `--muted-foreground` | `#94A3B8` | **7.87** AAA               | Rótulo, metadado, timestamp                 |
| `--border`           | `#1E293B` | 1.38 (decorativo)          | Separador sem função semântica              |
| `--border-strong`    | `#5B6B85` | **3.73** ✓ 3:1             | Borda de controle, input, card focável      |

> `#334155` (borda sugerida pelo banco) rende **1.95:1** contra o fundo — reprova o mínimo 3:1 de WCAG 1.4.11 para limite de componente. Por isso o par `--border` / `--border-strong`.

### 3.2 Acento e estado

Aqui existe um conflito real que precisa de decisão explícita: **âmbar é o acento de marca do painel e é também a cor convencional de aviso.** Se os dois usarem o mesmo tom, "estado de atenção" deixa de ser distinguível de "elemento da interface".

**Decisão:** âmbar é a cor da **atenção do agente** (escutando, processando, foco de teclado, elemento ativo). Aviso usa laranja, hue distinto.

| Token           | Hex       | Contraste vs. `background` | Significado                                   |
| --------------- | --------- | -------------------------- | --------------------------------------------- |
| `--accent`      | `#FBBF24` | **12.08** AAA              | Agente ativo / escutando / foco               |
| `--accent-dim`  | `#CA8A04` | 6.87 AA                    | Acento em repouso, ícone secundário           |
| `--state-ok`    | `#22C55E` | **8.85** AAA               | Executado, dispositivo online, autorizado     |
| `--state-warn`  | `#FB923C` | **8.91** AAA               | Estado possivelmente desatualizado, degradado |
| `--state-error` | `#F87171` | **7.29** AAA               | Falha, comando não executado, negado          |
| `--state-info`  | `#60A5FA` | **7.93** AAA               | Nuvem, tráfego externo, informativo           |
| `--ring`        | `#FBBF24` | 12.08 AAA                  | Anel de foco (2px, offset 2px)                |

Sobre `--surface-muted` (`#1A1E2F`), `#EF4444` cai para **4.39** — abaixo de 4.5. Por isso `--state-error` é `#F87171` (**5.97** ali), não `#EF4444`.

### 3.3 Regras de cor

- **Nada depende só de cor.** Todo estado carrega ícone (Lucide) **e** rótulo textual. Requisito de `ui-referencia.md`, não sugestão.
- Verde não é acento de marca. Verde significa "deu certo".
- Vermelho nunca é usado por ênfase, só por falha.
- `--state-info` marca **saída de dado pessoal para a nuvem**. Essa cor não aparece em nenhum outro contexto — quando ela acende, algo saiu da máquina.

---

## 4. Tipografia

Par `Developer Mono` de `typography.csv`: **IBM Plex Sans** (interface) + **JetBrains Mono** (dados).

```css
@import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500;700&display=swap');
```

```js
// tailwind.config
fontFamily: {
  sans: ['IBM Plex Sans', 'system-ui', 'sans-serif'],
  mono: ['JetBrains Mono', 'ui-monospace', 'monospace'],
}
```

**Mono é obrigatório** em: latência (ms), timestamp, `device_id`, transcrição literal, payload enviado à nuvem. Números que mudam ao vivo em fonte proporcional causam salto de largura — em um painel que atualiza por WebSocket isso é ruído constante.

| Token         | Tamanho     | Peso | Uso                           |
| ------------- | ----------- | ---- | ----------------------------- |
| `--text-2xs`  | 10px / 14px | 500  | Badge, chip de latência       |
| `--text-xs`   | 11px / 16px | 400  | Metadado, timestamp           |
| `--text-sm`   | 12px / 18px | 400  | Corpo padrão do painel        |
| `--text-base` | 14px / 20px | 400  | Transcrição, texto de leitura |
| `--text-lg`   | 16px / 24px | 600  | Título de card                |
| `--text-xl`   | 20px / 28px | 600  | Título de tela                |

Teto de 20px. Não existe display type neste produto.

---

## 5. Espaçamento, grid e forma

```css
--space-1: 2px;
--space-2: 4px;
--space-3: 8px;
--space-4: 12px;
--space-5: 16px;
--space-6: 24px;
--radius-sm: 4px;
--radius-md: 6px;
--radius-lg: 8px;
--row-h: 32px;
--header-h: 48px;
--sidebar-w: 220px;
--border-w: 1px;
```

- Grid de 12 colunas, `gap: var(--space-3)`.
- Padding de card: `var(--space-4)`.
- Raio máximo 8px. Card arredondado demais desperdiça pixel em densidade 8.
- **Sem sombra.** Em fundo `#020617` sombra não é visível; profundidade vem de `--surface` sobre `--background` e de `--border`.

**Breakpoints:** 375 / 768 / 1024 / 1440. Em ≤768px a timeline vira lista de uma coluna e os alvos de toque sobem para 44px — `ui-referencia.md` prevê uso no celular.

---

## 6. Movimento

Motion 2/10. Toda animação responde a um evento real do agente. **Nenhuma animação disparada por scroll.**

| Elemento                         | Animação                                  | Duração          |
| -------------------------------- | ----------------------------------------- | ---------------- |
| Indicador de escuta              | Pulse do anel âmbar enquanto captura      | 1.2s loop        |
| Etapa da timeline                | Fade + slide 6px ao chegar pelo WebSocket | 160ms `ease-out` |
| Transcrição em streaming         | Append de token, cursor piscando          | —                |
| Mudança de estado de dispositivo | Cross-fade de cor                         | 200ms            |
| Hover / foco                     | Cor e borda                               | 150ms            |

`@media (prefers-reduced-motion: reduce)`: pulse vira estado estático, fades viram troca imediata. O **indicador de escuta continua visível** — é feedback funcional, não enfeite.

---

## 7. Componentes críticos

Os cinco de `ui-referencia.md`. Nenhum é opcional.

### 7.1 Badge de voz ativa — barra superior, sempre visível

Objetivo declarado: **tornar impossível gravar uma demo sem perceber qual voz está no ar.**

| Estado    | Fundo             | Texto                | Ícone          | Rótulo        |
| --------- | ----------------- | -------------------- | -------------- | ------------- |
| `publica` | `--surface-muted` | `--muted-foreground` | `volume-2`     | `VOZ PÚBLICA` |
| `privada` | `#3B1D0B`         | `--accent`           | `shield-alert` | `VOZ PRIVADA` |

Regras: nunca colapsa em ícone, nem em mobile. Texto sempre presente. Sem estado indeterminado — se o adapter não reportou, mostra `VOZ: DESCONHECIDA` em `--state-error`.

### 7.2 Diálogo de autorização de compartilhamento

Aparece quando um fato pessoal vai para a nuvem. Regra de `planejamento.md` §4: autorização **pontual**, com o conteúdo à vista.

- Mostra o **payload exato** em `mono`, `--text-xs`, em bloco rolável com fundo `--surface-muted`. Sem truncar sem opção de expandir.
- Mostra o destino (provedor e modelo) em `--state-info`.
- **"Negar" e "Permitir" têm o mesmo peso visual**: mesmo tamanho, mesma altura, lado a lado. `Permitir` recebe borda `--accent`; `Negar` recebe borda `--border-strong`. Nenhum dos dois é botão fantasma.
- Foco inicial em **Negar**. `Esc` nega.
- Sem countdown, sem "lembrar desta escolha", sem "não perguntar de novo". Consentimento por sessão está fora do escopo por decisão de produto.

### 7.3 Indicador de escuta

Anel âmbar pulsante + rótulo `ESCUTANDO`. Latência de exibição é o requisito: aparece no evento de wake word, antes de qualquer transcrição. Segundo `planejamento.md` §5, é o que derruba a latência **percebida**.

### 7.4 Card de dispositivo

Estado, ação rápida e **marcação de estado possivelmente desatualizado** quando o cache expirou (alguém pode ter usado o interruptor físico).

| Situação              | Cor                  | Ícone           | Rótulo         |
| --------------------- | -------------------- | --------------- | -------------- |
| Ligado, confirmado    | `--state-ok`         | `lightbulb`     | `LIGADA`       |
| Desligado, confirmado | `--muted-foreground` | `lightbulb-off` | `DESLIGADA`    |
| Cache expirado        | `--state-warn`       | `clock-alert`   | `HÁ 4 min`     |
| Inalcançável          | `--state-error`      | `plug-zap`      | `SEM RESPOSTA` |

Desatualizado nunca é representado só por opacidade. Opacidade lida como "desabilitado", não como "não sei".

### 7.5 Item de fato pessoal

Origem, data, sensibilidade e ação de esquecer.

- Sensibilidade alta: barra de 2px em `--accent` na borda esquerda + chip `ALTA`.
- **Esquecer é direto e sem fricção** (requisito explícito): um clique, confirmação inline no próprio item, desfazer por 5s. Sem modal.

---

## 8. Telas

Ordem de importância — a 1 é a razão de o painel existir.

| #   | Tela                        | Núcleo                                                                                                                                                                                          |
| --- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Linha do tempo de interação | Cadeia `áudio → transcrição → intenção → comando → resultado`, ao vivo, **com latência própria por etapa**. Registra também toda saída de dado pessoal: o quê, para onde, autorizado ou negado. |
| 2   | Dispositivos                | Cards agrupados por cômodo, ação rápida, marcação de desatualização.                                                                                                                            |
| 3   | Memória pessoal             | Busca, sensibilidade, esquecer.                                                                                                                                                                 |
| 4   | Rotinas                     | Editor de sequência. É o que voz faz mal e tela faz bem.                                                                                                                                        |
| 5   | Diagnóstico                 | Latência por etapa, falsos positivos do wake word, taxa de desambiguação, falhas de dispositivo.                                                                                                |

**O gargalo tem que ser visível sem abrir nada.** Na timeline, a etapa que estourou o alvo de `planejamento.md` §5 (wake→captura 200ms · fala→transcrição 800ms · LLM→1ª palavra 1,5s · total 3s) recebe o chip de latência em `--state-warn`; acima do dobro, `--state-error`.

---

## 9. Anti-padrões

Proibido neste projeto:

- ❌ Tema claro
- ❌ HUD ciano neon como tema (só como tempero — ver §2)
- ❌ `text-shadow` / glow em texto de conteúdo
- ❌ Hero, CTA, scroll reveal, parallax, GSAP ScrollTrigger
- ❌ Tipografia display, `clamp()` acima de 20px
- ❌ Emoji como ícone (usar Lucide)
- ❌ Sombra para criar profundidade
- ❌ Estado comunicado só por cor
- ❌ Botão "Negar" com menos peso visual que "Permitir"
- ❌ Skeleton genérico onde cabe dado parcial real (a timeline mostra a etapa que já chegou)
- ❌ Número que muda ao vivo em fonte proporcional
- ❌ Texto abaixo de 4.5:1 · limite de controle abaixo de 3:1

---

## 10. Checklist de entrega

- [ ] Contraste: texto ≥ 4.5:1, limite de controle ≥ 3:1 — medido, não estimado
- [ ] Todo estado tem ícone **e** texto além da cor
- [ ] Foco de teclado visível (`--ring` 2px, offset 2px) em todos os interativos
- [ ] `prefers-reduced-motion` respeitado, indicador de escuta preservado
- [ ] Responsivo em 375 / 768 / 1024 / 1440; alvo de toque ≥ 44px em ≤768px
- [ ] Badge de voz visível em toda rota, sem colapsar
- [ ] Diálogo de autorização com payload integral, foco inicial em Negar, `Esc` = negar
- [ ] Números ao vivo em `mono`
- [ ] Timeline degrada sem WebSocket (estado de conexão explícito)
- [ ] `cursor-pointer` e transição de 150ms em todo clicável
- [ ] Sem rolagem horizontal; tabela rola no próprio container
