# Perfil `essencial` v2 — briefing

Escrito em 2026-10-08 a partir da branch `mr_despachante_teste_performance_aux`,
das medições de 2026-10-07 no notebook do MR Despachante e das decisões do
Jose. **Substitui** o `ANALISE_PERFORMANCE.md` (agora em
`docs/performance/historico/`) para tudo que é do perfil `essencial`.

Specs: [`specs/`](specs/). Teste no cliente: [`SABADO-2026-10-10.md`](SABADO-2026-10-10.md).
Agents e skills: §11.

---

## 1. Objetivo

O notebook do cliente (Samsung, i5-1235U, Iris Xe, 8 GB, Windows) rodando o
Zelo **com folga**:

- **até 3 câmeras** do DVR Intelbras detectando ao mesmo tempo;
- **pessoa** e **veículo**, o veículo só pelo tipo: carro, moto ou "veículo"
  (§6.4);
- **zona de campainha** e **zona de invasão**, como hoje;
- avisos por **push** e **WhatsApp** (a biblioteca do WhatsApp fica como está)
  e o cartão do **Alarme Intelbras**;
- **sem** rosto, roupa, biometria, placa, cor do veículo, foto ampliada,
  "você conhece?";
- a **voz que fala os avisos** (Piper, no modo só avisos) e toca campainha e
  sirene nas caixas do PC;
- **sem** Ollama, escuta (Whisper e wake word), XTTS, Tuya e Alexa;
- **sem perder detecção** e sem quebrar o que já funciona — no `essencial` e
  nos outros perfis.

## 2. Critérios de sucesso

Medidos com `infra\medir-notebook.ps1 vigiar`, 3 câmeras vigiadas, painel
fechado, 30 minutos, Claude e VS Code fechados.

| Métrica                            | Hoje (2 câmeras, 2026-10-07) | Meta (3 câmeras)            |
| ---------------------------------- | ---------------------------- | --------------------------- |
| CPU média da máquina               | 98–100%                      | ≤ 60%                       |
| RAM livre (mínima)                 | ~1,0–1,2 GB                  | ≥ 1,5 GB                    |
| Paginação (mediana)                | 0                            | 0                           |
| Detecções/s por câmera, cena vazia | 5,0 (fixo)                   | ≥ 3                         |
| Detecções/s na câmera com gente    | 5,0                          | ≥ 6                         |
| Chegada → push no celular          | não medido                   | ≤ 2 s                       |
| Ponte com câmera fechada há 60 s   | YOLO fica na reserva         | volta à memória sem câmeras |
| Console aberto em repouso (placa)  | não medido (Core a 12 fps)   | ~0%                         |
| Regressão funcional (E7)           | —                            | 100% dos itens              |

## 3. Restrições

1. **O cliente está em produção.** Nada é desenvolvido na branch dele. Tudo
   nasce na `mr_despachante_teste_performance_aux` (ou numa branch a partir
   dela) e só vai para a do cliente depois do critério §2 medido lá.
2. **Desligado = comportamento de hoje.** Cada mudança fica atrás do perfil
   `essencial` ou de uma variável; sem ela, o Zelo é o mesmo.
3. **Os outros perfis não mudam**, com uma exceção pedida pelo Jose: câmera
   fechada não ocupa memória em **nenhum** perfil (E4) — testado primeiro no
   PC com a RTX.
4. **WhatsApp:** `whatsapp-web.js` fica, sem mudança (decisão de 2026-10-08).
5. **Sem trocar stack:** React, Fastify, PyAV, ultralytics, OpenVINO e torch
   ficam. Tirar o torch e o ultralytics foi analisado e descartado (§9).
6. **Medir antes, mudar, medir depois.** Sem ganho medido, a mudança sai.

## 4. O que sabemos

### Medido

