# Teste de performance — o Zelo num cliente de i3/i5 com 16 GB

Medido em 2026-10-03, branch `teste-performance`. Pedido do Jose: saber quantas
câmeras e quais funções cabem num cliente de perfil baixo (i3 ou i5, 16 GB de
RAM, GTX 1660 Super/1650 ou sem placa de vídeo), **sem mudar o YOLO**.

Nada do sistema foi alterado para medir. As bancadas importam as peças reais
da ponte e da voz; os resultados brutos estão em
[`teste-performance/resultados/`](teste-performance/resultados/).

---

## Respostas diretas

| Pergunta                                              | Resposta                                                                                                                                                                                                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| i3 + GTX 1660 Super + 16 GB aguenta o YOLO como está? | **Sim, 3 câmeras com folga** (YOLO e vídeo a 15 fps cada). 4 câmeras no limite da CPU; 5 não recomendado (~80% do i3 só para câmera).                                                                                                        |
| E com i5?                                             | **4 câmeras com folga**, 5 possível (~59% do i5-10400).                                                                                                                                                                                      |
| E sem placa de vídeo nenhuma?                         | Não funcionava (defeito A1, **já corrigido**). Agora: o **vídeo segue fluido (15 fps) até 5 câmeras**, e o YOLO faz ~4 detecções/s com 1 câmera e ~1/s com 5 — com teto de detecções e de threads pelo perfil, para não tomar a CPU inteira. |
| Tirar o Ollama no perfil baixo resolve?               | Libera 2,4 GB de VRAM (3B) e é o que permite 4–5 câmeras numa placa de 6 GB. **Não muda nada no cliente sem placa**: lá o gargalo é o YOLO na CPU.                                                                                           |
| Avisos falados e Alexa continuam sem o Ollama?        | **Sim.** Todas as frases de aviso são montadas no código, não pelo LLM. A voz (Piper) custa 0,3 s de CPU por frase num i3 e 0,25 GB de RAM.                                                                                                  |
| 16 GB de RAM bastam?                                  | **Sim, em todos os perfis** (o pior fica em ~10 GB). RAM não é o gargalo — CPU e VRAM são.                                                                                                                                                   |

---

## Como foi medido

**Máquina de teste:** i5-13400F (6 núcleos P + 4 E, 16 threads), 32 GB
DDR5-4800 em dual channel, RTX 5070 12 GB, Windows 10. O `pnpm dev` ficou no
ar durante as medições (câmera ociosa, voz carregada); cada número de VRAM e
RAM é **do processo medido**, pelo contador `GPU Process Memory` do Windows.

**Câmeras** — [`integrations/camera/bancada_cameras.py`](../integrations/camera/bancada_cameras.py):

- três clipes HEVC 1080p a 15 fps recortados das gravações reais
  (`ERROS.mp4`, `ERRO_2.mp4`), entregues no ritmo da câmera, em laço;
- cada câmera simulada refaz a ponte: leitor → decode → encode H.264 → fila de
  1 → **um `yolo26s` por câmera, a 960, com BoT-SORT** — tudo importado de
  `transmissao.py`, inclusive os decodificadores e codificadores;
- 20 s de aquecimento, 45 s medidos, um processo novo por cenário.

**Voz e LLM** — [`voice/bancada_maquina.py`](../voice/bancada_maquina.py):
Piper com quatro frases de aviso; Whisper com seis comandos falados pela voz do
Zelo (os mesmos parâmetros do `Transcritor`); Ollama com a `PERSONA_ZELO`
real, três perguntas, 120 tokens de resposta.

**Emulação de i3/i5.** Afinidade de CPU nos primeiros processadores lógicos (8
= formato do i3-10100, 4C/8T; 12 = i5-10400, 6C/12T) e threads do torch,
OpenCV e CTranslate2 iguais às daquelas máquinas. O que a afinidade não emula,
entra como fator nas estimativas:

| Fator                 | Daqui                           | i3-10100 / i5-10400     | Conversão                                      |
| --------------------- | ------------------------------- | ----------------------- | ---------------------------------------------- |
| Velocidade por núcleo | PassMark 1 thread 3631          | 2589 / 2540             | tempo de CPU **× 1,40** (i3) / **× 1,43** (i5) |
| Memória (LLM na CPU)  | DDR5-4800 dual, 77 GB/s         | DDR4-2666 dual, 43 GB/s | tokens/s **× 0,56**; um pente só: × 0,28       |
| GPU (GTX 1660 Super)  | RTX 5070: 30,8 TFLOPS, 672 GB/s | 5,0 TFLOPS, 336 GB/s    | tempo de GPU **× 2 a × 6**                     |

