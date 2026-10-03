# integrations — CLAUDE.md

Adapters de controle da casa. Implementam a port `ControladorDeDispositivos` do domínio.

Regras globais: `CLAUDE.md` da raiz.

---

## Topologia atual da casa

Luzes **Tuya**, hoje integradas à Alexa. O objetivo é assumir esse controle sem depender da Alexa nem da nuvem Tuya.

```
ZELO_SECURITY_IA ──► Home Assistant ──► LocalTuya ──► lâmpadas (LAN)
                      └──────────► Tuya Cloud (fallback)
```

O agente deve suportar **qualquer equipamento compatível**, não só as luzes. Por isso o Home Assistant no meio: quando entrar tomada, sensor ou termostato de outra marca, o domínio não muda — só a configuração do HA.

---

## Caminhos de integração

| Opção                     | Quando usar                                                         |
| ------------------------- | ------------------------------------------------------------------- |
| **LocalTuya** (HA)        | **Preferido.** Controle direto na LAN, sem internet, latência baixa |
| **Tuya Cloud** (HA)       | Fallback e descoberta inicial de dispositivos                       |
| **Tuya Cloud API direta** | Só se abandonar o Home Assistant — não recomendado                  |

### LocalTuya exige local keys

Cada dispositivo Tuya tem `device_id` e `local_key`, obtidos pela conta de desenvolvedor Tuya IoT. Sem elas não há controle local.

**São credenciais.** Vão em variável de ambiente ou secret store, nunca em código versionado.

---

## Regras de implementação

- O adapter traduz `Comando` do domínio em chamada do HA — **não decide nada**. Desambiguação, validação e resolução de alvo são do domínio.
- Estado de dispositivo é **cacheado com TTL curto**, nunca assumido. Alguém pode ter apagado a luz no interruptor físico.
- Toda operação é idempotente: mandar "acender" numa luz já acesa não é erro.
- Falha de dispositivo devolve erro de domínio tipado, nunca exceção crua da lib.

---

## Nomeação de dispositivos

O nome no Home Assistant é o que o usuário vai falar. Configure nomes **naturais e distintos por cômodo** ("luz da sala", "luz da cozinha"), evitando nomes foneticamente próximos — o STT confunde "sala" e "sala de jantar" com facilidade.

Se dois dispositivos tiverem nomes parecidos, o `ResolvedorDeIntencao` vai cair em desambiguação com frequência e a experiência piora. Resolva na nomeação, não no código.

---

## Conviver com a Alexa

Não é necessário remover a Alexa. Ambas podem controlar os mesmos dispositivos via Tuya. Só tenha em mente que o estado pode mudar por fora — mais um motivo para o cache ter TTL curto e o sistema nunca assumir que conhece o estado atual.

---

## Câmera da Entrada (`camera/`)

A câmera Yoosee do SAFE_HOUSE, ao vivo no painel, com **pessoa** marcada pelo
YOLO e o aviso falado "Senhor, pessoa identificada passando na câmera." Só isso:
sem coletor, histórico de eventos, segunda opinião ou treino.

```
DLL Yoosee ─► NVDEC (hevc_cuvid) ─► NVENC (h264_nvenc) ─► WS /fluxo ─► API /camera ─► WebCodecs
                     └─► YOLO yolo26s, só classe pessoa, BoT-SORT
```

- **Hardware nas duas pontas, e no navegador também.** Encode no próprio
  processo, pelo PyAV; o navegador decodifica H.264 cru com `VideoDecoder`.
- **Parada enquanto ninguém assiste.** A sessão, o YOLO e a VRAM só existem com
  a camada aberta; 20s depois de fechar, a GPU volta ao Ollama.
- **Nunca junto com o SAFE_HOUSE ou o Yoosee.exe**: duas sessões para o mesmo
  aparelho colidem.
- Python do sistema (`py -V:3.12`), não o `voice/.venv`: é ele que tem o torch
  cu128. Os pesos ficam em `camera/modelos/` (fora do Git).
- O protocolo da DLL foi portado do SAFE_HOUSE com as regras que custaram caro
  lá (três formatos de registro, VPS antes de tudo, trava do canal). Releia o
  `MASTER_PLAN.md` de lá antes de mexer em `sessao_yoosee.py`.

### PTZ, som e avisos (2026-09-30)

- **PTZ nativo**, o mesmo quadro de 43 bytes que o Yoosee.exe manda pelo canal
  do vídeo (`enquadrar_user_data`). Um passo por pedido, com 80ms de intervalo
  mínimo; o painel pede a cada 200ms enquanto a tecla está presa.
- **Som**: o AAC ADTS da câmera vai cru ao navegador (bit 1 das flags) e é
  decodificado lá pelo `AudioDecoder`. Nasce mudo — o navegador exige gesto.
- **Chegada e saída**: `VigiaDePessoa` declara a saída depois de 10s sem
  ninguém; a duração vai da primeira à última vez visto. A chegada leva **uma**
  foto JPEG com as caixas desenhadas.
- Os avisos (voz, Web Push, WhatsApp) são da API: `AvisarPassagemNaCamera` e
  `apps/api/src/infrastructure/notificacao/`.

### Campainha da porta (2026-10-01)

Quem chega à grade da varanda **vindo da rua** faz o Zelo tocar a campainha
— nas caixas do PC, em todo navegador com o painel aberto e nos Echos — e
dizer quem é ("Senhor, <nome> está na porta de entrada da sua casa", ou
"alguém"). Push e WhatsApp levam a foto; desconhecida volta à pergunta "você
conhece?".