| Fato                                                                                                                                                | Fonte                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 2 câmeras vigiadas: CPU 98–100% a ~0,5 GHz, limite do firmware em 79%                                                                               | `medicoes/20261007-1425-…`         |
| Iris com 2 câmeras: YOLO 35–45% do motor 3D, decode 10–13%                                                                                          | idem                               |
| `track` limpo: 27,9 ms = pré 5,6 + inferência 19,6 + pós 1,3 + rastreador                                                                           | `medicoes/20261007-0926-isolado`   |
| Converter o quadro 1280x720 para BGR: 9–26 ms por detecção                                                                                          | isolado; métricas da ponte         |
| Painel com a câmera aberta: `track` 27 → 54 ms, CPU 925 → 547 MHz                                                                                   | linha de base do Zelo leve         |
| Bancada: 1 câmera ocupou 9,1 núcleos; cada câmera +320 MB de RAM e +280 MB de memória de placa                                                      | `cameras-1.json`, `cameras-2.json` |
| RAM: python 2,3 GB (ponte+voz+casa), Chrome do WhatsApp 1,1 GB, widgets 587 MB, Defender 350 MB, Bixby 256 MB, Edge ~230 MB sem painel, node 302 MB | `maquina.txt` de 14:26             |
| YOLO26n viu pessoa em 34% menos quadros que o 26s                                                                                                   | `medicoes/20261007-0931-modelos`   |
| Falsos positivos fixos: caixa da Garagem ("Veículo 50%"), expositor do Canal 3 ("Pessoa 67%")                                                       | cliente, 2026-10-07                |
| DVR: principal HEVC 1280x720 a 20 fps; secundário H.264 352x240                                                                                     | `docs/pendencias.md`, sonda        |

### Hipóteses (o sábado confirma ou derruba)

- **H1 — o torch gira à toa.** O perfil manda `CAMERA_YOLO_THREADS=5` neste
  notebook. Com o YOLO no OpenVINO, o torch só faz contas pequenas, e o pool
  dele pode ficar girando entre uma detecção e outra. Explicaria os 9,1
  núcleos de uma câmera só.
- **H2 — o limite do processador** vem do carregador, do modo do Samsung
  Settings ou de temperatura.
- **H3 — o decode contínuo** de 720p a 20 fps por câmera, com cada quadro
  copiado para a RAM, custa processador relevante.
- **H4 — câmera fechada** segura o YOLO na reserva (`_RESERVA_DE_YOLOS`).
- **H5 — o painel em repouso** (Core a 12 fps) custa placa o dia todo.

## 5. Diagnóstico, em ordem de peso

1. **Processador travado** (H2). Fora do código, e maior que tudo.
2. **Processador cheio além do trabalho útil** (H1). O trabalho real por
   detecção é de ~25–30 ms; a 10/s, ~0,3 núcleo, não 9.
3. **A Iris e o processador dividem 15 W.** Toda carga na placa (vídeo do
   painel, encode, YOLO) tira frequência do processador.
4. **Vídeo para quem assiste:** encode H.264 por câmera e desenho de 720p a
   20/s no Edge.
5. **Decode contínuo** de 720p a 20/s por câmera (H3).
6. **Conversão BGR em tamanho cheio** e redimensionamento no pré-processamento.
7. **Memória:** Windows/Samsung (~1 GB), casa (desnecessária no `essencial`),
   Piper residente o dia todo (0,3 GB de RAM medidos), WhatsApp (fica),
   câmera fechada (H4).
8. **Falsos positivos fixos:** avisos repetidos e câmera "ativa" para sempre.

## 6. Cenário-alvo: `essencial` v2

```
DVR Intelbras
 ├─ secundário (D1 704x480 ou maior, H.264, 10–15 fps)  ← se o portão G1 abrir
 │    └─► ponte: decode ─► fila de 1 ─► agenda adaptativa (3/s parada · até 8/s com gente)
 │                                        └─► BGR no tamanho do modelo, numa passada
 │                                        └─► YOLO26s · OpenVINO · Iris · FP16 · 1 modelo para todas
 │                                        └─► ByteTrack por câmera
 │                                        └─► filtros: veículo parado · zona de ignorar
 │                                        └─► vigias: chegada/saída · campainha · invasão · veículo (tipo)
 │                                        └─► eventos ─► API ─► push · WhatsApp · console
 │    └─► (alguém assistindo) pacotes H.264 repassados ao console, sem recodificar
 └─ principal (HEVC 1280x720) ─► só no botão "HD", sob demanda
```

**Sem o secundário** (DVR sem D1 ou sem o OK do cliente): o principal, com o
quadro convertido direto para o tamanho do modelo, sem vídeo quando ninguém
assiste e vídeo a 10 fps quando alguém assiste.

### 6.1 Processos no `essencial` v2

| Sobe                                                            | Não sobe                              |
| --------------------------------------------------------------- | ------------------------------------- |
| ponte das câmeras (Python 3.12)                                 | casa (Tuya)                           |
| API (Node): push, WhatsApp, alarme, câmeras, avisos             | escuta: Whisper, wake word, microfone |
| voz só avisos (Piper): fala as frases, campainha e sirene no PC | XTTS                                  |
| console compilado, servido pelo `dev.mjs`                       | Ollama (nem conferido)                |
|                                                                 | Alexa (nem instanciada)               |

