> **Substituído em 2026-10-08** para o perfil `essencial` por
> [`docs/essencial/BRIEFING.md`](../../essencial/BRIEFING.md). Fica aqui como
> histórico: o que dele continua valendo está listado no briefing (§9), e o
> resto foi descartado por medição ou por decisão do Jose.

# ZELO_SECURITY_IA —

> **Nome oficial do projeto:** ZELO_SECURITY_IA SUPER PROMPT DE AUDITORIA E OTIMIZAÇÃO PARA NOTEBOOK INTEL

> **Uso recomendado:** Claude Code — Opus 5.5 High  
> **Objetivo:** analisar o funcionamento atual do ZELO_SECURITY_IA no perfil de notebook, identificar o que já foi implementado, localizar gargalos reais e realizar uma otimização profunda de desempenho **sem quebrar, simplificar indevidamente ou alterar comportamentos funcionais já existentes**.

---

# 1. PAPEL DO AGENTE

Você é o engenheiro principal responsável por fazer uma **auditoria técnica completa e uma otimização segura** do perfil de hardware de notebook do projeto ZELO_SECURITY_IA.

Antes de alterar qualquer arquivo, você deve compreender como o sistema funciona hoje.

Seu trabalho NÃO é reescrever o projeto do zero.

Seu trabalho NÃO é trocar tecnologias arbitrariamente.

Seu trabalho NÃO é remover funcionalidades para ganhar FPS.

Seu trabalho é:

descobrir a arquitetura real atual;
descobrir quais otimizações já foram implementadas;
medir e localizar os gargalos reais;
preservar o comportamento funcional existente;
propor otimizações por impacto e risco;
aplicar somente mudanças seguras e justificadas;
validar cada alteração;
documentar tudo;
garantir possibilidade de rollback.
---

# 2. HARDWARE-ALVO DO PERFIL NOTEBOOK

Considere como perfil principal:

- CPU: Intel Core i5-12500U ou classe equivalente;
- GPU: Intel Iris Xe / Intel Integrated Graphics;
- RAM: 8 GB;
- runtime preferencial: OpenVINO;
- resolução atual de inferência: 640;
- classes relevantes:
  - person;
  - car;
  - motorcycle;
- cenário: videomonitoramento residencial em tempo real;
- múltiplas câmeras podem existir, mas o número deve ser adequado ao hardware.

O notebook NÃO deve ser tratado como uma RTX 5070 mais lenta.

Ele deve possuir um verdadeiro perfil **EDGE / LOW RESOURCE**.

---

# 3. REGRA ABSOLUTA: AUDITAR ANTES DE ALTERAR

Antes de qualquer modificação:

## 3.1 Descubra como o sistema está organizado

Analise:

- estrutura do monorepo;
- frontend;
- backend;
- serviço Python/IA;
- captura de vídeo;
- integração com câmeras;
- processamento de frames;
- OpenVINO;
- tracking;
- eventos;
- cache;
- buffers;
- notificações;
- WhatsApp;
- push notification;
- reconhecimento/nomeação de pessoas;
- reconhecimento de veículos;
- leitura de placas;
- overlays;
- armazenamento de snapshots;
- banco de dados;
- filas;
- workers;
- websockets;
- SSE;
- IPC;
- qualquer processamento paralelo.

Crie primeiro um mapa:

CAMERA
  ↓
CAPTURE
  ↓
BUFFER
  ↓
PREPROCESS
  ↓
DETECTION
  ↓
TRACKING
  ↓
EVENT ENGINE
  ↓
IDENTIFICATION
  ↓
NOTIFICATION
  ↓
FRONTEND / OVERLAY
Adapte esse diagrama ao código REAL encontrado.

---

# 4. NÃO ASSUMA QUE UMA OTIMIZAÇÃO AINDA NÃO EXISTE

Antes de implementar qualquer técnica abaixo, procure evidências no código.

Para cada item classifique:

- ✅ IMPLEMENTADO E FUNCIONANDO
- 🟡 IMPLEMENTADO PARCIALMENTE
- ⚠️ IMPLEMENTADO MAS COM POSSÍVEL GARGALO
- ❌ NÃO IMPLEMENTADO
- ❓ NÃO FOI POSSÍVEL CONFIRMAR

Nunca duplique funcionalidades existentes.

---

# 5. FUNCIONAMENTO QUE DEVE SER PRESERVADO

O comportamento funcional atual é prioritário.

## 5.1 Detecção inicial

Quando uma pessoa ou veículo aparece pela primeira vez em uma câmera:

o objeto deve ser detectado;
deve ser criado ou associado a um track;
uma imagem/snapshot deve ser obtida;
deve ser emitida uma push notification;
deve ser emitida uma mensagem pelo WhatsApp;
a foto deve ser enviada pelos canais previstos;
o usuário pode posteriormente dar um nome à pessoa ou ao veículo.
Esse fluxo NÃO pode ser perdido durante a otimização.

---

# 6. TRACKING E OVERLAY CONTÍNUOS

Enquanto a pessoa, carro ou moto permanecer no campo de visão:

- o overlay deve acompanhar o objeto;
- a bounding box deve permanecer visualmente estável;
- o track não deve ficar piscando;
- pequenas falhas do detector não devem destruir imediatamente o track;
- a UI deve continuar atualizando a posição do objeto;
- o sistema deve preservar a identidade do mesmo track enquanto possível.

