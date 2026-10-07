# Auditoria de performance — notebook i5-1235U + Iris Xe, 8 GB (2026-10-07)

Branch `mr_despachante_teste_performance`, a partir de `d0e97e6`. Fase 1 do
prompt de auditoria: **leitura e medição, nenhuma mudança de comportamento**.
A única peça nova é a ferramenta de medição `integrations/camera/bancada_etapas.py`.

Gatilho: no painel, o Canal 1 mostrou **1,0 detecção/s a 1.688 ms** e o
Canal 3 0,3 detecção/s a 984 ms. Em 2026-10-06, nesta mesma máquina, 2
câmeras a 640 deram **23 detecções/s somadas** (`docs/teste-performance.md` §11).

---

## Resposta curta

1. **O YOLO não é o gargalo.** Isolado, na Iris, a 640: **44 ms de
   inferência, 75 ms o `track` inteiro** (≈ 13 detecções/s possíveis por
   câmera). O 1.688 ms do painel não é o custo do modelo.
2. **Gargalo nº 1 — memória.** Commit de **17 GB num notebook de 8 GB**,
   435 MB livres e 2,0–2,5 GB no arquivo de paginação durante a medição. A
   ponte da câmera tinha 1,3 GB alocados e **só 325 MB na RAM**. A Iris não tem
   memória própria: a memória de vídeo é a RAM do sistema. Paginando, tudo
   para — a inferência de 44 ms vira segundo e meio. Quem ocupa: o Claude
   (esta sessão de trabalho, 2,2 GB), o Chrome (2,1 GB), a ponte (1,3 GB), a
   voz (0,75 GB) e o Node (0,9 GB).
3. **Gargalo nº 2 — no código: a análise de rosto roda na thread do YOLO.**
   `Rostos.analisar` custa **180–830 ms** (ReID de roupa no processador, 193 ms;
   o filtro `fastNlMeansDenoisingColored`, até 675 ms quando a pessoa está
   longe) e é chamada **em série com a detecção**: a cada 1 s enquanto houver
   pessoa sem rosto confirmado, **em todo quadro** da escolha da foto (até 2 s
   logo depois da chegada) e uma vez para **cada outra pessoa** da foto. A
   detecção cai a ~1/s exatamente quando alguém entra.
4. **Gargalo nº 3 — o painel disputa a placa.** Com a câmera aberta no
   Chrome, o **Chrome usava 64% do motor 3D da Iris**; o YOLO, 8%. Mesma placa.
   (Medido uma vez; precisa de A/B com o painel fechado — ver Plano.)
5. **YOLO26n**: não está na máquina (só `yolo26s.pt`). Como o YOLO é ~5–10% do
   tempo do laço hoje, trocar `s` → `n` não resolve o que o painel mostra, e o
   histórico do SAFE_HOUSE é de modelo pequeno inventando objeto. **Faz sentido
   testar — depois** de tirar o rosto da thread, e com clipes desta loja (ver §Modelo).

---

## Medições (2026-10-07, com o Zelo, o Chrome e o Claude abertos)

`py -V:3.12 -m integrations.camera.bancada_etapas` → `bancada-etapas-baseline.json`.
Clipe gravado (`apps/api/dados/bancada/camera_0.hevc`), quadros redimensionados
para 1280x720 como o DVR, ByteTrack, classes pessoa/carro/moto, 60 quadros,
3 de aquecimento fora da conta. **Atenção: 390–880 MB livres durante toda a
medição** — os números são de máquina paginando; a repetição limpa está no Plano.

