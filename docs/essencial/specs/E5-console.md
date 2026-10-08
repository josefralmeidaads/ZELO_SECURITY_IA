# E5 — Console do `essencial`

**Objetivo:** um painel só com o que o `essencial` usa, sem custo em repouso,
igual no PC e no celular. Mesmo React, mesmo build, mesma API: **não** é outra
linguagem nem outro framework (`BRIEFING.md` §9).

## Por quê

O painel de hoje é a interface de um assistente de voz: Core, anel orbital,
brasas, partículas, parallax. No `essencial` não há conversa nem escuta (a
voz só fala os avisos), e mesmo o "HUD leve" deixa o Core animando a 12
quadros/s o dia todo. São 13 camadas, das quais o `essencial` usa 5 (câmera,
avisos, config. câmera, áudio e máquina).

## O que é

~~Uma segunda entrada do Vite (`apps/web/essencial.html`)~~ — ver
"Implementado": o mesmo `index.html`, com o painel e o console em pedaços
separados do build (`import()` dinâmico), escolhidos pelo perfil. Nos outros
perfis, nada muda.

**O pacote do console não importa nada de `packages/ui/src/hud/`** — o teste é
o tamanho do bundle e a ausência desses módulos nele.

## Implementado (branch `mr_despachante_essencial_v2`, 2026-10-08)

- **Escolha do painel** (`src/main.tsx`, `src/qual-painel.ts`): o `Porteiro`
  já abre o `/maquina` para saber se o Zelo espera a escolha do perfil; agora
  diz também com que perfil ele subiu (`emVigor`). `essencial` → console;
  qualquer outro → o painel de sempre. Sem resposta da API, vale o último
  perfil visto neste navegador. `?painel=console` e `?painel=completo`
  passam por cima (testar o console no PC de casa; depurar no cliente).
- **Por que não uma segunda entrada do Vite:** com `import()` dinâmico, o
  console e o painel são pedaços separados do mesmo build, e a escolha
  funciona igual no Vite de desenvolvimento, no compilado do Zelo leve, no
  celular e pelo Tailscale — sem mexer em quem serve a página (`dev.mjs`,
  `painel-compilado.mjs`) nem no push, que abre `/?foto=`.
- **Sem HUD:** `packages/ui` marcado `"sideEffects": false`, para o `cn` e o
  `BadgeDeVoz` não puxarem o resto do índice. O `vite.config.ts` confere a
  cada build (`consoleSemHud`): segue os imports do pedaço do console e diz
  `[zelo] console do essencial: N arquivo(s), X KB de JavaScript, sem o HUD`
  — ou avisa com a lista do que veio do `hud/`. Aviso, nunca erro.
- **Telas** (`src/essencial/`): início (alarme, câmeras com "vigiando" e
  "ao vivo", as 8 últimas passagens com foto — `use-ultimas-passagens.ts`,
  um socket só), câmeras (mosaico de **fotos**, `MosaicoDeFotos.tsx`, a cada
  3 s e só com a aba à vista), ao vivo (`Camera` com `economizarVideo` e
  `idInicial`, a tocada no mosaico), avisos (`Notificacoes`, com as regras),
  config. câmera, áudio e máquina (só no notebook, com o link para o painel
  completo). A foto do push abre numa `Janela` opaca (sem véu, sem animação).
- **`use-console.ts`:** o `/eventos` sem microfone, escuta, conversa,
  memória, frases e autorização da nuvem. Fica o diagnóstico (alarme, perfil),
  a voz ativa, a internet, a saída de áudio e o aviso falado no celular (no
  notebook ele já saiu nas caixas). Perfil trocado na tela "máquina": uma
  faixa oferece abrir o painel do perfil novo — sem recarregar sozinho.
- **Foto do mosaico:** `/camera/miniatura/:id` (API) ← `{tipo:"miniatura"}`
  (ponte): o último quadro da detecção em JPEG de 640 px, cache de 2 s na API,
  pedidos do PC e do celular juntos viram um. Câmera fechada não abre por
  isso (404, "fechada"). Testes: `test_miniatura.py`,
  `ponte-da-camera.test.ts`.