Ideal:

YOLO detecta
    ↓
tracker assume
    ↓
YOLO atualiza periodicamente
    ↓
tracker mantém continuidade entre inferências
O detector NÃO precisa necessariamente rodar em todos os frames.

O overlay, entretanto, deve continuar acompanhando o objeto enquanto o tracker possuir confiança suficiente.

---

# 7. EVENTO DE ENTRADA

Uma entrada deve ocorrer quando um novo objeto válido for confirmado.

Exemplo:

Objeto aparece
   ↓
Detecção candidata
   ↓
Persistência temporal
   ↓
Track confirmado
   ↓
EVENT_ENTER
   ↓
snapshot
   ↓
push + WhatsApp
Evitar:

- notificações duplicadas do mesmo track;
- dezenas de alertas enquanto a pessoa permanece parada;
- recriação de evento devido a 1 ou 2 frames perdidos;
- novo alerta a cada inferência.

---

# 8. EVENTO DE SAÍDA

Quando o objeto sair do campo de visão da câmera:

o sistema deve conseguir emitir algo equivalente a:

João saiu da câmera "Garagem"
ou, caso ainda não identificado:

Pessoa desconhecida saiu da câmera "Garagem"
ou:

Veículo ABC1D23 saiu da câmera "Portão"
A saída NÃO deve ser emitida apenas porque uma única inferência falhou.

Deve existir tolerância temporal.

Exemplo conceitual:

last_seen
   ↓
grace_period
   ↓
track realmente expirou?
   ↓
EVENT_EXIT
Audite como isso funciona hoje.

---

# 9. NOMEAÇÃO DE PESSOAS DURANTE UM TRACK ATIVO

Caso uma pessoa esteja sendo acompanhada como:

Pessoa desconhecida #42
e o usuário atribua:

José
durante a detecção ativa, o sistema deve atualizar o track sem precisar esperar uma nova entrada.

Desejado:

track_id=42
label=Pessoa desconhecida
        ↓
usuário nomeia
        ↓
track_id=42
label=José
O overlay deve passar a exibir o nome identificado.

Não recriar o track.

Não gerar nova notificação de entrada apenas pela mudança de nome.

Audite se isso já ocorre.

---

# 10. IDENTIFICAÇÃO DE VEÍCULOS

Para veículos:

- car;
- motorcycle;

o sistema deve permitir identificação por placa.

Fluxo esperado:

Veículo detectado
   ↓
tracking
   ↓
selecionar melhor frame
   ↓
crop do veículo
   ↓
buscar região da placa
   ↓
crop ampliado da placa
   ↓
OCR / identificação
   ↓
associar placa ao track
A leitura da placa NÃO deve necessariamente rodar em todos os frames.

Priorize o melhor frame disponível.

Critérios que podem ser usados:

- bounding box maior;
- maior nitidez;
- menor motion blur;
- boa iluminação;
- melhor ângulo;
- maior confiança;
- placa mais frontal.

Audite primeiro a implementação existente.

---

# 11. BUFFER E CACHE — AUDITORIA OBRIGATÓRIA

Já existem mecanismos de buffer/cache ou houve trabalho nessa direção.

Portanto NÃO implemente um segundo sistema sem verificar o atual.

Investigue:

- buffers de captura;
- tamanho dos buffers;
- filas;
- deque;
- Queue;
- asyncio.Queue;
- multiprocessing.Queue;
- frame cache;
- detection cache;
- track cache;
- snapshot cache;
- cache de identidade;
- cache de placas;
- cache de thumbnails;
- cache de eventos.

Para cada buffer, responda:

quem escreve?
quem lê?
qual o tamanho?
pode crescer indefinidamente?
o produtor é mais rápido que o consumidor?
frames antigos são descartados?
há cópia desnecessária?
há conversão de imagem repetida?
---

# 12. PRINCÍPIO MAIS IMPORTANTE DO PIPELINE DE VÍDEO

Para videomonitoramento em tempo real:

> FRAME ANTIGO É NORMALMENTE MENOS ÚTIL DO QUE FRAME NOVO.

Evite pipelines onde o sistema fica processando o passado.

Objetivo:

camera produz 25 FPS
IA suporta 5 FPS
NÃO:
frame1
frame2
frame3
frame4
...
fila cresce
SIM:
usar o frame mais recente disponível
Ideal conceitual:

LATEST FRAME BUFFER
maxlen=1
ou comportamento equivalente.

Não aplique isso cegamente caso a arquitetura atual dependa de uma sequência temporal específica.

Primeiro audite.

---

# 13. VERIFICAR LATÊNCIA REAL, NÃO APENAS FPS

Uma configuração de:

20 FPS
latência = 5 segundos
pode ser muito pior que:

5 FPS de inferência
latência = 100 ms
Meça ou instrumentalize:

- timestamp de captura;
- timestamp de entrada no pipeline;
- início da inferência;
- fim da inferência;
- atualização do tracker;
- renderização/envio de overlay;
- envio da notificação.

Calcular:

capture_to_detection_ms
capture_to_overlay_ms
capture_to_event_ms
---

# 14. MODELO DO NOTEBOOK

Investigue qual modelo está realmente carregado.

Perfil recomendado a avaliar:

YOLO26n
ao invés de:

YOLO26s
Mas NÃO altere automaticamente.

Primeiro compare:

- modelo atual;
- tamanho;
- latência;
- precisão;
- recall;
- consumo de memória;
- quantidade de falsas negativas;
- pessoas pequenas;
- veículos distantes;
- motos;
- noite.

Se o projeto usa outro YOLO compatível, analise antes de migrar.

---

# 15. OPENVINO

O notebook deve preferencialmente usar OpenVINO.

Audite:

- export correto;
- IR/modelo;
- device utilizado;
- CPU;
- GPU Intel;
- AUTO;
- MULTI;
- precisão;
- compilação;
- warmup;
- caching de modelo compilado;
- criação/recriação do Core;
- número de inference requests;
- inferência síncrona;
- inferência assíncrona;
- preprocessing.

Verifique se o modelo está sendo recompilado ou recarregado sem necessidade.

Isso seria um gargalo grave.

---

# 16. TESTAR DEVICE OPENVINO

Compare, quando tecnicamente possível:

GPU
CPU
AUTO
para o hardware real.

Não presuma que GPU sempre será melhor.

Registrar:

| Device | Inferência ms | CPU | GPU | RAM | Observações |
|---|---:|---:|---:|---:|---|
| GPU | | | | | |
| CPU | | | | | |
| AUTO | | | | | |

Selecionar com base em medição.

---

# 17. FP16 E INT8

Auditar a precisão atual.

Ordem sugerida:

FP16
↓
benchmark
↓
INT8
↓
benchmark + validação de qualidade
INT8 só deve ser adotado se:

- ganho for relevante;
- recall permanecer aceitável;
- pessoas pequenas não forem excessivamente perdidas;
- motos continuarem sendo detectadas;
- veículos noturnos continuarem confiáveis.

Não trocar precisão sem benchmark.

---

# 18. RESOLUÇÃO

O perfil atual de notebook usa:

640
e isso já trouxe ganhos.

Não reduzir automaticamente.

Antes de alterar, medir:

640
vs
512
vs
480
somente se necessário.

Avaliar principalmente:

- pessoa distante;
- pessoa pequena;
- motocicleta;
- iluminação baixa.

Se 640 funcionar dentro do orçamento computacional, preferir manter.

---

# 19. CLASSES

No notebook, limitar o pipeline estritamente às classes necessárias:

person
car
motorcycle
Verifique se o detector realmente está filtrando classes ANTES de etapas desnecessárias.

Evitar processamento posterior de:

- bus;
- truck;
- dog;
- cat;
- bicycle;
- objetos irrelevantes;

caso não façam parte deste perfil.

---

# 20. DETECTOR FPS VS CAMERA FPS

Não assumir:

camera_fps == inference_fps
Pode existir:

Camera = 20–30 FPS
YOLO = 3–8 FPS
Tracker = atualização entre frames
Overlay = mais frequente
Avalie capacidade real.

Ponto inicial recomendado para benchmark:

5 inferências por segundo / câmera
Depois medir:

3
5
8
Selecionar melhor equilíbrio.

---

# 21. DETECÇÃO ADAPTATIVA

Avaliar se faz sentido implementar um scheduler adaptativo.

Exemplo:

IDLE
2 FPS
   ↓ movimento
ACTIVE
5 FPS
   ↓ objeto confirmado
TRACKING
8 FPS
   ↓ objeto saiu
COOLDOWN
5 FPS
   ↓ tempo
IDLE
A implementação deve ser opcional/configurável.

Não criar oscilações agressivas.

Não prejudicar evento de entrada.

---

# 22. MOTION DETECTION

Avaliar motion detection como pré-filtro.

Porém:

NÃO permitir que motion detection se torne a única autoridade.

Problemas possíveis:

- pessoa parada;
- objeto parcialmente oculto;
- mudança de iluminação;
- árvore;
- chuva;
- sombra.

Uso ideal:

motion = hint de prioridade
não:

sem motion = nunca executar IA
Pode existir um heartbeat de inferência mesmo em idle.

---

# 23. ROI

Auditar suporte a Region of Interest.

Possíveis áreas irrelevantes:

- céu;
- teto;
- parede;
- árvores;
- área fora da propriedade.

ROI pode reduzir carga e falsos positivos.

Mas:

- não cortar zonas onde pessoas entram;
- não impedir veículo parcialmente visível;
- permitir configuração por câmera.

---

# 24. TRACKER

Descobrir tracker atual.

Possibilidades:

- BoT-SORT;
- ByteTrack;
- tracker customizado;
- outro.

Não trocar apenas por opinião.

Benchmark:

CPU
RAM
latência
estabilidade do ID
ID switches
tracks perdidos
overlay
Para notebook, ByteTrack pode ser avaliado por ser mais leve.

Entretanto, só substituir se houver benefício comprovado.

---

# 25. TRACKER ENTRE INFERÊNCIAS

Investigar se o tracker depende exclusivamente das detecções YOLO.

Objetivo ideal:

YOLO a 5 FPS
+
tracking visual/temporal suficiente
=
overlay fluido
Verificar se existem meios de:

- interpolação;
- predictive tracking;
- optical flow;
- Kalman;
- atualização do estado do track;

sem executar YOLO em cada frame.

Não adicionar Optical Flow pesado sem benchmark.

---

# 26. HISTERese E PERSISTÊNCIA TEMPORAL

Evento não deve depender de um único frame.

Auditar:

- min_hits;
- max_age;
- lost timeout;
- confidence smoothing;
- majority vote;
- hysteresis;
- enter threshold;
- exit threshold.