| Etapa                                    | p50        | p90      | Observação                                 |
| ---------------------------------------- | ---------- | -------- | ------------------------------------------ |
| OpenVINO cru · GPU · 384x640             | 48 ms      | 63 ms    | FP16 (padrão do plugin GPU)                |
| `track` · GPU · 640                      | **75 ms**  | 159 ms   | pré 28 + inferência 44 + pós 3,5 + tracker |
| `track` · GPU · 960                      | 140 ms     | 156 ms   | inferência 79                              |
| `track` · AUTO · 640                     | 78 ms      | 146 ms   | igual à GPU (o AUTO escolhe a GPU)         |
| `track` · CPU · 640                      | 257 ms     | 288 ms   | FP32, 3,4× a GPU                           |
| `track` · CPU · 960                      | 490 ms     | 722 ms   |                                            |
| `Rostos.analisar` (1ª rodada)            | **832 ms** | 878 ms   | com a máquina paginando                    |
| `Rostos.analisar` (2ª rodada, partes)    | 181 ms     | 251 ms   | pessoa grande: sem o filtro de ampliação   |
| · ReID de roupa (YoutuReID, cv2.dnn)     | 193 ms     | 294 ms   | processador, 12 threads do OpenCV          |
| · YuNet (achar o rosto)                  | 11 ms      | 34 ms    |                                            |
| · `fastNlMeansDenoisingColored`          | 675 ms     | 1.070 ms | só quando o recorte é ampliado > 1,5×      |
| Âncora da zona (`AncoraDaZona.observar`) | 28 ms      | 38 ms    | a cada 0,5 s, só com zona salva            |
| `to_ndarray(bgr24)`                      | 10 ms      | 14 ms    | todo quadro detectado                      |
| Carga do modelo na GPU (com cache)       | 10–19 s    |          | 3 s em 2026-10-06 sem paginação            |

**Conta do laço com uma pessoa em cena** (perfil baixo, teto 12/s):
`to_ndarray` 10 + `track` 75 + âncora ~14 (média) + rosto 180–830 a cada
segundo → **1 a 4 detecções/s**, e menos de 1/s se a máquina pagina. Bate com
o painel (0,3–2,3/s no Canal 3; 1,0/s no Canal 1).

Máquina no momento: na tomada, plano "melhor desempenho", CPU 45–77%,
desempenho médio do processador 54–61% da nominal (média com núcleos ociosos —
**não** conclusivo sobre aquecimento; ver Plano), 180–1.700 páginas/s.

---

## Pipeline real

```
DVR Intelbras (RTSP/TCP, HEVC 1280x720 20 fps)
  │  fonte_rtsp.py · thread "ler"
  ▼
fila de decode (15 pacotes, bloqueia quem lê)
  │  thread "decodificar": hevc_d3d11va → quadro
  ├─► encode h264_qsv → Espectador.fila (30, descarta) → WS /fluxo → API → painel (WebCodecs)
  │        └ cada pacote de vídeo leva as caixas e nomes da última detecção (overlay)
  ▼
fila de detecção (1 quadro — SEMPRE o mais novo) ✅
  │  thread "detectar", teto = 12/s ÷ câmeras que detectam
  ▼
to_ndarray bgr ─► YOLO26s OpenVINO GPU FP16 384x640 ─► ByteTrack (ultralytics)
  ▼
_depois_da_deteccao — TUDO NA MESMA THREAD:
  herdar identidade · seguir (PTZ) · âncora (0,5 s) · campainha/invasão ·
  VigiaDePessoa (chegada/saída) · escolha da foto (Rostos.analisar em todo quadro) ·
  rever rostos (Rostos.analisar a cada 1 s) · foto (+ análise de cada pessoa) ·
  veículos (OCR de placa em thread própria ✅)
  ▼
eventos JSON pelo mesmo Espectador → API (Node)
  ├─ AvisarPassagemNaCamera: voz, push, WhatsApp, Alexa (fora da ponte ✅)
  ├─ ArquivoDePassagens: passagem.json + JPEGs (writeFileSync)
  └─ reconhecimento (rosto/roupa) → `rotular` devolve o nome à ponte → overlay
```

---

## Situação de cada item do prompt

Legenda: ✅ feito · 🟡 parcial · ⚠️ feito com gargalo · ❌ não feito · ❓ não confirmado.