- **Revisão de 2026-10-08:** o `foto-pendente.ts` é importado já no
  `main.tsx` (a mensagem do push e o `pageshow` ouvidos desde a abertura,
  como antes do painel virar pedaço à parte); quem limpa a URL guarda o
  `?painel=` (`enderecoDaPagina`); o painel de sempre aberto no `essencial`
  (a API demorou na abertura) mostra uma faixa "abrir o console"; o
  `consoleSemHud` normaliza o caminho do Windows e avisa quando não acha o
  pedaço do console.
- **Só no compilado:** o Vite de desenvolvimento (o atalho "Zelo" comum) não
  descarta código, e o `@zelo/ui` puxa o índice inteiro com o `hud/`. O
  console leve é o do Zelo leve (`:4173`) — o do cliente.
- **Falta:** a prova no notebook (msedge/3d e CPU do Edge perto de 0 na
  Início; memória do Edge menor que a do painel de hoje), o tamanho do bundle
  no primeiro build, o `pnpm verificar` (lint e tipos do console não rodaram
  aqui), a foto do push no iPhone de novo (E7 #14), e na Início o "ao
  vivo/erro" e as detecções/s por câmera (hoje só "vigiando"; o estado por
  câmera está no socket de cada câmera, não no `/cameras`).

## Telas

| Tela               | Conteúdo                                                                                                              | Reaproveita                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Início             | uma linha por câmera (nome, vigiando ou não, ao vivo/erro, detecções/s); últimas passagens com foto; cartão do alarme | `use-cameras`, `FotoDaPassagem`, `Alarme` |
| Câmeras (mosaico)  | **fotos** atualizadas a cada 3 s, não vídeo; tocar abre a câmera                                                      | novo: `/camera/miniatura/:id`             |
| Câmera             | vídeo sob demanda (E6), zonas desenhadas, botões pessoas/veículos                                                     | `Camera.tsx`, enxugado                    |
| Avisos             | push (aparelhos), WhatsApp (números), regras de aviso                                                                 | `Notificacoes`, `RegrasDeAviso`           |
| Config. câmera     | cadastro, zonas de campainha, invasão e **ignorar** (E3.6)                                                            | `ConfigCamera`                            |
| Máquina (só no PC) | perfil e o que ele liga                                                                                               | `Maquina`                                 |

Também fica a tela **Áudio** (a saída da voz, para escolher a caixa do PC) e
o indicador de **qual voz está ativa**.

Fora do console: histórico, diagnóstico de escuta, latência, frases
(rotinas), memória, biometria, chamada, veículos (placas), botão e indicador
de escuta, diálogo de autorização da nuvem.

## Regras de leveza

1. **Nada anima sem motivo:** sem `requestAnimationFrame` em repouso, sem
   animação CSS infinita, sem `backdrop-filter`.
2. **Mosaico de fotos:** a ponte devolve o último quadro da detecção em JPEG
   (640x360, ~3–5 ms para codificar), com cache de 2 s por câmera; o console
   pede a cada 3 s **só com a aba visível**.
3. **Som:** campainha, sirene e frases saem pelas caixas do PC pela voz só
   avisos (E2), como hoje; o console aberto também toca a campainha e a
   sirene (como o painel faz hoje), com o aviso de que o navegador precisa de
   um toque para liberar o som.
4. **Sockets:** os de hoje (`/eventos`, `/cameras`, `/camera`,
   `/notificacoes`, `/alarme`, `/maquina`). O único pedido periódico novo é
   o das fotos do mosaico, e só com ele na tela.

## Como provar

- Bundle do console: tamanho e lista de módulos (sem `hud/`).
- 5 min do console aberto na Início: `msedge/3d` perto de 0, CPU do msedge
  perto de 0, memória do msedge menor que a do painel de hoje (E0).
- Celular: o mesmo console, com push abrindo a foto da passagem.
- E7 inteira.