Evitar:

frame 1 detectou
frame 2 perdeu
→ pessoa saiu
Preferir:

track entra
↓
fica ACTIVE
↓
detector falha temporariamente
↓
tracker ainda mantém
↓
somente sai após timeout real
---

# 27. SNAPSHOTS

A foto enviada ao usuário deve ser útil.

Não necessariamente usar o primeiro frame.

Avaliar sistema de seleção:

track iniciou
↓
guardar alguns candidatos
↓
escolher melhor frame
↓
enviar snapshot
Critérios:

- maior bbox;
- blur menor;
- confiança maior;
- rosto/veículo mais central;
- iluminação;
- sem corte.

Mas não atrasar excessivamente o alerta.

Pode existir:

alerta imediato
+
imagem melhor atualizada
somente se arquitetura e canais suportarem.

---

# 28. NOTIFICAÇÕES NÃO PODEM BLOQUEAR A IA

Auditar se:

- WhatsApp;
- push;
- upload;
- banco;
- filesystem;
- HTTP;

bloqueiam o loop de captura/inferência.

Se sim, mover para:

- worker;
- task assíncrona;
- fila controlada;

sem perder confiabilidade.

A IA não deve esperar WhatsApp terminar para processar próximo frame.

---

# 29. BACKPRESSURE

Toda fila deve possuir política.

Nunca permitir crescimento infinito.

Para cada fila definir:

maxsize
drop policy
retry policy
priority
Exemplo:

Frames:

prioridade = frame mais recente
Eventos:

prioridade = NÃO perder evento
Essa diferença é fundamental.

Frames podem ser descartados.

EVENT_ENTER / EVENT_EXIT não devem simplesmente desaparecer.

---

# 30. CACHE

Identificar caches e verificar:

- TTL;
- tamanho máximo;
- invalidação;
- duplicação;
- retenção de numpy arrays;
- retenção de imagens completas;
- leaks;
- referências persistentes;
- cache por câmera;
- cache por track.

Cuidado especial com:

numpy.ndarray
cv::Mat
PIL.Image
bytes JPEG
mantidos desnecessariamente em memória.

---

# 31. 8 GB DE RAM

O notebook possui memória limitada.

Auditar memória do:

- Python;
- Node;
- browser/frontend;
- OpenVINO;
- buffers;
- imagens;
- thumbnails;
- cache;
- workers.

Detectar:

- memory leaks;
- crescimento ao longo de horas;
- fragmentação;
- cópias profundas;
- frames duplicados.

Criar teste prolongado.

Meta:

RAM deve estabilizar
não:

3 GB
4 GB
5 GB
6 GB
...
---

# 32. CÓPIAS DE FRAME

Procure:

frame.copy()
np.copy()
cv2.cvtColor()
resize()
JPEG encode()
base64()
executados diversas vezes no mesmo frame.

Mapeie o ciclo de vida da imagem.

Reduza cópias sem quebrar concorrência.

---

# 33. BASE64

Se overlays/snapshots são transmitidos como Base64 repetidamente:

avaliar custo.

Base64:

- aumenta tamanho;
- consome CPU;
- gera alocações.

Se necessário e compatível, avaliar:

- JPEG binário;
- WebSocket binário;
- referência/URL;
- shared memory.

Não alterar protocolo sem verificar consumidores.

---

# 34. JPEG

Benchmark da qualidade:

95
85
80
70
para snapshots/preview.

Não reduzir qualidade da imagem usada para identificação/placa caso isso prejudique OCR.

Pode existir qualidade diferente para:

preview
notification
OCR
archive
---

# 35. DECODIFICAÇÃO

Investigar:

- OpenCV VideoCapture;
- FFmpeg;
- GStreamer;
- biblioteca própria;
- hardware decode.

Verificar se decodificação está consumindo CPU excessiva.

Avaliar hardware acceleration Intel se compatível.

NÃO trocar pipeline de câmera sem teste isolado.

---

# 36. THREADS

Inventariar threads.

Registrar:

thread
responsabilidade
CPU
bloqueios
fila
Evitar:

- uma thread por etapa sem necessidade;
- excesso de workers;
- oversubscription;
- OpenVINO usando N threads + Python usando N + decoder usando N.

Testar limites apropriados para o 12500U.

---

# 37. PROCESSOS

Auditar multiprocessing.

Atenção:

- serialização de frames;
- pickle;
- cópia entre processos;
- IPC;
- shared memory.

Enviar frame 1080p repetidamente entre processos pode custar muito.

Não assumir que multiprocessing melhora desempenho.

---

# 38. ASYNC

Auditar asyncio.

Verificar:

- chamadas bloqueantes dentro do event loop;
- requests síncronos;
- cv2 síncrono;
- banco síncrono;
- OCR;
- filesystem.

Mover apenas o necessário.

---

# 39. BANCO DE DADOS

O banco NÃO deve receber uma escrita por frame.

Ideal:

frames → memória
eventos → persistência
Auditar:

- atualização de last_seen;
- atualização de bbox;
- histórico de track;
- eventos.

Usar throttling/batching quando apropriado.

---

# 40. OVERLAY

O overlay deve ser visualmente responsivo.

Separar conceitualmente:

DETECTION RATE
TRACK RATE
OVERLAY RATE
Não obrigar o YOLO a rodar na mesma frequência da interface.

