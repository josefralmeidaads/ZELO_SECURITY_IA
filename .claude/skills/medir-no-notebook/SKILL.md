---
name: medir-no-notebook
description: Como medir o Zelo no notebook do cliente (i5-1235U, Iris Xe, 8 GB) com infra\medir-notebook.ps1 e a bancada, e como comparar com a linha de base. Use ao planejar, rodar ou ler uma medição do perfil essencial.
---

# Medir o Zelo no notebook

## Condições (sempre as mesmas)

- Na tomada, carregador original, Samsung Settings em "Alto desempenho".
- Claude, VS Code e Chrome comum **fechados**. O WhatsApp do Zelo fica.
- Zelo aberto pelo atalho **"Zelo (leve)"**.
- Dizer no rótulo: câmeras, vigiadas ou abertas, painel aberto ou fechado.
- 5 minutos por medição (30 no teste final). Uma mudança por vez.

## Comandos (PowerShell, na pasta do Zelo)

```powershell
# Com o Zelo aberto: amostra a cada 8 s
powershell -ExecutionPolicy Bypass -File infra\medir-notebook.ps1 vigiar -Minutos 5 -Rotulo <rotulo>

# Com o Zelo FECHADO: etapas e ponte inteira a partir de clipes gravados
powershell -ExecutionPolicy Bypass -File infra\medir-notebook.ps1 isolado

# Só decode e encode, sem YOLO (H3), com o Zelo fechado
py -V:3.12 -m integrations.camera.bancada_cameras medir --cameras 3 --segundos 45 --sem-yolo --saida docs\performance\medicoes\<pasta>\so-video-3.json
```

Rótulos: `<o que mudou>-<cameras>-<estado>`, por exemplo
`torch1-canal1e3-vigilancia`, `console-repouso`, `fechada-60s`.

## O que sai

`docs\performance\medicoes\<data>-<modo>-<rotulo>\`:

- `amostras.csv` (`;`): `hora`, `ram_livre_mb`, `pagefile_mb`, `cpu_pct`,
  `paginas_s`, `cpu_mhz`, `limite_pct`, `placa` (motor da Iris por programa),
  `cpu_por_processo` (desde 2026-10-08, em % da máquina), `memoria_do_zelo`
  (ponte, voz, casa, node, chrome, msedge).
- `maquina.txt`: os 10 programas com mais memória no início e no fim, e os
  Pythons do Zelo separados.
- `metricas-da-ponte.log`: por câmera a cada 10 s — det/s, `bgr`, `track`,
  `pós` (p50/p90), RAM livre e o que estava ligado (`sem vídeo`, `teto N/s
  adaptativo`, `vídeo 10/s`, `secundário`, `parado(s) ignorado(s)`).

## Linha de base

| Medição (2026-10-07)                       | CPU     | MHz | det/s por câmera | `track` p50/p90 | RAM livre mín. |
| ------------------------------------------ | ------- | --- | ---------------- | --------------- | -------------- |
| Canal 1 aberto no painel                   | 73%     | 547 | 7,7              | 54/101          | 951 MB         |
| Canal 1 vigiado, painel fechado            | 62%     | 925 | 8,7              | 27/35           | 1.062 MB       |
| Canal 1 e 3 vigiados, painel fechado       | 89–100% | 575 | 5,0 e 5,0        | 43–46/~90       | 1.081 MB       |

A partir de sábado (2026-10-10), a linha de base é a `base-do-dia`, medida com
o script novo.

## Comparar

Use o agent `essencial-medidor`. Regra: diferença menor que a variação dentro
da própria medição não é ganho; condição diferente não se compara.
