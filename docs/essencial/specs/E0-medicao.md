# E0 — Medição

**Objetivo:** saber quem gasta o processador, a memória e a placa, antes de
mexer em mais código. Sem isto, otimização é chute.

## Estado

- `infra\medir-notebook.ps1 vigiar` grava a cada 8 s: RAM livre, pagefile,
  CPU total, paginação, frequência, limite do firmware, placa por programa.
- **Desde 2026-10-08** grava também `cpu_por_processo` (os 8 programas que
  mais gastam, em % da máquina) e `memoria_do_zelo` (ponte, voz, casa, node,
  chrome, msedge), com os Pythons separados pela linha de comando.
- `bancada_etapas` e `bancada_cameras` (com `--sem-yolo`) medem a ponte a
  partir de clipes gravados, com o Zelo fechado.

## O que fazer

1. **Linha de base nova** com o script novo (sábado): 2 câmeras vigiadas,
   painel fechado. É contra ela que tudo da F1 é medido.
2. **Câmera fechada (H4):** memória da ponte com nenhuma câmera aberta → uma
   câmera aberta só pelo painel → fechada há 60 s. Anotar os três números.
3. **Painel em repouso (H5):** 5 min com o painel aberto na tela inicial, sem
   câmera, contra 5 min com ele fechado (`msedge/3d`, CPU, memória do msedge).
4. **Decode contínuo (H3):** `bancada_cameras medir --cameras 1 --sem-yolo` e
   `--cameras 3 --sem-yolo` com o Zelo fechado — quanto custa só decodificar e
   codificar.
5. **Threads do torch (H1):** ver no Process Explorer, aba Threads do
   `python.exe` da ponte, se as threads que mais gastam estão em
   `libiomp5md.dll` ou `vcomp140.dll`; depois os testes com variáveis da
   `SABADO-2026-10-10.md`.
6. **Chegada → push:** cronometrar 3 passagens (alguém entra na frente da
   câmera; anotar a hora do log `pessoa` e a do push no celular).

## Como provar

Pastas em `docs\performance\medicoes\` com rótulo. Comparação feita pelo
agent `essencial-medidor` ou pela skill `medir-no-notebook`.

## Não fazer

- Medir com Claude, VS Code ou Chrome comum abertos.
- Comparar medições feitas em condições diferentes (câmeras, painel, horário
  com movimento diferente) sem dizer isso.