- **A zona é chão, não caixa**: o polígono `CAMERA_ZONA_DA_PORTA` é testado
  contra os **pés** (base da caixa). Padrão medido no vídeo de 2026-10-01
  08:09 — parado na calçada, de mão na grade, x≈0,67–0,70; passando pela
  grade, x≈0,72–0,76. O painel desenha a zona em âmbar.
- **`VigiaDaPorta`**: toca quando a trilha, vista fora antes, **some dentro**
  da zona (entrou) ou **fica 3s** nela (esperando). Quem nasce na grade —
  saindo de casa — não toca. Uma vez por trilha, 60s entre toques. No vídeo
  real, toca uma vez, aos 14,6s.
- **Só vale com a câmera na posição de sempre.** Calada enquanto segue alguém;
  depois de girar o PTZ à mão, volte a câmera antes de confiar nela.
- **Alexa** pela `alexa-remote2` (não oficial): som `ALEXA_SOM` + a frase na
  voz da Alexa. Login uma vez pelo proxy em `127.0.0.1:ALEXA_PORTA_LOGIN`;
  sessão em `apps/api/dados/alexa/` (credencial, fora do Git).
- No navegador, o som só sai com a página aberta e já tocada uma vez (regra de
  áudio dos navegadores). Celular com a tela apagada recebe o push.

### Várias câmeras, Config. Câmera e zona presa ao chão (2026-10-01)

- **Uma sessão da DLL por processo** (`sessao_yoosee.py`): `iv_access_init`
  uma vez, um `start_av_link` por câmera, toda chamada sob a mesma trava. A
  segunda inicialização por cima da primeira derrubou a ponte.
- **A ponte abre uma transmissão por câmera** (`Gerente`, por `Fonte.id`); a
  API mantém um socket por câmera (`CamerasAoVivo`). A **principal** é a que a
  voz move — "abra a câmera do quintal" a troca.
- **RTSP** (`fonte_rtsp.py`) para câmera IP qualquer: a Yoosee aceita só UDP.
  O PTZ pelo ONVIF da Yoosee é de fachada (aceita e não move, medido por foto).
- **Zona presa ao chão** (`ancora.py`): miniatura de referência guardada ao
  desenhar a zona; correlação de fase com a FFT do numpy (o `phaseCorrelate`
  do OpenCV 5.0.0 daqui devolve ~0 até para a imagem contra ela mesma). Câmera
  girada: a zona some e a campainha cala; de volta, a zona reaparece e
  acompanha o pequeno desvio do motor. Referências em
  `apps/api/dados/camera/zonas/` (fora do Git).

### Zonas, invasão e depuração por vídeo (2026-10-02)

- **Qualquer parte do corpo** na zona conta (`encosta`: grade 5x5 da caixa +
  a base). A regra dos pés falhava no Quintal, que olha de cima com a imagem
  girada — a base da caixa era a cabeça.
- **Duas zonas por câmera:** a da campainha (âmbar, `zonaDaPorta`) e a de
  invasão (vermelha, `zonaDeInvasao`, sirene). O editor desenha por retas
  (com prévia) ou retângulo.
- **A âncora só aceita "girou" até 15 s depois de um PTZ.** Sem PTZ, cena
  diferente é gente na frente: uma pessoa de perto derrubava a correlação e a
  zona sumia bem quando ela pisava.
- Referência da âncora lida com `cv2.imdecode`: o ultralytics troca o
  `cv2.imread` do processo e a leitura vinha (A, L, 1).
- **Relato de erro com vídeo? Rode a depuração antes de ler código:**

      py -V:3.12 -m integrations.camera.depurar_video ERRO.mp4 --camera Quintal

  Mesmo YOLO, rastreador, campainha, invasão e âncora da ponte sobre cada
  quadro → `apps/api/dados/depuracao/<vídeo>/index.html` (← → quadro a
  quadro, eventos clicáveis). Acha sozinho o vídeo dentro da gravação da
  tela do painel. Para o que o Zelo **falou**, transcreva o áudio com o
  faster-whisper do `voice/.venv` e alinhe com `dados/camera/campainha.log`.

- **Quantas câmeras a máquina aguenta?** `bancada_cameras.py` simula N câmeras
  com o mesmo caminho da ponte (decode, encode, um YOLO por câmera), emula i3/i5
  por afinidade (`--perfil`) e cliente sem placa (`--sem-gpu`). Resultados e
  conclusões: `docs/teste-performance.md`.
- **Sem NVIDIA, o `hevc_cuvid` é criado sem erro e só falha no primeiro
  pacote** (o `hevc_qsv` e o `hevc_amf` sem o hardware deles também). O
  `_decodificar` troca sozinho para o próximo candidato depois de 10 exceções
  seguidas sem nenhum quadro, reaproveitando o que chegou desde o último VPS —
  sem NVIDIA, o software entra em ~1 s. Antes disso a câmera ficava muda.
- **Perfil da máquina** (`docs/teste-performance.md`): `CAMERA_VIDEO`
  (auto/gpu/cpu), `CAMERA_DETECCOES_TOTAIS` (teto dividido entre as câmeras
  que detectam), `CAMERA_YOLO_THREADS`, `CAMERA_RASTREADOR`, e a emulação
  `CAMERA_SEM_PLACA`/`CAMERA_NUCLEOS` (`_aplicar_emulacao` na ponte, antes do
  torch). Quem define é o `infra/dev.mjs`; sem perfil, tudo como antes. O
  estado da câmera publica `deteccoesPorSegundo` e `yoloNa`.