| Item                                               | Situação | Evidência / decisão                                                                                                                                                                                                          |
| -------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Latest-frame buffer (§12)                          | ✅       | `_fila_de_deteccao` de tamanho 1, troca o velho pelo novo. **Nada a fazer.**                                                                                                                                                 |
| Filas com limite (§29)                             | ⚠️       | Todas têm limite. Mas o `Espectador` (30) descarta **evento** igual a vídeo: foto ou saída podem sumir se a API atrasar 1,5 s (máquina paginando). **Corrigir: evento tem prioridade, vídeo cede.**                          |
| OpenVINO na Iris (§15–16)                          | ✅       | GPU medida: 75 ms × AUTO 78 × CPU 257. **Fica GPU.**                                                                                                                                                                         |
| FP16 (§17)                                         | ✅       | O plugin GPU já roda FP16 (`INFERENCE_PRECISION_HINT=f16`).                                                                                                                                                                  |
| INT8 (§17)                                         | ❌       | **Adiado**: o YOLO é ~5–10% do laço. Ganho pequeno, risco de recall à noite.                                                                                                                                                 |
| Cache de compilação, warmup (§52–53)               | ✅       | `ligar_cache_do_openvino`, `predict` com imagem preta, compilação em fila.                                                                                                                                                   |
| Modelo recarregado sem necessidade                 | ✅       | `_YoloEmprestado` volta à reserva e é reaproveitado.                                                                                                                                                                         |
| Resolução (§18)                                    | ✅       | 640 (`CAMERA_YOLO_IMGSZ`). 960 custa 1,9×. **Não descer a 512/480**: não é o gargalo.                                                                                                                                        |
| Classes (§19)                                      | ✅       | pessoa, carro, moto **e ônibus/caminhão** — de propósito: picape (a Toro do Canal 1) sai como _truck_ no COCO. Filtro de classe é pós-rede: tirar não economiza nada. **Rejeitado.**                                         |
| YOLO26n (§14)                                      | ❓       | Não baixado. Ver §Modelo.                                                                                                                                                                                                    |
| Tracker (§24)                                      | ✅       | ByteTrack no perfil baixo (medido: −41% de CPU × BoT-SORT, §9 do teste).                                                                                                                                                     |
| Tracking entre inferências (§25, §40)              | ❌       | O overlay só anda na taxa da detecção. **Adiado**: com 8–12/s depois da correção, não se nota.                                                                                                                               |
| Persistência / saída com tolerância (§8, §26, §43) | ✅       | `VigiaDePessoa`: saída após 5 s no meio da cena, 2–3 s na borda/porta; chegada com confirmação (`confirmacao=3`). Uma passagem por presença, não por trilha.                                                                 |
| Nome durante a trilha (§9, §46)                    | ✅       | `rotular()` + `herdar_identidade`; fala "foi identificada como…" sem nova chegada (log de hoje, 08:40:43).                                                                                                                   |
| Placa (§10, §50)                                   | ✅       | Thread própria, 1 leitura a cada 0,25 s, até 60, para em 6 depois de certa.                                                                                                                                                  |
| Foto boa (§27)                                     | ⚠️       | `EscolhaDoRosto` (até 2 s) — ótima ideia, mas analisa o rosto **na thread do YOLO em todo quadro**.                                                                                                                          |
| Notificações fora do laço (§28, §48–49)            | ✅       | A ponte só emite evento; push/WhatsApp/voz são da API.                                                                                                                                                                       |
| Idempotência push/WhatsApp (§47)                   | ❓       | Não auditado nesta fase.                                                                                                                                                                                                     |
| Motion detection (§22)                             | ❌       | **Rejeitado agora**: custa processador (o recurso escasso) para poupar a placa (que sobra). Reavaliar só com 3+ câmeras.                                                                                                     |
| ROI (§23)                                          | 🟡       | Zonas existem (campainha, invasão), não recortam a detecção. Recorte para desempenho **rejeitado** (YOLO não é o gargalo). Zona de _ignorar_ para falso positivo fixo (o expositor do Canal 3) é outra conversa.             |
| Scheduler multicâmera (§68–70)                     | 🟡       | Teto global dividido **igualmente**. Prioridade a quem tem trilha ativa faz sentido — **depois**, com 2+ câmeras detectando.                                                                                                 |
| Base64 (§33)                                       | ✅       | Só na foto da passagem (uma vez); vídeo e caixas vão binários/curtos. Nada a fazer.                                                                                                                                          |
| DB por quadro (§39)                                | 🟡       | Não há escrita por quadro, mas `passagem.json` (442 KB com 59 amostras) é regravado **síncrono** a cada rosto revisto. Menor; cresce com a passagem.                                                                         |
| Logs no hot path (§58)                             | 🟡       | "rosto visto de novo" 1×/s na ponte **e** na API. Menor.                                                                                                                                                                     |
| Memória 8 GB (§31, §84)                            | ⚠️       | Ver Resposta curta 2. E mais: **cada câmera carrega a própria cópia** de SFace (74 MB) + ReID (204 MB); a voz ocupa 753 MB num perfil que só fala; o painel é servido 2× (Vite dev 5173 + preview 4173).                     |
| Perfil de hardware (§65–66)                        | 🟡       | `aceleracao.py` escolhe a fila pela marca da placa (registro do Windows) e o perfil escolhe teto/threads/tracker. **O perfil baixo permite 5 câmeras e 12/s** — sem olhar a RAM. Num notebook de 8 GB, 2 câmeras é o medido. |
| Fallback GPU → CPU (§67)                           | 🟡       | Na carga, sim (a fila anda). Falha da GPU **depois** de subir: ❓.                                                                                                                                                           |