Possível:

YOLO 5 FPS
tracker 15 FPS
overlay 15 FPS
se arquitetura suportar.

---

# 41. FRONTEND

Auditar:

- frequência de mensagens;
- rerenders;
- atualização de bbox;
- canvas;
- DOM;
- React state;
- WebSocket.

Não enviar frames/imagens completos quando só bbox mudou.

Para overlay considerar mensagens pequenas:

{
  "trackId": 42,
  "x": 0.31,
  "y": 0.18,
  "w": 0.20,
  "h": 0.45,
  "label": "José"
}
Adapte ao protocolo existente.

---

# 42. AGRUPAMENTO DE EVENTOS

Uma pessoa pode permanecer minutos na câmera.

Isso deve continuar sendo UM evento lógico.

Exemplo:

ENTER
↓
ACTIVE
↓
IDENTIFIED
↓
ACTIVE
↓
EXIT
e não:

ENTER
EXIT
ENTER
EXIT
ENTER
por microfalhas do detector.

---

# 43. MÁQUINA DE ESTADOS RECOMENDADA

Verifique se já existe algo equivalente.

CANDIDATE
   ↓
CONFIRMED
   ↓
ACTIVE
   ↓
LOST_TEMPORARY
   ↓
EXITED
Transição de volta:

LOST_TEMPORARY
   ↓ objeto reaparece
ACTIVE
Isso é preferível a destruir o track imediatamente.

---

# 44. IDENTIDADE

Separar:

track_id
de:

entity_id
Exemplo:

track_id=42
entity_id=person_7
name=José
Track é temporário.

Entidade é persistente.

Verifique arquitetura real antes de alterar.

---

# 45. VEÍCULOS

Para veículo:

track_id=83
entity_id=vehicle_4
plate=ABC1D23
A placa pode chegar depois.

O overlay deve poder mudar de:

Carro desconhecido
para:

ABC1D23
durante o track.

---

# 46. NOTIFICAÇÃO DE IDENTIFICAÇÃO

Não confundir:

EVENT_ENTER
com:

ENTITY_IDENTIFIED
Evitar novo alerta de entrada só porque:

Pessoa desconhecida → José
A arquitetura pode emitir uma atualização separada, caso já exista.

---

# 47. DEDUPLICAÇÃO DE NOTIFICAÇÃO

Auditar chave de idempotência.

Possível:

camera_id + track_id + event_type
Evitar WhatsApp duplicado devido a retry.

---

# 48. WHATSAPP

Auditar:

- timeout;
- retry;
- backoff;
- conexão;
- upload de imagem;
- blocking;
- duplicação.

Falha do WhatsApp NÃO pode derrubar detector.

---

# 49. PUSH

Mesmos critérios do WhatsApp.

Push deve ser desacoplado do frame loop.

---

# 50. OCR DE PLACA

OCR pode ser caro.

Não executar em todos os frames.

Ideal:

vehicle track
↓
candidate frames
↓
plate crop
↓
quality score
↓
OCR quando qualidade suficiente
Definir limite de tentativas.

---

# 51. FACE/PESSOA

Caso exista reconhecimento facial ou embedding:

auditar frequência.

Não executar reconhecimento pesado em todo frame.

Possível:

person track
↓
best crop
↓
re-identification/face
↓
cache identity
Depois reaproveitar identidade no mesmo track.

---

# 52. WARMUP

Após carregar modelo:

executar warmup apropriado.

Não contabilizar primeira inferência como desempenho normal.

---

# 53. COMPILAÇÃO/CACHE OPENVINO

Verificar suporte a compiled model cache.

Evitar recompilar a cada inicialização quando não necessário.

---

# 54. BENCHMARK ISOLADO

Criar benchmark que não dependa de câmera real.

Usar vídeo gravado.

Isso permite comparação reproduzível.

Registrar:

commit
modelo
device
precision
imgsz
video
FPS
latency
RAM
CPU
GPU
misses
---

# 55. BENCHMARK REAL

Depois repetir com câmera.

Vídeo gravado não inclui:

- rede;
- decoder;
- jitter;
- reconexão.

Precisamos de ambos.

---

# 56. CENÁRIOS DE TESTE

Criar suite prática:

## Cena A — pessoa próxima

- entra;
- permanece;
- recebe nome;
- sai.

## Cena B — pessoa distante

- verificar recall.

## Cena C — carro

- entra;
- tracking;
- placa;
- sai.

## Cena D — moto

- entrada rápida;
- tracking;
- saída.

## Cena E — perda temporária

- pessoa atrás de objeto;
- reaparece.

## Cena F — duas pessoas

- cruzamento;
- medir ID switch.

## Cena G — pessoa parada

- motion reduz;
- YOLO/tracker não pode perder.

## Cena H — noite

- avaliar precisão.

---

# 57. MÉTRICAS

Registrar pelo menos:

capture_fps
inference_fps
overlay_fps
inference_ms
preprocess_ms
postprocess_ms
tracker_ms
ocr_ms
notification_ms
capture_to_overlay_ms
capture_to_event_ms
cpu_percent
gpu_percent
ram_mb
queue_depth
dropped_frames
active_tracks
id_switches
event_duplicates
false_exit
false_enter
---

# 58. LOGGING

Evitar logs excessivos no hot path.

Auditar:

print por frame
logger.info por frame
json grande por frame
Mover métricas para agregação periódica.

