# apps/web — CLAUDE.md

Painel de controle do agente. React + Vite + TypeScript.

Regras globais: `CLAUDE.md` da raiz. Direção visual detalhada: `docs/ui-referencia.md`.

---

## Papel do painel

O agente é operado por **voz**. O painel existe para o que voz faz mal:

- **Dispositivos** — lista, estado atual, controle manual
- **Histórico** — o que foi ouvido, como foi interpretado, o que foi executado
- **Memória pessoal** — fatos guardados, com busca e ação de esquecer
- **Rotinas** — criar e editar sequências (péssimo por voz, ótimo por tela)
- **Configuração** — modelos, limiares, perfil de voz ativo
- **Diagnóstico** — latência por etapa, taxa de acerto do wake word

Não replique por tela o que a voz já resolve bem. O painel não é uma segunda interface de comando.

---

## Histórico como ferramenta de depuração

A tela mais útil do projeto. Para cada interação, mostre a cadeia completa:

```
áudio → transcrição → intenção resolvida → comando → resultado
```

Quando o agente errar (e vai errar), essa cadeia diz **onde**: STT transcreveu errado? Intenção mal resolvida? Alvo errado? Dispositivo não respondeu? Sem isso você depura no escuro.

O histórico também registra **toda saída de dado pessoal para a nuvem**, com o que foi enviado e para onde.

---

## Memória pessoal

Lista de fatos com origem, data e sensibilidade. Precisa de:

- busca
- ação de **esquecer**, direta e sem fricção — esquecer é remover de verdade, não desativar
- destaque visual para fatos de sensibilidade alta

---

## Indicador de voz ativa

O painel exibe **sempre** qual perfil de voz está em uso (`publica` ou `privada`), lendo o `identificador` do `SintetizadorDeVoz`.

Visível sem navegar — barra superior ou badge fixo. O objetivo é tornar impossível gravar uma demo sem perceber que a voz privada está ativa.

---

## Diálogo de autorização

Quando um fato pessoal for para a nuvem, o painel (ou a voz) pede confirmação mostrando **o conteúdo exato** e o destino.

- "Negar" tão acessível quanto "permitir" — nada de botão de aceitar em destaque e recusar escondido
- A autorização vale para aquela requisição, não para a sessão
- Negar não trava nada: a resposta vem do modelo local

---

## Tempo real

Estado de dispositivo e transcrição em andamento chegam por **WebSocket**, não polling. O painel aberto durante um comando deve mostrar a cadeia se formando ao vivo — é o que torna a depuração rápida.

---

## UI

Componentes shadcn vivem em `packages/ui` e são consumidos daqui. **Não instale shadcn dentro de `apps/web`.**

---

## Console do perfil essencial (2026-10-08)

No `essencial` (o notebook do cliente MR Despachante) o painel vira um
**console** (`src/essencial/`): sem nada de `packages/ui/src/hud/`, sem
animação em repouso, vídeo só sob demanda e mosaico de fotos. Spec:
`docs/essencial/specs/E5-console.md` e `E6-video.md`. Os outros perfis
continuam com o painel de sempre.

- **Quem escolhe é o `main.tsx`**, pelo perfil que o `Porteiro` lê do
  `/maquina` (`qual-painel.ts`); `?painel=console|completo` passa por cima.
  `App` e `Console` entram por `import()` dinâmico: pedaços separados do
  build. **Não importe nada do `App.tsx` nem do `hud/` em `src/essencial/`**
  — o `vite build` avisa (`consoleSemHud`, `vite.config.ts`).
- Componente novo que o console reaproveita (câmera, avisos, config.) não
  pode importar o HUD nem animar em repouso.