---

## Modelo: YOLO26s × YOLO26n

- **Hoje**: `yolo26s` exportado para OpenVINO na forma 384x640, FP16 na Iris.
- **O 26n não está na máquina.** Baixar: `yolo26n.pt` dos _releases_ do
  `ultralytics/assets` no GitHub (~5 MB) — precisa da sua autorização.
- **O que esperar**: o `n` costuma ter ~1/3 das operações do `s` — a
  inferência cairia de ~44 para ~15–20 ms. Com o laço de hoje (rosto de
  180–830 ms por segundo), isso não muda o que o painel mostra.
- **Risco medido no SAFE_HOUSE**: o `yolo11n` inventou 11 carros em cena vazia
  onde o `26s` inventou zero. Esta loja já tem falso positivo do `s` (o
  expositor do Canal 3 a 67%).
- **Decisão**: testar o `n` **depois** do item 1 do plano, e com **clipes
  gravados destes canais do DVR** (os clipes da bancada são do SAFE_HOUSE): mesmas
  cenas, contar pessoas/veículos perdidos e inventados, `s` × `n`. Só adota se
  o ganho de detecções/s for relevante **e** o acerto não cair — por perfil
  (`CAMERA_YOLO_MODELO` já existe; o perfil baixo passaria a escolher).

---

## O que faz sentido no prompt — e o que não faz aqui

**Faz sentido e já existe:** latest-frame, OpenVINO na GPU, FP16, cache e
warmup, tracker leve, saída com tolerância, nome durante a trilha, OCR com
limite, notificações fora do laço.

**Faz sentido e falta:** tirar o trabalho pesado da thread do YOLO; evento não
ser descartado na fila de saída; modelos de rosto compartilhados entre câmeras;
o perfil considerar a RAM; métricas por etapa no registro.

**Não faz sentido aqui (por medição):** baixar a resolução, INT8 agora, motion
detection, ROI para desempenho, tirar ônibus/caminhão das classes, trocar o
tracker, optical flow, multiprocessing, Redis/fila externa.

---

## Plano proposto (em ordem)

**0. Medir limpo (sem código)** — `infra/medir-notebook.ps1`:

- **A. Zelo fechado**, com Claude Code, VS Code e Chrome fechados:
  `bancada_etapas` + `bancada_cameras` (1 e 2 câmeras). Dá o teto real da
  máquina sem disputa.
