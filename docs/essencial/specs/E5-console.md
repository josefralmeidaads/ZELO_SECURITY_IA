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

Uma segunda entrada do Vite (`apps/web/essencial.html` +
`src/essencial/main.tsx`), compilada no mesmo `dist`. O `dev.mjs` e o
`painel-compilado.mjs` servem essa entrada no `/` quando o perfil é
`essencial` — no PC e no celular. Nos outros perfis, nada muda.

**O pacote do console não importa nada de `packages/ui/src/hud/`** — o teste é
o tamanho do bundle e a ausência desses módulos nele.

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