A voz **já sobe assim hoje** no `essencial` (`so_avisos` em
`voice/principal.py`): o Whisper e o wake word só são importados quando há
escuta, então não ocupam memória. O que muda é a **instalação** (§6.2) e, se o
sábado mostrar ganho, o Piper carregado só na primeira fala
(`VOICE_CARGA_PREGUICOSA`).

### 6.2 Pré-requisitos no `essencial` v2

**Cobrados:** Node, pnpm, o Python 3.12 da câmera (`av`, `websockets`,
`ultralytics`, `openvino`, `numpy`, `opencv`, `psutil`), o `voice/.venv` com
`voice/requirements-essencial.txt` (Piper, áudio, cliente HTTP) e a voz do
Piper, e o `.env`.

**Não cobrados:** `faster-whisper`, `openwakeword`, as bibliotecas CUDA do
Whisper (`nvidia-cublas`, `nvidia-cudnn`), os modelos de wake word,
`integrations/tuya/casa.json`, Ollama, XTTS, login da Alexa.

### 6.3 Painéis no `essencial` v2

| Fica                                                           | Sai                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------ |
| Início (console): câmeras, últimas passagens, alarme           | HUD: Core, anel orbital, brasas, partículas, parallax        |
| Câmera: vídeo sob demanda                                      | histórico, diagnóstico de escuta, latência, frases (rotinas) |
| Avisos: push, WhatsApp, regras de aviso                        | memória, biometria, chamada (nomear), veículos (placas)      |
| Config. Câmera: cadastro e zonas (campainha, invasão, ignorar) | botão e indicador de escuta, diálogo de autorização da nuvem |
| Máquina: perfil (só no PC)                                     | mosaico ao vivo (vira mosaico de fotos)                      |
| Áudio: a saída da voz (caixa do PC) e qual voz está ativa      |                                                              |

### 6.4 Tipo do veículo

`carro`, `moto` e `veículo`. Caminhão e ônibus saem como **"veículo"** por
padrão: o COCO chama picape de _truck_ (a Toro do Canal 1), e escrever
"caminhão" erraria nela. "Caminhão" fica como opção por câmera, para quem
quiser.

## 7. Frentes de trabalho

| Frente | Spec                                                | O quê                                                                                                   | Ganho esperado (confiança)                                              | Risco        | Esforço        |
| ------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------ | -------------- |
| E0     | [E0-medicao](specs/E0-medicao.md)                   | CPU por programa, Pythons separados, teste de câmera fechada e painel em repouso                        | é o que decide o resto                                                  | nenhum       | feito em parte |
| E1     | [E1-maquina](specs/E1-maquina.md)                   | limite do processador, Windows/Samsung, Defender, RAM                                                   | **muito alto** no processador (média); ~1 GB de RAM (alta)              | nenhum       | baixo          |
| E2     | [E2-servicos](specs/E2-servicos.md)                 | `essencial` sem escuta, casa, Alexa, Ollama; voz só avisos; pré-requisitos enxutos                      | a casa e a instalação; até 0,3 GB da voz com a carga preguiçosa (média) | baixo        | médio          |
| E3     | [E3-pipeline](specs/E3-pipeline.md)                 | threads do torch, BGR no tamanho do modelo, agenda adaptativa, YOLO único, filtros, rótulos, secundário | alto no processador (média; H1 decide)                                  | médio        | médio          |
| E4     | [E4-cameras-fechadas](specs/E4-cameras-fechadas.md) | câmera fechada sem memória, em todo perfil                                                              | ~280–600 MB por câmera fechada (média)                                  | médio (CUDA) | médio          |
| E5     | [E5-console](specs/E5-console.md)                   | painel enxuto do `essencial`                                                                            | placa em repouso ~0 (média)                                             | baixo        | médio          |
| E6     | [E6-video](specs/E6-video.md)                       | vídeo sob demanda, pausa escondido, 10 fps, repasse do secundário                                       | alto com o painel aberto (alta)                                         | baixo        | médio          |
| E7     | [E7-regressao](specs/E7-regressao.md)               | o que não pode quebrar e como provar                                                                    | —                                                                       | —            | contínuo       |

## 8. Fases e portões