- **B. Zelo aberto pelo atalho**, com a câmera aberta, 10 min: amostra a cada
  10 s RAM livre, paginação, CPU e o uso da Iris **por processo** (Chrome ×
  ponte), e o registro do `pnpm dev` passa a ter uma linha de métricas da
  ponte a cada 10 s (item 1).
- **C.** Igual ao B com o painel fechado ("Zelo (sem painel)") por 5 min:
  separa o custo do painel na placa.

**1. Instrumentação (fase 2)** — uma linha por câmera a cada 10 s no registro:
detecções/s, `track` p50/p90, pós-detecção p50/p90, análises de rosto (n,
p50), espera de quadro, RAM livre. Sem mudar comportamento.

**2. Rosto fora da thread do YOLO** (maior ganho de código). Uma thread de
análise por câmera com pedido "o mais novo vence" para o _rever_, e em
ordem para a foto. A `EscolhaDoRosto` passa a consumir o resultado quando
chega, em vez de esperar. Critério: detecções/s com pessoa em cena ≥ 8 e a
foto continua escolhendo o mesmo quadro (vídeos de MELHORIA_3).

**3. Fila de saída: evento nunca é descartado** — vídeo cede lugar.

**4. Memória**: modelos de rosto únicos no processo (com trava; o uso é
esporádico); investigar os 753 MB da voz sem escuta; no notebook, painel do
PC também pelo build (sem o Vite dev); o perfil baixo limitar câmeras pela RAM.

**5. Custo do rosto**: ReID pelo OpenVINO na Iris (esperado ~10–20 ms contra 193;
conferir que a assinatura é a mesma, cosseno ≥ 0,99, porque as guardadas são
comparadas com as novas); filtro de ampliação mais barato (validar a foto a olho).

**6. YOLO26n**: A/B com clipes desta loja (acima).

**7. Painel**: se o C mostrar a placa ocupada pelo Chrome, medir o HUD e o
overlay (animações, canvas) e reduzir só o que custa.

Cada passo: medir antes, mudar, medir depois, manter só o que ganhou —
relatório final em `docs/performance/zelo-security-ia-notebook-optimization-report.md`.

**Fora do código** (decisão sua): neste notebook, o Zelo deve rodar **sozinho**
— sem o Claude, o VS Code e o Chrome do dia a dia (o atalho "Painel do Zelo"
pelo Edge em modo aplicativo já existe). Se a RAM do notebook for expansível,
16 GB resolvem o gargalo nº 1 de vez.

---

## O que foi feito nesta branch (2026-10-07, tarde)

Decisões do Jose depois das medições: perfil novo `essencial`, YOLO26s
mantido, painel mais leve. Tudo medido no notebook, com `infra/medir-notebook.ps1`
(pastas em `docs/performance/medicoes/`).

**Perfil `essencial`** (`CAMERA_RECONHECIMENTO=desligado`, posto pelo `dev.mjs`):
só YOLO — pessoa, carro, moto (ônibus e caminhão saem como "veículo": o
_truck_ do COCO inclui picape). Campainha e invasão com som, push e WhatsApp,
iguais. Foto informativa. Fora: rosto, roupa, biometria, placa, cor do
veículo, foto ampliada do veículo, lista de pessoas para nomear e o "você
conhece?" em todo canal. A verificação da máquina o recomenda sem NVIDIA e
com menos de 12 GB; o `baixo` continua para quem quer os nomes.

**Painel** (todos os perfis): com uma camada aberta, o Core, as brasas e as
animações sem fim de trás congelam; o véu escurece sem `backdrop-blur`; os
botões sobre o vídeo perderam o desfoque; o Core parado não redesenha quadro
igual. No `essencial`, o HUD leve também em repouso: sem brasas, anéis
parados, Core a 12 quadros por segundo (`hudLeve` no diagnóstico).

**Fila de quem assiste**: a mídia descarta como antes; foto e saída nunca.

**Métricas por câmera** no registro do `pnpm dev`, a cada 10 s
(`CAMERA_METRICAS_S`).

