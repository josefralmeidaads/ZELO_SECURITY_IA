# Branch `mr_despachante_essencial_v2` — como testar

A v2 nasceu da `mr_despachante_teste_performance_aux` (`3d20465`) e tem tudo
dela, mais os itens abaixo. **Nada disto rodou aqui com `pnpm`, `tsc`,
`eslint` ou `vite build`** (sem `node_modules` na nuvem): só os testes da
ponte com PyAV de mentira (141/141), `ruff`, Prettier e uma revisão de código.
Por isso o bloco 1, no seu PC, é obrigatório antes de qualquer coisa no
cliente.

| Commit    | O que faz                                            | Liga como                                       |
| --------- | ---------------------------------------------------- | ----------------------------------------------- |
| `31c41e3` | E4: YOLO de câmera fechada sai da memória após prazo | `CAMERA_YOLO_RESERVA_S=60` (**não no cliente**) |
| `4f5df9b` | E3.2: quadro da detecção direto em 640x360           | `CAMERA_DETECCAO_NO_TAMANHO_DO_MODELO=ligado`   |
| `772fa8d` | E6: vídeo pausa com o painel escondido ou parado     | sozinho no `essencial`                          |
| `aaafacd` | E2: sem casa (Tuya) e sem Alexa no `essencial`       | sozinho no `essencial`                          |
| `8e743ec` | E3.6: zona de ignorar por câmera                     | desenhando a zona no painel                     |
| `6b2782b` | Foto do mosaico (`/camera/miniatura/:id`)            | o console pede                                  |
| `6749e9f` | E5: console do `essencial`                           | sozinho no `essencial`; `?painel=completo` sai  |
| `a3e4595` | Voz: `--so-ouvir` sem NameError (outros perfis)      | —                                               |
| `0c828d8` | Correções da revisão (lint, E3.2, E4, push, URL)     | —                                               |

---

## 1. No seu PC, antes do cliente — obrigatório

Algo vermelho aqui: **pare e me mande o erro.**

- [ ] `git fetch origin`, `git switch mr_despachante_essencial_v2`, `git pull`
- [ ] `pnpm install`
- [ ] `pnpm verificar` → verde? (o lint e os tipos do console nunca rodaram)
- [ ] `pnpm --filter @zelo/web build` → sem erro, e no fim a linha
      `[zelo] console do essencial: N arquivo(s), X KB de JavaScript, sem o HUD`.
      Anote N e X: \_\_\_\_. Se aparecer "COM o HUD" ou "não achei o pedaço do
      console", me mande.
- [ ] `py -V:3.12 -m pytest integrations/camera` → verde?
- [ ] Voz: `voice\.venv\Scripts\python -m voice.principal --so-ouvir` sobe e
      escuta sem `NameError` (Ctrl+C sai).

### 1.1 O painel de sempre não mudou

- [ ] Abrir o Zelo como sempre (perfil `ultra`): o HUD de sempre aparece
      (Core, anel). Câmera, avisos, config. câmera, foto do push: iguais.

### 1.2 O console

- [ ] Com o Zelo no ar, abrir `http://127.0.0.1:5173/?painel=console` (no
      leve, `:4173`).
- [ ] **Início:** alarme (se configurado), as câmeras com "vigiando" ou "fora
      da vigilância", as últimas passagens com foto. Tocar numa foto abre a
      passagem; Esc ou "fechar" volta.
- [ ] **Câmeras:** foto nas vigiadas, renovando a cada ~3 s; "fechada" nas
      outras. Minimizar a janela por 10 s e voltar: a foto renova na hora.
      Tocar abre aquela câmera ao vivo.
- [ ] **Ao vivo:** sem a aba "todas"; minimizar → "vídeo pausado"; voltar e
      tocar → volta. 3 min sem mexer → pausa.
- [ ] **Avisos**, **config. câmera**, **áudio**, **máquina**: abrem e
      funcionam como no painel de sempre.
- [ ] Push no celular → tocar → abre a foto (no console só com o perfil
      `essencial`; aqui, no `ultra`, abre no painel de sempre).

### 1.3 Zona de ignorar