- **F0 — sábado, 2026-10-10, no cliente.** Coleta de dados e validação do que
  já está na aux. Sem código novo além do que está commitado.
  **Portões:** G1 (o DVR dá secundário D1+ e o cliente aceita?), G2 (H1
  confirmada?), G3 (H3: quanto custa o decode contínuo?), G4 (H4 e H5
  medidas).
- **F1 — E1 + E2 + E3 (sem o secundário) + E4.** Implementado e provado no PC
  do Jose (bancada, clipes da loja, E7), depois no cliente.
- **F2 — E5 + E6**, e o secundário (E3.3) se G1 e G3 abrirem.
- **F3 — no cliente:** 3 câmeras por 30 min contra o §2 e a E7 inteira. Só
  então a branch vai para a do cliente.

## 9. O que vem do prompt antigo

| Item do `ANALISE_PERFORMANCE.md`                               | Decisão    | Por quê                                                 |
| -------------------------------------------------------------- | ---------- | ------------------------------------------------------- |
| Latest-frame, filas com limite, OpenVINO, FP16, cache e warmup | mantido    | já feito e medido                                       |
| Detecção adaptativa e prioridade multicâmera (§21, §69)        | mantido    | E3.4                                                    |
| Hardware decode (§35)                                          | mantido    | já é; E3.3 decide a fonte                               |
| Notificações fora do laço, eventos com prioridade              | mantido    | já feito                                                |
| Medir antes/depois, rollback, nada hardcoded (§78–81)          | mantido    | regra do §3                                             |
| YOLO26n                                                        | descartado | medido: 34% menos pessoas                               |
| Resolução abaixo de 640                                        | descartado | o YOLO já vê 640; perde quem está longe                 |
| INT8                                                           | adiado     | só se F1 não bastar, com bancada nos clipes da loja     |
| Motion detection, ROI por desempenho, optical flow             | descartado | gastam processador, o recurso que falta                 |
| Multiprocessing, Redis, filas externas, microserviços          | descartado | proibido no próprio prompt; sem ganho aqui              |
| Rosto, placa, OCR, identidade, nomeação (§9, §44–51)           | fora       | o `essencial` não reconhece                             |
| Tirar torch e ultralytics (migrar framework)                   | descartado | ~3–5 ms por detecção e memória incerta; dias de risco   |
| Trocar a biblioteca do WhatsApp                                | fora       | decisão do Jose                                         |
| Painel em outra linguagem (Electron, Tauri, nativo)            | descartado | o custo é o vídeo, não o navegador; o celular segue web |
| Mini PC com i5 8ª geração ou N100                              | descartado | placa mais fraca que esta Iris Xe                       |

## 10. Riscos

| Risco                                                                               | Mitigação                                                 |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Mudar o secundário no DVR muda o app da Intelbras do cliente                        | só com o OK dele, anotando os valores de antes            |
| D1 é 4:3 de uma cena 16:9 (imagem espremida para o YOLO)                            | A/B com clipes da loja antes de adotar                    |
| Torch com 1 thread, se o OpenVINO não subir, deixa o YOLO no processador mais lento | só vale com o YOLO no OpenVINO na placa                   |
| BGR no tamanho do modelo muda a interpolação                                        | A/B de contagem de pessoas e veículos nos clipes          |
| YOLO único depende de detalhes internos do ultralytics                              | variável própria e cair para um modelo por câmera         |
| Soltar o YOLO com CUDA já derrubou a ponte (2026-10-03)                             | protocolo da E4 e 50 ciclos de abrir/fechar no PC com RTX |
| Repasse do secundário: quem chega espera o próximo quadro-chave                     | guardar o último GOP e mandar na entrada                  |

## 11. Como trabalhar

- **Agents** (`.claude/agents/`):
  - `essencial-medidor`: lê as medições, compara com a linha de base e diz o
    que ganhou. Não muda código.
  - `essencial-ponte`: implementa E3, E4 e a parte da ponte da E6.
  - `essencial-console`: implementa E5 e a parte de painel e API da E6.
  - `essencial-revisor`: revisa cada diff contra o §3 e a E7. Não muda código.
- **Skills** (`.claude/skills/`):
  - `perfil-essencial`: as regras para mexer em qualquer coisa do `essencial`.
  - `medir-no-notebook`: como medir e comparar.
  - `teste-no-cliente`: como testar no cliente sem derrubar nada.
- **Regras** no `CLAUDE.md` da raiz e das áreas (seção "Perfil essencial").