| Canal 1, painel aberto             | `baixo` (manhã) | `essencial` (12:24–12:33) |
| ---------------------------------- | --------------: | ------------------------: |
| Detecções/s, rua calma             |             ~10 |                       7–9 |
| Detecções/s com gente em cena      |             1–4 |                       4–9 |
| Foto da passagem                   |    800–1.430 ms |                  15–34 ms |
| Análise de rosto                   |       0,7–2,3 s |                não existe |
| Chrome no motor 3D da Iris (média) |            ~50% |                     18,7% |
| Processador                        |   0,49–0,62 GHz |    ~0,55 GHz (83% de uso) |

**YOLO26n rejeitado** (`medicoes/20261007-0931-modelos`): 8 ms mais rápido
por quadro (17,9 × 25,8), mas viu pessoa em 34% menos quadros — perdeu a
motociclista e o carro no fundo da rua do Canal 1.

**Ainda aberto**: o processador fica abaixo de 1 GHz mesmo em "Alto
desempenho" (limite de 79% imposto o tempo todo — energia dividida com a
Iris); 8 GB com o Claude e o Chrome abertos paginam; o painel do PC roda no
Vite de desenvolvimento (React em modo dev, ~190 MB) enquanto o do celular já
é o compilado; os 754 MB da voz num perfil que só fala (ONNX Runtime do Piper).

---

## Medição do HUD leve e o que ela mostrou (2026-10-07, 12:50)

`medicoes/20261007-1250-vigiar-canal1-essencial-hud-leve` — Canal 1 aberto e
**visível** o tempo todo, perfil `essencial`, Claude aberto (como às 12:28).

| Canal 1, painel visível            | 12:28 (antes) | 12:50 (HUD leve) |
| ---------------------------------- | ------------: | ---------------: |
| Detecções/s (média · mediana)      |     5,7 · 5,6 |        6,8 · 7,1 |
| `track` p50 · p90                  |   77 · 156 ms |      70 · 131 ms |
| Páginas/s (mediana)                |           916 |              252 |
| RAM livre (média · mínima)         |  583 · 356 MB |     728 · 299 MB |
| Chrome no motor 3D da Iris (média) |        18,7%¹ |            37,8% |
| Processador                        |      0,55 GHz |         0,52 GHz |

¹ **Correção**: os 18,7% das 12:28 não valem como comparação. Em 5 das 16
amostras o Chrome estava abaixo de 8% ou nem aparecia — o painel ficou
escondido atrás de outra janela (janela coberta não desenha). Nas amostras com
o painel à vista, eram 26–45%, o mesmo de agora. **O HUD leve não reduziu o
Chrome na placa com a câmera aberta** — e nem poderia: com a camada aberta o
HUD já fica congelado nos dois casos. O que o Chrome gasta ali é **desenhar o
vídeo** (1280x720 a 20 quadros/s num canvas). O ganho do HUD leve é em
repouso, sem câmera aberta — ainda não medido.

### Gargalos, na ordem (medidos às 13:00)

1. **O processador está preso pelo firmware a ~0,45 GHz.** Por núcleo: os 4
   lógicos P a 36% de 1,3 GHz, os 8 E a 42% de 0,9 GHz, todos 70–100%
   ocupados. O Windows está em "Melhor desempenho" (plano `SAMSUNG MODE`,
   máximo 100%, na tomada) — o limite **não é do Windows**. Dois eventos
   `Kernel-Processor-Power 37` ("limitada pelo firmware do sistema") em
   2026-10-06. Suspeitos: o modo de desempenho do Samsung Settings
   (Silencioso/Otimizado), temperatura, carregador. Tudo o que é processador
   (`to_ndarray` 33 ms, pré-processamento, Node, Chrome) roda a uma fração do
   que o chip entrega.
