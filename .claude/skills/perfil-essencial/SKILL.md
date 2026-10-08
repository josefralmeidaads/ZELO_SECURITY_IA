---
name: perfil-essencial
description: Regras para qualquer mudança que toque o perfil essencial do Zelo (notebook do MR Despachante) — ponte das câmeras, API, painel, dev.mjs, voz. Use antes de escrever código ou doc do essencial.
---

# Perfil `essencial` — como mexer sem quebrar

O `essencial` é o Zelo do notebook do cliente MR Despachante (i5-1235U, Iris
Xe, 8 GB): só YOLO, pessoa e veículo pelo tipo, campainha e invasão, push,
WhatsApp e Alarme Intelbras. O plano está em `docs/essencial/BRIEFING.md`; as
frentes em `docs/essencial/specs/`.

## Antes de começar

1. Leia o briefing (§1 objetivo, §3 restrições) e a spec da frente.
2. Confira a branch: trabalho do `essencial` nasce na
   `mr_despachante_teste_performance_aux` ou numa branch a partir dela.
   **Nunca** na `mr_despachante_teste_performance` (a do cliente).
3. Ache a medição que justifica a mudança. Sem número, é hipótese: escreva
   como hipótese.

## Regras

1. **Desligado = hoje.** A mudança fica atrás do perfil (`ZELO_PERFIL`,
   `componentes` do `perfil-da-maquina.json`) ou de uma variável. Sem ela, o
   código faz exatamente o que fazia — sem trava, thread, import ou timer novo
   no caminho de sempre.
2. **Outros perfis intocados**, salvo a E4 (câmera fechada sem memória).
3. **Fica no `essencial`:** ponte das câmeras, API, console, push, WhatsApp
   (`whatsapp-web.js`, sem mudança), Alarme Intelbras e a **voz que fala os
   avisos** (Piper no modo só avisos, campainha e sirene nas caixas do PC).
   **Sai do `essencial`:** casa (Tuya), escuta (Whisper, wake word,
   microfone), XTTS, Ollama, Alexa, e as telas que dependem deles. O que sai
   não é instalado nem cobrado (`voice/requirements-essencial.txt`).
4. **Não reconhece:** nenhum modelo de rosto, roupa, placa ou cor carrega.
   Veículo é `carro`, `moto` ou `veículo`.
5. **Não troca stack:** React, Fastify, PyAV, ultralytics, OpenVINO e torch
   ficam. Nada de outro framework de painel, nada de tirar o torch.
6. **Não repete o que a medição reprovou:** YOLO26n, imgsz abaixo de 640,
   detecção de movimento, ROI por desempenho, multiprocessing.
7. **Toda variável nova** vai em `integrations/camera/desempenho.py` (tabela),
   no `.env.example` (seção do essencial) e na spec da frente.
8. **Teste junto:** lógica pura em módulo só com stdlib e teste próprio;
   `Transmissao` testada com o PyAV de mentira (`test_aux_transmissao.py`).
9. **Medir antes e depois** com `infra\medir-notebook.ps1` (skill
   `medir-no-notebook`). Sem ganho, sai.
10. **Commits em português, no imperativo**, um assunto por commit.

## Antes de entregar

- `py -V:3.12 -m pytest integrations/camera` e `pnpm verificar` verdes.
- O agent `essencial-revisor` passou o diff.
- Os itens da `specs/E7-regressao.md` que a mudança toca têm prova.
- A doc da frente diz o que mudou, como ligar, como medir e como voltar.