A VRAM **não precisa de fator**: o mesmo modelo ocupa o mesmo espaço em
qualquer NVIDIA. Os tempos de GPU da 1660 Super são a parte mais incerta
deste relatório — só uma placa de verdade fecha esse número.

**Limites conhecidos da bancada:**

- mede o custo **fixo** (vídeo + YOLO 24 h). A carga por evento — rosto,
  roupa, placa, GFPGAN, foto — só existe com gente ou carro em cena e dura
  segundos; ela está estimada à parte (seção "Carga por evento");
- os tempos de parede do YOLO saem em degraus de ~15,6 ms (31, 47, 62, 78):
  é a resolução do `time.monotonic` no Windows, o mesmo relógio que a ponte
  usa. Os tempos de GPU (`inf`) vêm do ultralytics e são precisos.

---

## 1. Câmeras com placa NVIDIA — o YOLO como está

Medido nesta máquina, com a CPU emulada. "Núcleos" = núcleos inteiros
ocupados pelo processo da câmera (2,0 = dois núcleos a 100%).

| Câmeras | Vídeo (fps/câmera) | YOLO (fps/câmera) | YOLO ms (p50 / p95) | Núcleos (i3 emulado) | VRAM do processo | GPU 5070 |
| ------- | ------------------ | ----------------- | ------------------- | -------------------- | ---------------- | -------- |
| 1       | 15,0               | 15,0              | 31 / 47             | 0,67                 | 804 MB           | 8%       |
| 2       | 15,0               | 15,0              | 32 / 47             | 1,52                 | 1.412 MB         | 13%      |
| 3       | 15,0               | 15,0              | 47 / 63             | 2,39                 | 1.951 MB         | 21%      |
| 4       | 15,0               | 15,0              | 62 / 78             | 3,37                 | 2.569 MB         | 29%      |
| 5       | 15,0               | 14,2              | 78 / 94             | 4,60                 | 3.138 MB         | 33%      |

Perfis i5 emulado e máquina inteira deram os mesmos fps e a mesma VRAM, com
CPU parecida (tabela completa nos JSON).

**Convertido para as máquinas do cliente** (núcleos × fator de velocidade):

| Câmeras | i3-10100 (8 threads)  | i5-10400 (12 threads) |
| ------- | --------------------- | --------------------- |
| 1       | 0,9 núcleo — 12%      | 1,2 núcleo — 10%      |
| 2       | 2,1 núcleos — 27%     | 2,4 núcleos — 20%     |
| 3       | 3,3 núcleos — **42%** | 3,5 núcleos — 29%     |
| 4       | 4,7 núcleos — **59%** | 5,1 núcleos — **42%** |
| 5       | 6,4 núcleos — **80%** | 7,0 núcleos — **59%** |

O resto da máquina (API, voz, WhatsApp, Windows, painel) precisa de folga.
Com ~40% como teto confortável para câmera: **i3 = 3 câmeras, i5 = 4**.

**Na GTX 1660 Super (estimativa).** A placa da 5070 trabalha ~5–6% por
câmera; na 1660 Super, entre 2× e 6× mais. Com o fator do meio (4×): **3
câmeras a 15 fps com folga**; com 4–5, a placa satura e o YOLO cai para
~9–14 fps por câmera. O **vídeo não cai**: decode e encode usam circuitos
próprios da placa (NVDEC/NVENC, em 4% e 25% na 5070 com 5 câmeras).

**Três coisas que este teste mostrou:**

- **O YOLO "de 31 ms" é quase todo CPU.** Só 7,8 ms são GPU (`inf`); ~20 ms
  são o rastreador BoT-SORT, que compensa o giro da câmera em CPU a cada
  quadro. Numa placa mais fraca, é a CPU do i3 que segura o número de câmeras.
- **Cada câmera a mais custa ~600 MB de VRAM**, não 1 GB como estimado antes
  (a primeira custa 804 MB por levar o contexto CUDA, que é do processo).
- Até 5 câmeras numa 5070, nenhuma perdeu quadro de vídeo.

---

## 2. Câmeras sem placa de vídeo

### A1 — defeito: sem NVIDIA, a câmera não mostra nada