2. **Memória: 15,8 GB de commit em 7,9 GB.** Por árvore de processos:

   | Quem                                |  Commit | Na RAM |
   | ----------------------------------- | ------: | -----: |
   | Zelo inteiro (`dev.mjs` e filhos)   |  3,5 GB | 1,1 GB |
   | · ponte da câmera (1 câmera)        |  1,0 GB | 0,1 GB |
   | · Chrome do WhatsApp (filho da API) |  0,9 GB | 0,5 GB |
   | · voz (`voice.principal`, só fala)  | 0,75 GB | 0,3 GB |
   | Painel no Chrome (Vite dev)         |  1,0 GB | 0,6 GB |
   | Claude                              |  1,7 GB | 1,1 GB |
   | McAfee + Defender (dois antivírus)  |  0,6 GB |        |
   | WebView2 (apps do Windows/Samsung)  |  0,6 GB |        |

   A ponte tem 1 GB alocado e **105 MB na RAM**: o resto está no arquivo de
   paginação. É de onde vêm os p90 de 200–500 ms no `bgr`.

3. **A Iris é dividida com o painel**: Chrome 38% do motor 3D com a câmera à
   vista, contra 24% do YOLO. E a placa divide os 15 W com o processador.
4. **Vídeo codificado sem ninguém assistindo.** Na vigilância contínua o
   espectador é o `VIGIA` da API, que não repassa vídeo a ninguém — mas a
   ponte decodifica, **codifica em H.264 (QSV, 720p, 20/s)** e manda cada
   pacote à API, por câmera. Com 6 câmeras vigiadas e o painel fechado são 6
   codificações na Iris jogadas fora.
5. **Várias câmeras**: o teto de 12 detecções/s é dividido por igual — 6
   câmeras dão 2/s cada, abaixo das 3/s que a campainha pede
   (`DETECCOES_MINIMAS`); cada câmera empresta o próprio YOLO compilado
   (memória por câmera, na RAM, porque a Iris não tem a dela).

## A fazer

Na ordem. Cada item: medir antes, mudar, medir depois (§78 do prompt).

- [x] **Vigilância contínua marcada numa câmera sem alvo não detectava nada**
      (2026-10-07, o Canal 3, igual no PC, no iOS e no Android): a vigilância
      só segurava a sessão; com "pessoas" e "veículos" desligados no cadastro,
      o YOLO nem carregava. Agora a câmera que **entra** na vigilância sem
      alvo volta a detectar os dois (`entramSemAlvo`), e desligar os dois
      numa câmera vigiada avisa que ela não avisa nada. Zona desligada à mão
      continua desligada.
- [x] **Zelo leve** (2026-10-07): `Zelo.bat leve` e os atalhos "Zelo (leve)"
      e "Painel do Zelo (leve)". Painel compilado servido pelo `dev.mjs` em
      `:4173`, API direto no Node — sem Vite dev, `vite preview`, `tsx watch`
      e os `pnpm` por cima (§41, §84). **Falta o primeiro boot de verdade e a
      medição** — as partes foram provadas em separado.
- [ ] **Linha de base no Zelo leve, Canal 1 e Canal 3** (pedido do Jose,
      2026-10-07 — são os de mais fluxo de pessoas e veículos), 5 min cada,
      sem Claude nem VS Code, com pessoas, veículos e zonas ligados. Câmera
      **aberta** no "Painel do Zelo (leve)": `-Rotulo leve-canal1-aberta` e
      `-Rotulo leve-canal3-aberta`. Câmera **fechada**, só a vigilância
      contínua: `-Rotulo leve-canal1-vigilancia`,
      `-Rotulo leve-canal3-vigilancia` e as duas juntas,
      `-Rotulo leve-canal1e3-vigilancia`.
      Comando: `infra\medir-notebook.ps1 vigiar -Minutos 5 -Rotulo <rótulo>`
      (§55, §78). É contra ela que cada melhoria abaixo é medida.
- [ ] **Medir 6 câmeras na vigilância contínua** (Canal 1, 2, 3, 4, Garagem e
      Recanto das Flores), painel minimizado — **depois** do Canal 1 e 3:
      `-Rotulo leve-6-cameras-vigilancia` (§68).