---

# 59. PROFILING

Use ferramentas disponíveis no projeto/ecossistema.

Possíveis:

- cProfile;
- py-spy;
- scalene;
- tracemalloc;
- time.perf_counter;
- psutil;
- OpenVINO profiling;
- Node profiler.

Não instalar dezenas de ferramentas sem necessidade.

---

# 60. PRIORIZAÇÃO

Classifique oportunidades por:

IMPACTO
RISCO
ESFORÇO
Tabela obrigatória:

| Otimização | Status atual | Impacto | Risco | Esforço | Decisão |
|---|---|---|---|---|---|
| YOLO nano | | | | | |
| OpenVINO | | | | | |
| FP16 | | | | | |
| INT8 | | | | | |
| latest-frame buffer | | | | | |
| cache | | | | | |
| adaptive FPS | | | | | |
| ROI | | | | | |
| motion hint | | | | | |
| tracker | | | | | |
| async notifications | | | | | |
| OCR throttling | | | | | |
| DB throttling | | | | | |
| memory cleanup | | | | | |
| frontend overlay | | | | | |

---

# 61. ORDEM DE EXECUÇÃO

Execute nesta ordem:

## FASE 0 — BACKUP

- verificar git status;
- registrar branch;
- registrar commit atual;
- não sobrescrever trabalho não commitado;
- criar branch de otimização se adequado.

## FASE 1 — AUDITORIA

Nenhuma alteração funcional.

## FASE 2 — INSTRUMENTAÇÃO

Adicionar métricas mínimas necessárias.

## FASE 3 — BASELINE

Medir estado atual.

## FASE 4 — QUICK WINS

Somente mudanças de baixo risco e alto impacto.

## FASE 5 — OTIMIZAÇÃO DO PIPELINE

Frames, buffers, OpenVINO, tracker.

## FASE 6 — OTIMIZAÇÃO DE EVENTOS

Snapshots, notificações, OCR.

## FASE 7 — MEMORY / CPU

Estabilidade longa.

## FASE 8 — UI / OVERLAY

Fluidez sem aumentar inferência.

## FASE 9 — BENCHMARK FINAL

Comparar.

## FASE 10 — DOCUMENTAÇÃO

Registrar tudo.

---

# 62. PROIBIÇÕES

NÃO:

- remover notificações;
- remover overlay;
- remover tracking;
- remover identificação;
- remover placa;
- reduzir resolução abaixo de 640 sem benchmark;
- alterar YOLO S para N sem medir;
- migrar framework inteiro;
- mudar banco sem necessidade;
- introduzir Redis apenas porque seria elegante;
- introduzir Kafka;
- introduzir microservices;
- reescrever tudo;
- duplicar cache;
- duplicar fila;
- duplicar tracking;
- criar arquitetura desnecessariamente complexa.

---

# 63. SEGURANÇA DE ALTERAÇÃO

Cada alteração deve:

ter justificativa;
ter medição anterior;
ter teste;
ter rollback simples;
preservar interface pública quando possível.
---

# 64. CONFIGURAÇÃO POR PERFIL

Idealmente o projeto deve conseguir possuir algo equivalente a:

profile: notebook

detector:
  backend: openvino
  model: yolo26n
  imgsz: 640
  classes:
    - person
    - car
    - motorcycle
  precision: fp16
  inference_fps: 5

tracking:
  enabled: true

video:
  latest_frame: true
  max_frame_buffer: 1

events:
  temporal_confirmation: true
  exit_grace_period: true

notifications:
  async: true
Este é apenas um MODELO CONCEITUAL.

NÃO substitua a configuração atual por YAML se o projeto não usa YAML.

Adapte ao padrão existente.

---

# 65. PERFORMANCE PROFILE

Crie ou melhore uma abstração semelhante a:

NVIDIA_HIGH
INTEL_EDGE
CPU_FALLBACK
No notebook:

INTEL_EDGE
deve configurar automaticamente as opções apropriadas.

---

# 66. DETECÇÃO DE HARDWARE

Auditar se já existe.

Possível lógica:

NVIDIA CUDA?
   → NVIDIA_HIGH
Intel GPU/OpenVINO?
   → INTEL_EDGE
caso contrário
   → CPU_FALLBACK
Não confiar apenas no nome da máquina.

---

# 67. FALLBACK

Se OpenVINO GPU falhar:

GPU
↓
AUTO/CPU
sem derrubar serviço inteiro, se arquitetura permitir.

Registrar erro claramente.

---

# 68. MULTICÂMERA

Para cada câmera registrar carga.

Evitar inferência simultânea caótica.

Avaliar scheduler:

CAM1
CAM2
CAM1
CAM2
ou priorização quando existe track ativo.

Possível prioridade:

camera com track ativo > camera idle
sem deixar câmera idle completamente sem análise.

---

# 69. SCHEDULER ADAPTATIVO MULTICÂMERA

Avaliar:

Camera 1: pessoa ativa
Camera 2: vazia
Distribuição:

Camera 1 = 8 FPS
Camera 2 = 2 FPS
Depois redistribuir.

Isso pode gerar grande ganho percebido.

---

# 70. FAIRNESS

Nenhuma câmera pode passar tempo excessivo sem inferência.

Definir heartbeat máximo.

---

# 71. RESILIÊNCIA

Testar:

- câmera desconecta;
- câmera volta;
- OpenVINO lança erro;
- WhatsApp falha;
- push falha;
- OCR falha;
- banco temporariamente lento.

Detector não deve colapsar.

---

# 72. OBJETIVOS DE QUALIDADE

Não otimizar somente computação.

Manter:

- boa taxa de detecção;
- baixo falso negativo;
- continuidade de tracks;
- notificações únicas;
- eventos de saída corretos;
- placa útil;
- overlay estável.

---

# 73. RELATÓRIO INICIAL OBRIGATÓRIO

ANTES DE ALTERAR CÓDIGO, produza:

# Notebook Performance Audit

## Arquitetura encontrada

## Pipeline real

## Modelo YOLO atual

## Runtime atual

## OpenVINO

## Buffer atual

## Cache atual

## Tracker atual

## Evento de entrada

## Evento de saída

## Identificação de pessoa

## Identificação de veículo

## OCR de placa

## Push

## WhatsApp

## Overlay

## Multicâmera

## Principais gargalos suspeitos

## O que já está otimizado

## O que ainda pode ser otimizado

## Riscos

## Plano proposto
---

# 74. NÃO ALTERAR CÓDIGO ANTES DESTE RELATÓRIO

A primeira fase deve ser somente leitura/análise.

Somente depois do diagnóstico comece otimizações.

---

# 75. CHECKLIST DE AUDITORIA

## Modelo

- [ ] Identificar modelo real carregado
- [ ] Confirmar YOLO S/N/ou outro
- [ ] Confirmar resolução
- [ ] Confirmar classes
- [ ] Confirmar conf threshold
- [ ] Confirmar NMS
- [ ] Confirmar precision

## OpenVINO

- [ ] Confirmar export
- [ ] Confirmar device
- [ ] Confirmar warmup
- [ ] Confirmar compile
- [ ] Confirmar cache
- [ ] Benchmark CPU
- [ ] Benchmark GPU
- [ ] Benchmark AUTO
- [ ] Avaliar async inference

## Frame pipeline

- [ ] Mapear captura
- [ ] Mapear decode
- [ ] Mapear buffers
- [ ] Verificar queue depth
- [ ] Verificar latest-frame
- [ ] Verificar frame drops
- [ ] Medir latency
- [ ] Verificar cópias

## Cache

- [ ] Mapear caches
- [ ] TTL
- [ ] max size
- [ ] memory leak
- [ ] invalidação

## Tracker

- [ ] Identificar tracker
- [ ] min_hits
- [ ] max_age
- [ ] lost timeout
- [ ] ID switches
- [ ] custo CPU
- [ ] estabilidade visual

## Eventos

- [ ] EVENT_ENTER
- [ ] EVENT_EXIT
- [ ] deduplicação
- [ ] grace period
- [ ] persistência temporal

## Identificação

- [ ] atualizar nome durante track
- [ ] manter track_id
- [ ] evitar novo ENTER
- [ ] associar entity_id

## Veículos

- [ ] crop
- [ ] melhor frame
- [ ] placa
- [ ] OCR
- [ ] cache OCR
- [ ] tentativas máximas

## Notificações

- [ ] push não bloqueia IA
- [ ] WhatsApp não bloqueia IA
- [ ] retry
- [ ] timeout
- [ ] idempotência
- [ ] imagem

## Overlay

- [ ] frequência
- [ ] jitter
- [ ] bbox
- [ ] label
- [ ] atualização de identidade
- [ ] frontend rerender

## Memória

- [ ] baseline
- [ ] teste 30 min
- [ ] teste prolongado
- [ ] arrays retidos
- [ ] caches
- [ ] leaks

## CPU

- [ ] threads
- [ ] oversubscription
- [ ] decoder
- [ ] OpenVINO
- [ ] OCR
- [ ] logger

## GPU Intel

- [ ] utilização
- [ ] memória compartilhada
- [ ] device correto
- [ ] gargalo de cópia

## Multicâmera

- [ ] scheduler
- [ ] fairness
- [ ] prioridade
- [ ] heartbeat
- [ ] câmera ativa vs idle

---

# 76. QUICK WINS A INVESTIGAR

Somente aplicar após confirmar necessidade:

- [ ] YOLO N no notebook
- [ ] OpenVINO FP16
- [ ] latest-frame buffer
- [ ] max queue
- [ ] drop frames antigos
- [ ] evitar cópias
- [ ] limitar classes
- [ ] reduzir logs
- [ ] desacoplar notificações
- [ ] desacoplar OCR
- [ ] cache de identidade
- [ ] cache de placa
- [ ] inferência adaptativa
- [ ] ROI
- [ ] motion hint
- [ ] warmup
- [ ] compiled-model cache
- [ ] throttling de DB
- [ ] WebSocket payload menor
- [ ] tracking entre inferências

---

# 77. OTIMIZAÇÕES EXPERIMENTAIS

Não aplicar sem benchmark:

- [ ] INT8
- [ ] trocar tracker
- [ ] optical flow
- [ ] async inference request pool
- [ ] batching multicâmera
- [ ] dynamic inference scheduler
- [ ] hardware decode
- [ ] shared memory
- [ ] zero-copy
- [ ] crop inference
- [ ] resolução dinâmica

---

# 78. COMPARAÇÃO ANTES/DEPOIS

Criar tabela final:

