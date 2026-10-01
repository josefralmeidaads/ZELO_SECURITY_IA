# packages/ui — CLAUDE.md

Design system do ZELO_SECURITY_IA. Tailwind CSS + shadcn/ui.

Regras globais: `CLAUDE.md` da raiz. Direção visual por tela e referências: `docs/ui-referencia.md`.

---

## Por que shadcn vive aqui

Componentes shadcn são **copiados** para o código, não instalados como dependência. Por isso ficam neste pacote, consumidos por `apps/web` — design system centralizado e customizável, sem duplicação.

Não adicione shadcn diretamente em `apps/web`.

---

## Direção visual resumida

Painel de agente doméstico é interface de **monitoramento**, não de leitura longa:

- Tema escuro como padrão — fica aberto em segundo plano
- Densidade alta de informação, tipografia pequena mas legível
- Cor comunica **estado** (ligado/desligado, online/offline, erro), não decoração
- Animação só onde carrega significado (fala sendo transcrita, comando executando)

Acento âmbar/dourado sobre superfícies escuras dá a identidade de HUD sem virar tema temático que prejudique legibilidade. **Contraste vem antes de estética.**

---

## Componentes críticos

- **Badge de voz ativa** — sempre visível, distinguindo `publica` de `privada` sem ambiguidade
- **Diálogo de autorização de compartilhamento** — mostra o conteúdo exato que vai para a nuvem e o destino; "negar" com o mesmo peso visual de "permitir"
- **Linha do tempo de interação** — a cadeia áudio → transcrição → intenção → comando → resultado. É o componente mais usado do painel; invista nele
- **Card de dispositivo** — estado atual, ação rápida, e indicação de "estado desatualizado" quando o cache expirou
- **Indicador de escuta** — feedback visual imediato de que o wake word disparou
- **Item de fato pessoal** — origem, data, sensibilidade e ação de esquecer

---

## Acessibilidade

- Nada depende só de cor: estado sempre tem ícone ou texto
- Contraste mínimo AA em texto e indicadores de estado
- Foco de teclado sempre visível (anel âmbar, 2px, offset 2px)
- `prefers-reduced-motion` respeitado — o indicador de escuta permanece visível, porque é feedback funcional

O painel é operado **só no PC** (decisão de escopo). Alvo de toque de 44px e o trabalho responsivo para celular saíram do escopo — os breakpoints continuam valendo apenas para leitura em janela estreita.

---

## Convenções

- Tokens de cor e tipografia no preset Tailwind em `packages/config`
- Componente entra aqui se for usado por mais de uma tela ou fizer parte do vocabulário visual
- Nenhuma lógica de negócio em componente — estado e decisão vêm da API