- [ ] Câmera ao vivo → "zona" → "ignorar" → desenhar um retângulo **com
      folga** em volta de um objeto parado que o YOLO marca (ou de um canto da
      cena) → "salvar". Aparece cinza.
- [ ] No log da ponte: a linha de métricas com `N na zona de ignorar`.
- [ ] Uma pessoa passando **na frente** da zona (maior que o desenho) ainda é
      marcada e avisada.
- [ ] "ignorar" na barra liga e desliga sem perder o desenho; "apagar todas"
      apaga as três zonas.

### 1.4 E4 na RTX (só se for levar `CAMERA_YOLO_RESERVA_S` adiante)

O protocolo está em `docs/essencial/specs/E4-cameras-fechadas.md`, "Como
provar": duas rodadas (OpenVINO no processador; torch com CUDA), 50 aberturas
com outra câmera ao vivo, `ponte-crash.log` sem linha nova. **Sem isso e sem
a rodada com o OpenVINO na Iris, a variável não vai ao cliente.**

### 1.5 E3.2 no perfil `essencial`

- [ ] Tela "máquina" → aplicar `essencial` (o Zelo reinicia câmera, API e
      voz). O console aparece ao recarregar.
- [ ] `.env`: `CAMERA_DETECCAO_NO_TAMANHO_DO_MODELO=ligado`, reabrir. No log:
      `bgr` menor na linha de métricas e `bgr cheio … ×N` só quando há foto.
      O push chega com a foto **em tamanho cheio**.
- [ ] Fechar uma câmera com a variável ligada: nada de queda
      (`ponte-crash.log` sem linha nova).
- [ ] Voltar ao seu perfil na tela "máquina" e tirar a linha do `.env`.

---

## 2. No cliente — só com o bloco 1 verde (B)

**Depois** dos blocos A do `SABADO-2026-10-10.md` (eles medem a aux, que é a
linha de base da v2). Uma mudança por vez; medir com o mesmo comando do
roteiro.

- [ ] Fechar o Zelo. `git fetch origin`, `git switch
    mr_despachante_essencial_v2`, `git pull`. O `.env` do backup do bloco 1
      continua lá.
- [ ] Abrir o **"Zelo (leve)"**: o painel recompila (até ~1 min na primeira
      vez). O "Painel do Zelo (leve)" abre o **console** sozinho.
- [ ] **Console em repouso:** console aberto na Início, sem câmera ao vivo.
      Medir **`console-repouso`** e comparar com o `painel-repouso` do bloco 7.
- [ ] **Zona de ignorar:** no Canal 3, em volta do expositor; na Garagem, em
      volta da caixa de papelão. 10 min: nenhum aviso deles; com a adaptativa
      ligada, o Canal 3 fica em `teto 3.0/s` com a loja vazia. Medir
      **`ignorar`**.
- [ ] **Quadro no tamanho do modelo:**
      `CAMERA_DETECCAO_NO_TAMANHO_DO_MODELO=ligado`, reabrir. Medir
      **`tamanho-do-modelo`**. Alguém passa → push com foto cheia.
- [ ] **Não ligar** `CAMERA_YOLO_RESERVA_S` (falta a prova da E4).
- [ ] Ponta a ponta: push, WhatsApp, campainha, alarme lido no console.
- [ ] **Voltar**, se algo der errado ou no fim: fechar o Zelo, `git switch
    mr_despachante_teste_performance` (ou a aux), `.env` do backup.

| Rótulo            | Hora | CPU % | MHz | RAM livre | det/s por câmera | Observação |
| ----------------- | ---- | ----- | --- | --------- | ---------------- | ---------- |
| console-repouso   |      |       |     |           |                  |            |
| ignorar           |      |       |     |           |                  |            |
| tamanho-do-modelo |      |       |     |           |                  |            |

---

## O que ainda falta na v2 (não é teste)

- Início do console sem "ao vivo/erro" e detecções/s por câmera (spec E5).
- YOLO único refeito (E3.5), regra das threads do torch (H1), secundário do
  DVR (G1): esperam os números do sábado.
- Nenhuma frente vai para a branch do cliente sem a medição antes e depois.