- [ ] **Processador preso** (fora do código, com o Jose): Samsung Settings →
      modo de desempenho em "Alto desempenho" (Fn+F11), carregador original,
      ventilação; medir de novo. Ler a temperatura pede PowerShell como
      administrador.
- [ ] **Sem vídeo quando ninguém assiste**: a API avisa a ponte quando só há
      espectador que não assiste (`VIGIA`, `PEDIDO_POR_VOZ`); a ponte pula o
      `_codificar` e não transmite mídia. Foto, campainha e invasão usam o
      quadro decodificado, não mudam (§35, §31).
- [ ] **Vídeo mais leve para o painel no `essencial`**: menos quadros/s e/ou
      960x540 para quem assiste; a detecção continua em 1280x720 (§41).
- [ ] **Voz de 754 MB num perfil que só fala**: ver o que o `voice.principal`
      carrega sem escuta e carregar o Piper só na primeira fala (§31, §84).
- [ ] **Chrome do WhatsApp (0,9 GB)**: medir o que dá para cortar com opções
      do navegador; trocar a biblioteca por uma sem navegador é troca de stack
      — só com pedido explícito (§48, §84).
- [ ] **Medir o HUD leve em repouso** (sem câmera aberta), contra o HUD normal.
- [ ] **Teto por câmera com prioridade** a quem tem trilha ativa, e limite de
      câmeras do `essencial` pela RAM — depois da medição das 6 (§69, §70, §65).
- [ ] **Um YOLO compilado para todas as câmeras** (um pedido de inferência por
      câmera): só se a medição das 6 mostrar a memória como o limite (§31).
- [ ] Fora do código, decisão do Jose: tirar o McAfee (o Defender já está
      ativo); o Windows reporta 2 pentes de 4 GB e máximo de 32 GB — conferir
      se um deles é de encaixe.
- [ ] Commit da branch, quando o Jose aprovar.
- [ ] Antigas: "push não ofereceu nomear duas pessoas" (não reproduzido); o
      expositor do Canal 3 vira "Pessoa 67%"; `voice/requirements.txt` não
      fixa `av` nem `piper`; 6 arquivos do HUD fora do Prettier.

### Depois das tarefas acima

- [ ] **Alarme Intelbras no painel do `essencial`: ativar e desativar**
      (pedido do Jose, 2026-10-07, com as fotos do app da Intelbras — central
      "Despachante", ligada pelo **Cloud**, identificada pelo MAC e por uma
      senha de acesso remoto). No painel do perfil `essencial`, um cartão com
      o estado da central e dois botões. **Ativar**: o botão fica em
      "aguardando a central…" até o Cloud confirmar, e só então mostra
      "ativado"; sem resposta no prazo, volta ao estado anterior com o erro à
      vista — nunca mostra "ativado" por conta própria. **Desativar**: o
      mesmo caminho, confirmado pela central.
      **Sem custar performance** (§78): nada de consulta periódica — o estado
      é lido ao abrir o painel e depois de cada comando; a conexão com a
      central abre no clique e fecha em seguida; nenhum processo novo sempre
      de pé, e o cartão não entra na conta de RAM nem da Iris. Medir o Zelo
      leve em repouso antes e depois.
      **Primeiro passo, antes de código:** descobrir o modelo da central e o
      caminho que ela aceita — direto na rede local ou só pelo Cloud da
      Intelbras —, e se "Noturno", "Pânico", setores e PGM ficam de fora
      (o pedido é só ativar e desativar).
      **Desenho:** port `CentralDeAlarme` no domínio, adapter em
      `integrations/alarme/`, rota e cartão só quando o perfil for o
      `essencial` e a central estiver configurada. MAC e senha no `.env`,
      fora do Git, e nunca no registro. Decidir com o Jose se desativar pelo
      celular (painel atrás do `tailscale serve`) pede uma confirmação a mais.
      **Atenção:** a senha da central apareceu na foto enviada na conversa —
      vale trocá-la no app antes de ligar o Zelo a ela.