O `_criar_decodificador` ([transmissao.py:245](../integrations/camera/transmissao.py#L245))
escolhe o primeiro decodificador que consegue **criar** — e criar o
`hevc_cuvid` funciona numa máquina sem NVIDIA. O codec só abre no primeiro
pacote, a abertura falha, e a ponte descarta pacote ruim em silêncio. Medido
com a GPU escondida: **0 quadros**, e a câmera cairia em "a câmera parou de
mandar vídeo" depois de 15 s. Abrir antes de escolher também não basta: o
`hevc_qsv` "abriu" num i5-13400F, que não tem vídeo integrado.

**Corrigido** (`_decodificar`): depois de 10 exceções seguidas sem nenhum
quadro, a ponte troca para o próximo decodificador da lista e reaproveita o
que chegou desde o último VPS. Provado com o `_decodificar` real e a GPU
escondida: `hevc_cuvid` → `hevc_qsv` → `hevc_amf` → `hevc` (software), primeiro
quadro em 0,95 s. Com a GPU, nada muda: `hevc_cuvid` → `h264_nvenc`, como
antes. O codificador não tinha o problema — ele já abria cada candidato.

### Medições (com o decode em software, como ficaria corrigido)

i3 emulado, `hevc` + `libx264` na CPU:

| Câmeras | Vídeo (fps/câmera) | YOLO (detecções/s por câmera) | YOLO ms (p50) | CPU do i3 | RAM    |
| ------- | ------------------ | ----------------------------- | ------------- | --------- | ------ |
| 1       | 15,0               | 6,2                           | 156           | 96%       | 820 MB |
| 2       | 15,0               | 3,6                           | 266           | 90%       | 1,0 GB |
| 3       | 15,0               | 2,4                           | 406           | 95%       | 1,3 GB |
| 4       | 15,0               | 1,8                           | 562           | 96%       | 1,5 GB |
| 5       | 15,0               | 1,3                           | 782           | 97%       | 1,6 GB |

**Só o vídeo** (sem YOLO), para separar o custo:

| Câmeras | Vídeo (fps/câmera) | Núcleos (i3 emulado) | Num i3-10100 real |
| ------- | ------------------ | -------------------- | ----------------- |
| 1       | 15,0               | 0,43                 | ~0,6 — 8%         |
| 3       | 15,0               | 1,38                 | ~1,9 — 24%        |
| 5       | 15,0               | 2,19                 | ~3,1 — 38%        |

**O que isso quer dizer num i3-10100 real** (÷ 1,40):

- **Vídeo fluido: até 5 câmeras a 15 fps.** Decodificar e codificar 1080p
  custa ~0,6 núcleo por câmera.
- **YOLO: a capacidade total é ~4–5 detecções por segundo, divididas entre as
  câmeras** — ~4,4/s com 1 câmera, ~2,6/s com 2, ~1,7/s com 3, ~0,9/s com 5.
- **O YOLO como está ocupa a CPU inteira** (90–97%), porque o torch usa todos
  os núcleos que encontrar. Nesse estado, a API, a voz e o WhatsApp disputam
  o que sobra. Para o perfil sem placa, limitar as threads do YOLO não é
  otimização, é requisito.
- A campainha e a chegada contam detecções seguidas (2 quadros encostando na
  zona; 3 para chegar). A 15 fps isso é um quinto de segundo; a 1 detecção/s,
  2–3 s — tempo de alguém passar pela grade sem ser contado. **Critério
  proposto: ≥ 3 detecções/s por câmera**, a validar com o `depurar_video.py`
  reduzindo o fps dos vídeos de erro. Por esse critério: **1 câmera com
  detecção sem placa, 2 no limite.**

---

## 3. Voz

### Piper (a fala do Zelo) — sempre CPU

| Perfil     | Frase de aviso (~4 s de fala) | Vezes o tempo real | RAM    | Num i3-10100 real |
| ---------- | ----------------------------- | ------------------ | ------ | ----------------- |
| i5 emulado | 119 ms                        | 32×                | 244 MB | ~170 ms           |
| i3 emulado | 312 ms                        | 13×                | 242 MB | ~440 ms           |

Leve em qualquer perfil. É o que fala os avisos no PC e no celular quando não
há conversa.

### Whisper (fala → texto) — comandos de ~2 s

| Modelo  | Onde          | Por comando | Num i3-10100 real | RAM / VRAM      | Piores erros nas 6 frases               |
| ------- | ------------- | ----------- | ----------------- | --------------- | --------------------------------------- |
| `small` | GPU (hoje)    | 78 ms       | —                 | 0,7 GB / 795 MB | "mas ele" no lugar de "Zelo", "Reinici" |
| `small` | CPU, i5 emul. | 1.109 ms    | ~1,6 s            | 0,35 GB / 0     | "Que ósso é um agora", "Tencie"         |
| `small` | CPU, i3 emul. | 1.348 ms    | ~1,9 s            | 0,35 GB / 0     | "A via câmera", "Renicie"               |
| `base`  | CPU, i5 emul. | 396 ms      | ~0,6 s            | 0,17 GB / 0     | "do exêlogo que passou", "Assende"      |
| `base`  | CPU, i3 emul. | 456 ms      | ~0,65 s           | 0,16 GB / 0     | "caminheta", "camisais", "magois"       |

A fala de entrada é a voz sintética do próprio Zelo, não uma pessoa: serve
para comparar tempo e modelo, não para medir acerto com a voz do Jose. As
transcrições completas estão nos JSON.

O `base` é rápido mas troca palavra de comando ("câmera" → "caminheta"); **no perfil baixo o `small` na
CPU é o que serve**, ao custo de ~2 s entre parar de falar e o Zelo agir.
Com as câmeras sem placa saturando a CPU, esse tempo seria maior — não
medido junto.

A **wake word** (openWakeWord) custa ~3% de um núcleo (medido na fase 1) e não
pesa em perfil nenhum.

---

## 4. LLM (Ollama)

Respostas de 120 tokens, persona real. "Primeira palavra" = quando a fala
começa (o Piper toca a primeira frase enquanto o resto chega).

| Modelo        | Onde            | VRAM   | Tokens/s | 1ª palavra (quente) | 1ª resposta a frio |
| ------------- | --------------- | ------ | -------- | ------------------- | ------------------ |
| `llama3.1:8b` | GPU 5070 (hoje) | 5,0 GB | 113      | 0,18 s              | 2,6 s              |
| `llama3.2:3b` | GPU 5070        | 2,4 GB | 220      | 0,16 s              | 2,1 s              |
| `llama3.2:3b` | CPU, 6 threads  | 0      | 21,7     | 0,37 s              | 7,1 s              |
| `llama3.2:3b` | CPU, 4 threads  | 0      | 19,0     | 0,43 s              | 9,3 s              |
| `llama3.1:8b` | CPU, 6 threads  | 0      | 10,0     | 0,61 s              | 16,0 s             |
| `llama3.1:8b` | CPU, 4 threads  | 0      | 8,8      | 0,77 s              | 20,0 s             |

**Convertido (estimativa):**

- **GTX 1660 Super, `llama3.2:3b`:** ~110 tokens/s (metade da banda da 5070) —
  conversa tão fluida quanto a de hoje. O 8B (5,0 GB) não cabe junto com as
  câmeras numa placa de 6 GB.
- **i3-10100 sem placa, DDR4-2666 dual channel:** 3B ~10 tokens/s, 8B ~5;
  primeira resposta a frio ~13 s (3B) e ~28 s (8B). Com **um pente só**, a
  velocidade cai pela metade de novo. A primeira palavra quente fica abaixo de
  1 s porque o Ollama guarda a persona já processada.

---

## 5. RAM — cabe em 16 GB?

Medido no `pnpm dev` no ar: **WhatsApp (Chromium) 1,1 GB**, API e Node
0,45 GB, voz completa 1,0 GB (Whisper na GPU + Piper + wake word). Windows 10 +
o painel aberto no navegador: ~4 GB (estimado, não medido).

| Perfil                                     | Conta                                            | Total       |
| ------------------------------------------ | ------------------------------------------------ | ----------- |
| Médio — 1660 Super, LLM 3B na placa, 2 câm | 4 + 1,1 + 0,45 + voz 1,0 + câmeras 2,2           | **~8,8 GB** |
| Vigia com placa, 5 câmeras                 | 4 + 1,1 + 0,45 + Piper 0,25 + câmeras 3,1        | **~8,9 GB** |
| Vigia sem placa, 5 câmeras                 | 4 + 1,1 + 0,45 + Piper 0,25 + câmeras 1,6        | **~7,4 GB** |
| Tudo na CPU (LLM 3B + Whisper + 2 câmeras) | 4 + 1,1 + 0,45 + voz 0,6 + LLM 2,4 + câmeras 1,0 | **~9,6 GB** |

**16 GB sobram em todos.** O que não sobra é CPU (sem placa) e VRAM (6 GB com
LLM).

---

## 6. VRAM — a conta da GTX 1660 Super (6 GB)

Somando o medido por processo, mais ~0,4 GB do Windows na placa (estimado):

| Combinação                     | Câmeras | VRAM   | Cabe?              |
| ------------------------------ | ------- | ------ | ------------------ |
| LLM 3B + Whisper + câmeras     | 2       | 5,0 GB | sim                |
|                                | 3       | 5,7 GB | no limite — evitar |
| Whisper + câmeras (sem Ollama) | 5       | 4,3 GB | sim                |
| Só câmeras (Vigia)             | 5       | 3,5 GB | sim                |

Na **GTX 1650 (4 GB)**: Vigia com até 4 câmeras (~3,0 GB); com Whisper, 3
câmeras (~3,2 GB); LLM na placa, não.

---

## 7. Perfis propostos — o que cada função faz ou deixa de fazer

| Função                                                               | Alto (hoje: RTX 8 GB+) | Médio (i3/i5 + 1660 Super)     | Vigia com placa (i3 + 1650/1660)      | Vigia sem placa (i3)                  |
| -------------------------------------------------------------------- | ---------------------- | ------------------------------ | ------------------------------------- | ------------------------------------- |
| Wake word ("hey Jarvis")                                             | ✅                     | ✅                             | ❌ não escuta                         | ❌                                    |
| Whisper (comando falado vira texto)                                  | ✅ GPU, 0,08 s         | ✅ GPU                         | ❌                                    | ❌                                    |
| Comandos por regra (luz, câmera, programas, desligar, rotinas, hora) | ✅                     | ✅                             | ❌ por voz; ficam os botões do painel | ❌ por voz; ficam os botões do painel |
| Interpretador (frase fora das regras → comando)                      | ✅ 8B                  | ✅ 3B                          | ❌                                    | ❌                                    |
| Conversa livre                                                       | ✅ 8B                  | ✅ 3B (respostas mais simples) | ❌                                    | ❌                                    |
| Memória pessoal na conversa                                          | ✅                     | ✅                             | ❌ (só existe na conversa)            | ❌                                    |
| Voz do Zelo nos avisos (Piper, PC e celular)                         | ✅                     | ✅                             | ✅                                    | ✅                                    |
| Alexa (campainha, "pessoa identificada", sirene)                     | ✅                     | ✅                             | ✅                                    | ✅                                    |
| Push e WhatsApp com foto, "você conhece?"                            | ✅                     | ✅                             | ✅                                    | ✅                                    |
| Vídeo ao vivo no painel e no celular                                 | ✅ 5+ câmeras          | ✅ até 3                       | ✅ até 3 (i3) / 4 (i5)                | ✅ até 5, 15 fps                      |
| YOLO pessoas e veículos                                              | ✅ 15 fps/câmera       | ✅ 15 fps, até 2–3 câmeras     | ✅ 15 fps, 3 (i3) / 4 (i5)            | ⚠️ ~4/s com 1 câmera                  |
| Campainha e invasão por zona                                         | ✅                     | ✅                             | ✅                                    | ⚠️ 1 câmera; 2 no limite              |
| Biometria (rosto e roupa)                                            | ✅                     | ✅                             | ✅                                    | ⚠️ mais lenta, mesma CPU              |
| Placa do veículo e consulta                                          | ✅                     | ✅                             | ✅                                    | ⚠️ disputa CPU com o YOLO             |
| Foto do rosto melhorada por IA (GFPGAN)                              | ✅                     | ✅                             | ✅                                    | ❌ recomendo desligar                 |
| Seguir pessoa (PTZ)                                                  | ✅                     | ✅                             | ✅                                    | ⚠️ resposta lenta (~1/s)              |
| Voz privada (XTTS)                                                   | ✅ (+2–3 GB)           | ❌ não cabe                    | ❌                                    | ❌                                    |
| Funciona com esta branch?                                            | ✅ (perfil `ultra`)    | ✅ (perfil `alto`)             | ✅ (perfil `baixo`)                   | ✅ (perfil `baixo`, A1 corrigido)     |

**Carga por evento** (só com gente ou carro em cena, CPU, × 1,4 num i3):
rosto e roupa ~20 ms por olhada, uma por segundo por pessoa; placa ~100 ms a
cada 0,25 s por veículo (~0,5 núcleo enquanto o carro está em cena); GFPGAN
1–2 s por foto. Nos perfis com placa isso cabe na folga de ~40%; sem placa,
compete com o YOLO.

---

## 8. Achados — e o que já foi feito nesta branch

1. **A1 — decodificador sem NVIDIA. ✅ Corrigido** (seção 2): troca sozinha
   para o próximo decodificador; sem placa, o software entra em ~1 s.
2. **O YOLO na CPU tomava todos os núcleos. ✅ Corrigido**: o perfil define
   `CAMERA_YOLO_THREADS` e um teto de detecções por segundo somando as câmeras
   (`CAMERA_DETECCOES_TOTAIS`), dividido entre as que detectam.
3. **`pnpm dev` não subia sem Ollama. ✅ Corrigido**: perfis sem conversa não
   conferem o Ollama, a API usa um conversador "desligado" (frase pronta) e
   tira o interpretador de D31. Comando por regra segue igual.
4. **O rastreador custava 2,5× o YOLO. ✅ Medido e aplicado nos perfis
   baixo, médio e alto** (o ultra fica como hoje). Ver seção 9.
5. **`maquina.py` só lia `nvidia-smi`. ✅ Corrigido**: sem ele, GPU e VRAM vêm
   dos contadores do Windows (`voice/placa_pelo_windows.py`, PDH por
   `ctypes`). Conferido nesta máquina contra o `nvidia-smi`: VRAM 61,9% × 62,3%.

---

## 9. Rastreador e teto de detecções — a campainha continua tocando?

`depurar_video.py` (consertado nesta branch: desde os veículos, o `_inferir`
devolve pessoas **e** veículos, e a ferramenta quebrava) rodou o YOLO, o
rastreador e a `VigiaDaPorta` reais sobre os dois vídeos de erro, com uma zona
sintética no caminho das pessoas (a zona salva do Quintal foi apagada).

**Toques de campainha:**

| Configuração               | ERRO_2 (117 s)           | ERROS (285 s)           |
| -------------------------- | ------------------------ | ----------------------- |
| BoT-SORT, 15/s (hoje)      | 2 toques (32,8 e 85,7 s) | 7 toques                |
| ByteTrack, 15/s            | os mesmos 2 (±0,1 s)     | os mesmos 7 (±0,2 s)    |
| 4/s (teto do i3 sem placa) | os mesmos 2, +0,2–0,6 s  | os mesmos 7, +0,2–0,9 s |
| 2/s (i3 antigo)            | os mesmos 2, +0,7–1,3 s  | os mesmos 7, +0,7–1,2 s |

Nenhum toque perdido; só mais tarde. Os toques destes vídeos são de gente que
**para** na zona — quem passa correndo é o caso mais duro, e não está nestes
vídeos. A 4 detecções/s a cobertura também é a mesma: pessoa vista em 35% do
ERROS, igual a 15/s, e com menos trilhas-fantasma de menos de 1 s (0 × 11).

**Custo, 3 câmeras no i3 emulado:**

| Rastreador | Com placa: CPU / YOLO p50 | Sem placa: detecções por câmera |
| ---------- | ------------------------- | ------------------------------- |
| BoT-SORT   | 2,39 núcleos / 47 ms      | 2,4/s                           |
| ByteTrack  | **1,40 núcleos / 16 ms**  | 2,7/s                           |

Com placa, o ByteTrack corta **41%** da CPU das câmeras — e é a CPU que limita
o i3. Por isso **baixo, médio e alto usam ByteTrack**, e o i3 + 1660 Super
passa de 3 para **5 câmeras** nos perfis sem LLM. O **ultra fica com o
BoT-SORT**: ele compensa o giro da câmera, e o "siga a pessoa" com PTZ perde
menos o nome. A troca está escrita no cartão de cada perfil.

---

## 10. O painel de perfis (camada "máquina", atalho `m`, só no PC)

- **Avaliar esta máquina:** lê processador, threads, RAM e placas (PowerShell,
  registro e `nvidia-smi`) e mostra, para os quatro perfis, se cabe, quantas
  câmeras, onde o YOLO e o Whisper rodam, o teto de detecções e por quê.
- **Emular um cliente:** i5 + 1660 Super, i3 + 1660 Super, i3 sem placa, i3
  antigo. A câmera e a voz ficam presas aos núcleos daquela máquina e, sem
  placa, a GPU some delas — o YOLO e o vídeo vão para a CPU **de verdade**. Não
  emula a velocidade de cada núcleo (~1,4× mais rápidos aqui) nem a da placa.
- **Vídeo da câmera:** automático (placa se houver, como sempre), placa ou
  processador — decode e encode.
- **Aplicar:** grava `apps/api/dados/perfil-da-maquina.json`; o `pnpm dev` vê
  o arquivo mudar e reinicia câmera, API e voz com o perfil (20–40 s). A
  câmera (7) mostra ao vivo as **detecções por segundo** e se o YOLO roda **na
  placa** ou **no processador**.
- **Sem arquivo, nada muda.** A máquina do Jose está gravada como **ultra**:
  tudo ligado, 8B, BoT-SORT, sem teto — o mesmo de antes.

| Perfil | Sobe                                                 | Não sobe                                                    |
| ------ | ---------------------------------------------------- | ----------------------------------------------------------- |
| baixo  | YOLO, voz do Zelo (só avisos), Alexa, push, WhatsApp | Ollama, wake word, Whisper (o celular não abre o microfone) |
| médio  | + wake word e Whisper (comandos por regra)           | Ollama (conversa vira frase pronta)                         |
| alto   | + Ollama `llama3.2:3b`                               | —                                                           |
| ultra  | tudo, `llama3.1:8b` do `.env`, BoT-SORT              | —                                                           |

---

## 11. Notebook i5 com Intel Iris — o perfil só de YOLO (2026-10-06)

Pedido do Jose: o Zelo num notebook i5 com placa Intel Iris, no perfil
`baixo` (YOLO e avisos; sem wake word, Whisper e Ollama), com o vídeo e a IA
usando a placa. **A máquina de teste não tem vídeo integrado** (i5-13400F),
então esta seção separa o que foi medido aqui do que só o notebook prova.

**O que mudou** (`integrations/camera/aceleracao.py`):

| Peça          | Antes                                 | Agora, numa máquina só com Intel                       |
| ------------- | ------------------------------------- | ------------------------------------------------------ |
| Decode HEVC   | tentava o da NVIDIA, depois software  | `hevc_d3d11va` → `hevc_qsv` → software                 |
| Encode H.264  | `h264_qsv` ou `libx264`               | `h264_qsv` → `h264_mf` → `libx264`                     |
| YOLO          | torch no processador                  | OpenVINO na placa Intel; sem ele, torch no processador |
| Avaliação (m) | "placas Intel não rodam a IA do Zelo" | vídeo e YOLO na placa, com teto estimado de detecções  |

**Medido aqui, na RTX 5070, pelos caminhos que servem a qualquer placa:**

| O que                                                          | Resultado                                                        |
| -------------------------------------------------------------- | ---------------------------------------------------------------- |
| Decode 1080p por D3D11VA                                       | 1,7 ms por quadro (software: 5,3 ms)                             |
| Encode por Media Foundation (`h264_mf`)                        | 1º pacote no 1º quadro; o quadro-chave pedido sai                |
| Caixas do OpenVINO × torch, 70 fotos de passagens reais        | 120 de 120 iguais (IoU ≥ 0,8), mesma confiança                   |
| Modelo do OpenVINO de forma fixa × dinâmica, na placa          | 43 ms × 77 ms por detecção — por isso um modelo por forma        |
| Bancada com a fila da Intel dita à mão (`CAMERA_PLACAS=intel`) | `hevc_d3d11va → h264_mf`, 15 fps, 15 detecções/s pelo OpenVINO   |
| Bancada como sempre (NVIDIA)                                   | `hevc_cuvid → h264_nvenc`, torch, 15 detecções/s a 31 ms — igual |
| OpenVINO × torch **no processador**, 1 câmera sem placa        | 8,1/s com 12,2 núcleos × 7,2/s com 8,2 — sem ganho por núcleo    |

Pela última linha, **no processador o YOLO continua no torch**: o OpenVINO só
entra sozinho quando há placa Intel.

**Não provado — só no notebook:** o Quick Sync (`hevc_qsv`, `h264_qsv`), o
D3D11VA e o Media Foundation **numa placa Intel**, e a velocidade do YOLO na
Iris. O teto que a avaliação da máquina usa — 12 detecções/s somando as
câmeras na Iris Xe, 6 nas UHD/HD — é **estimativa**.

**No notebook, nesta ordem:**

```powershell
# 1. No Python da ponte: o OpenVINO, e sem estatística de uso
py -V:3.12 -m pip install openvino
opt_in_out --opt_out

# 2. Medir (a bancada usa as mesmas peças da ponte). Os clipes não estão no
#    Git: copie a pasta apps\api\dados\bancada desta máquina (3 clipes, 85 MB).
py -V:3.12 -m integrations.camera.bancada_cameras medir --cameras 1
py -V:3.12 -m integrations.camera.bancada_cameras medir --cameras 4
```

O resultado diz, por câmera, o `decode`, o `encode` e o `yolo` que subiram
("openvino em GPU" é a placa Intel) e as detecções por segundo. Com esse
número, troca-se a estimativa em `avaliar-maquina.ts` (`deteccoesNaIntegrada`).
Depois: `pnpm dev`, verificação da máquina (`m`), perfil **baixo**.

**Se algo não subir**, a fila anda sozinha e o painel mostra o que ficou (na
câmera: `decode → encode` e "YOLO na placa/no processador"). Para forçar pelo
`.env`: `CAMERA_YOLO_MOTOR=torch` tira o OpenVINO; `CAMERA_VIDEO=cpu` tira a
placa do vídeo.

### Medido no notebook de verdade (2026-10-06)

i5-1235U, Iris Xe (driver de 2022), **8 GB**, Windows 11. Canais do DVR
Intelbras, HEVC 1280x720 a 20 fps, ByteTrack, com o VS Code e o Chrome
abertos (o processador ficou entre 84% e 100% em todas as medidas).

| O que                                           | Resultado                                     |
| ----------------------------------------------- | --------------------------------------------- |
| Vídeo                                           | `hevc_d3d11va → h264_qsv`, 20 fps por câmera  |
| Só o modelo na Iris (544x960)                   | 30 ms; 60 ms com pré e pós do ultralytics     |
| Mesmo modelo no processador (torch, 5 threads)  | 278 ms                                        |
| 1ª compilação na placa, sem cache               | **40 s**; com `CACHE_DIR`, **3 s**            |
| 2 câmeras, YOLO a 960                           | 4,4 a 10 detecções/s somadas, 87% de CPU      |
| **2 câmeras, YOLO a 640** (`CAMERA_YOLO_IMGSZ`) | **23 detecções/s somadas**, 84–86% de CPU     |
| 4 câmeras, YOLO a 960                           | 1,5 a 3,2 detecções/s somadas, 99–100% de CPU |

O que mudou por causa disto:

- **Cache da compilação** (`aceleracao.ligar_cache_do_openvino`, em
  `modelos/cache_openvino`): a detecção aparecia quase um minuto depois do
  vídeo a cada subida da ponte.
- **Compilação uma câmera por vez**: duas compilando juntas, gravando o mesmo
  cache, derrubaram a ponte com access violation no `compile_model`.
- **`CAMERA_ROSTO_IA=desligada`**: o GFPGAN (340 MB, segundos de CPU por foto)
  fica de fora; foto e reconhecimento iguais.
- **`CAMERA_YOLO_IMGSZ=640`** neste notebook: 2,3 a 5 vezes mais detecções.
  O preço é gente **pequena e longe** no quadro — a 640 o YOLO enxerga uma
  pessoa com 2/3 dos pixels. Não foi medido o quanto de acerto se perde.

---

## Como reproduzir

```powershell
# câmeras (Python 3.12 da ponte)
py -V:3.12 -m integrations.camera.bancada_cameras preparar
py -V:3.12 -m integrations.camera.bancada_cameras tudo --perfis maquina i5 i3
py -V:3.12 -m integrations.camera.bancada_cameras tudo --maximo 5 --perfis i3 --sem-gpu
py -V:3.12 -m integrations.camera.bancada_cameras tudo --perfis i3 --sem-gpu --sem-yolo
$env:CAMERA_RASTREADOR='bytetrack.yaml'; py -V:3.12 -m integrations.camera.bancada_cameras medir --cameras 3 --perfil i3

# campainha com outro rastreador ou outro teto
py -V:3.12 -m integrations.camera.depurar_video ERROS.mp4 --zona "0.25,0.90;0.35,0.90;0.35,1.0;0.25,1.0" --rastreador bytetrack.yaml --fps 4

# voz e LLM (descarrega e recarrega o llama3.1:8b do agente)
voice\.venv\Scripts\python.exe -m voice.bancada_maquina tudo
```

Os clipes ficam em `apps/api/dados/bancada/` (fora do Git). O `tudo` da voz
precisa do `llama3.2:3b` baixado (`ollama pull llama3.2:3b`).

Fontes dos fatores: [PassMark i3-10100 × i5-10400](https://www.cpubenchmark.net/compare/Intel-Core-i5-10400-vs-Intel-Core-i3-10100/3737vs3717),
[PassMark i5-13400F × i5-10400F](https://www.cpubenchmark.net/compare/5166vs3767/Intel-i5-13400F-vs-Intel-i5-10400F),
[GTX 1660 Super](https://www.gpu-monkey.com/en/gpu-nvidia_geforce_gtx_1660_super),
[RTX 5070](https://www.gpu-monkey.com/en/gpu-nvidia_geforce_rtx_5070_founders_edition).