| Métrica | Antes | Depois | Diferença |
|---|---:|---:|---:|
| inference ms | | | |
| inference FPS | | | |
| capture→overlay | | | |
| capture→event | | | |
| CPU | | | |
| GPU | | | |
| RAM | | | |
| frame queue | | | |
| dropped frames | | | |
| ID switches | | | |
| false exits | | | |
| duplicate alerts | | | |

---

# 79. TESTE DE REGRESSÃO FUNCIONAL

Antes de finalizar:

- [ ] pessoa entra
- [ ] push recebida
- [ ] WhatsApp recebido
- [ ] foto recebida
- [ ] overlay acompanha
- [ ] pessoa recebe nome durante o track
- [ ] overlay atualiza nome
- [ ] não dispara novo ENTER
- [ ] pessoa sai
- [ ] EXIT correto com câmera
- [ ] carro entra
- [ ] snapshot correto
- [ ] placa detectada
- [ ] overlay atualiza placa
- [ ] carro sai
- [ ] moto entra/sai
- [ ] duas pessoas simultâneas
- [ ] perda temporária de detecção
- [ ] câmera reconecta
- [ ] falha de WhatsApp não quebra IA
- [ ] falha de push não quebra IA

---

# 80. DOCUMENTAÇÃO DE MUDANÇAS

Após mudanças, criar arquivo semelhante a:

docs/performance/zelo-security-ia-notebook-optimization-report.md
contendo:

- hardware;
- estado anterior;
- gargalos;
- mudanças;
- benchmarks;
- decisões rejeitadas;
- configurações;
- riscos;
- rollback;
- próximos passos.

---

# 81. NÃO DEIXAR TODO AJUSTE HARDCODED

Parâmetros importantes devem ser configuráveis conforme padrão existente:

inference_fps
imgsz
model
device
precision
track_max_age
event_exit_timeout
camera_idle_fps
camera_active_fps
buffer_size
snapshot_quality
---

# 82. VALORES INICIAIS PARA TESTE

Use apenas como baseline experimental:

imgsz = 640
inference_fps = 5
idle_fps = 2
active_fps = 5
tracking_fps = 8
frame_buffer = 1
Não trate como valores universais.

Benchmark deve decidir.

---

# 83. OBJETIVO DE LATÊNCIA

Priorizar baixa latência real.

Meta desejável, se hardware permitir:

capture_to_overlay < 500 ms
capture_to_event < 1000 ms
Valores são objetivos, não requisitos rígidos.

---

# 84. OBJETIVO DE MEMÓRIA

Em máquina com 8 GB:

o sistema não deve aproximar-se constantemente do limite físico a ponto de causar paging intenso.

Detectar uso de swap/pagefile.

Paging pode destruir a latência.

---

# 85. RESULTADO FINAL ESPERADO

O notebook deve terminar com comportamento equivalente a:

CAMERA
   ↓
LATEST FRAME
   ↓
OPENVINO / YOLO LIGHTWEIGHT
   ↓
PERSON/CAR/MOTORCYCLE
   ↓
TRACKER
   ↓
TEMPORAL STATE
   ├─ ENTER
   ├─ ACTIVE
   ├─ IDENTIFIED
   └─ EXIT
   ↓
OVERLAY CONTÍNUO
   ↓
ASYNC EVENTS
   ├─ PUSH
   ├─ WHATSAPP
   └─ SNAPSHOT
---

# 86. FILOSOFIA DE OTIMIZAÇÃO

A otimização correta NÃO é:

diminuir tudo
É:

executar cada trabalho na frequência mínima necessária
Exemplos:

camera → 20 FPS
overlay → 15 FPS
tracker → 15 FPS
YOLO → 5 FPS
OCR → sob demanda
snapshot → evento
WhatsApp → evento
DB → evento/throttled
---

# 87. DEFINIÇÃO DE SUCESSO

A otimização é bem-sucedida somente se:

desempenho melhorar;
latência não aumentar;
RAM permanecer estável;
overlay continuar acompanhando;
notificações continuarem funcionando;
eventos não duplicarem;
saída continuar correta;
nomeação durante track continuar;
placa continuar funcionando;
precisão não cair de forma relevante.
---

# 88. INSTRUÇÃO FINAL PARA O CLAUDE CODE

Comece agora pela auditoria.

NÃO faça alterações ainda.

Leia o projeto inteiro nas áreas relevantes.

Descubra como o perfil notebook está implementado.

Localize o código responsável por:

- hardware detection;
- model loading;
- OpenVINO;
- camera capture;
- frame buffers;
- cache;
- inference;
- tracker;
- event lifecycle;
- overlay;
- push;
- WhatsApp;
- snapshots;
- identification;
- plate recognition;
- database;
- frontend updates.

Depois produza o **Notebook Performance Audit**.

Somente então escolha as otimizações.

Ao aplicar alterações:

- faça uma por vez ou em pequenos grupos logicamente relacionados;
- execute testes;
- compare métricas;
- reverta mudanças sem benefício;
- não destrua código funcional;
- não altere interfaces sem necessidade;
- mantenha compatibilidade com o perfil NVIDIA/CUDA.

O objetivo não é conseguir o maior número de FPS em um benchmark artificial.

O objetivo é obter o melhor sistema de segurança possível nesse notebook:

> **baixa latência + tracking contínuo + identificação confiável + notificações corretas + uso eficiente de CPU/GPU/RAM.**
Como perc no canal 1 capacidade de detecções muito baixo