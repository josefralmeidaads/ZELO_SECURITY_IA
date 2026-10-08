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
  **O transporte é de cada câmera** (2026-10-05): o do "Config. Câmera" vai na
  mensagem `fonte`; sem escolha, vale o `CAMERA_RTSP_TRANSPORTE` (UDP). O DVR
  Intelbras (`/cam/realmonitor?channel=N&subtype=0`) pixelava por UDP e fica
  limpo por TCP — antes a escolha do painel só valia no botão "testar".
  O PTZ pelo ONVIF da Yoosee é de fachada (aceita e não move, medido por foto).
- **Zona presa ao chão** (`ancora.py`): miniatura de referência guardada ao
  desenhar a zona; correlação de fase com a FFT do numpy (o `phaseCorrelate`
  do OpenCV 5.0.0 daqui devolve ~0 até para a imagem contra ela mesma). Câmera
  girada: a zona some e a campainha cala; de volta, a zona reaparece e
  acompanha o pequeno desvio do motor. Referências em
  `apps/api/dados/camera/zonas/` (fora do Git).

### Busca que abre o vídeo, câmeras de outras marcas e mosaico (2026-10-05)

- **A busca do "Config. Câmera" sonda cada aparelho até abrir o vídeo**
  (`apps/api/.../sonda-de-camera.ts`): descobre a família pelo que a câmera
  deixa à vista sem senha (porta 37777 e `realm="Login to …"` = Intelbras/Dahua;
  porta 34567 e `Server: H264DVR` = XM do app iCSee; 8000 = Hikvision; MAC da
  Gwell = Yoosee), **pergunta o endereço à própria câmera** pelo ONVIF
  (`GetProfiles` + `GetStreamUri`) e confere cada um com o `ffprobe`.
- **As XM não usam `admin` nem `/cam/realmonitor`**: respondem 401 a qualquer
  caminho que não seja o delas, e o delas leva usuário e senha **dentro do
  caminho** (`/user=…_password=…_channel=0_stream=0…`), informado pelo ONVIF
  sem senha. O "recusou: usuário ou senha errados" do teste era isto — o botão
  "testar" agora sonda a câmera e oferece o endereço certo.
- **Um aparelho com dois IPs é uma câmera** (mesmo MAC): as XM respondem no
  IP do roteador e num fixo. O principal é o que ela declara no ONVIF.
- **A rede de cima do roteador entra na busca** (um `tracert` de 3 saltos acha
  o roteador de cima; o DVR Intelbras está em `10.0.0.30`), junto com as redes
  e os IPs das câmeras já salvas. Lá não há MAC: se o IP mudar, é à mão.
- **Senha recusada, para.** No máximo duas tentativas por aparelho (ONVIF e
  RTSP): um DVR bloqueia a conta. A senha digitada na busca não é guardada; a
  já salva de um aparelho só é tentada nele. A Yoosee fica fora da sonda.
- **O DVR é um IP com vários canais**: cada canal vira uma câmera salva. O
  secundário dele é H264 e não serve (a ponte só decodifica HEVC).
- **O nome vem da imagem** (`GetOSDs`): "Garagem", "Canal1". E o vídeo
  **indicado** é o principal no `alto`/`ultra` e o secundário no
  `baixo`/`medio` (`limites-de-cameras.ts`).
- **A vazão do encode acompanha o tamanho** (`taxa_de_bits`): 5 Mbps até
  1080p, como sempre; 14,4 Mbps nos 2304x2592 da XM de duas lentes.
- **O FPS é o da câmera.** As XM mandam 12 fps e recusam mudar pelo ONVIF
  (`ConfigModify`); só o app iCSee muda.
- **Mosaico** (aba "todas" da câmera, `Mosaico.tsx`): cada azulejo é um
  espectador comum de `/camera?id=…`. Com `&deteccao=0` ele pede **só o
  vídeo**; a câmera só para de detectar quando **todos** os que a assistem
  pediram isso (`PonteDaCamera.#soVideo`) — a vigilância, a voz e a tela da
  câmera sozinha contam como quem quer o YOLO. É de agora, não do cadastro.
- **Só vídeo = YOLO nem carregado** (`_detectar` espera): ~600 MB de placa a
  menos por câmera. Ligado depois, carrega com o vídeo correndo — medido no
  canal 2 do DVR: 20 fps o tempo todo, 20 detecções/s em ~8 s.
- **O teto do mosaico é o do perfil** (`limitesDeCameras`): com o YOLO na
  placa, vídeo sem teto e detecção nas câmeras medidas; no processador, vídeo
  até onde foi medido e detecção só nas que ficam com 3/s ou mais.
- A mensagem de erro e o log nunca levam a senha (`sem_senha`).

### Regras de aviso (2026-10-05)

O dono ajusta, na camada de avisos, quantas vezes o Zelo avisa, com que
intervalo, com que atraso e com que palavras
(`apps/api/.../value-objects/regras-de-aviso.ts`).

- **O padrão é o Zelo de sempre.** Os 8 s do mesmo nome pelo rosto e o 1 min
  pela roupa saíram de constante do caso de uso e viraram regra, com os mesmos
  números. Sem nada salvo, nenhum aviso muda — os testes antigos passam iguais.
- **Máximo por pessoa, por gente sem nome (por câmera) e por veículo**, numa
  janela em minutos. A passagem que passa do máximo cala inteira, a saída
  inclusive. **A campainha e a sirene não entram na conta.** O contador fica na
  memória: reiniciar zera, e o pior que acontece é um aviso a mais.
- **Atraso** antes de avisar (pessoa, veículo, campainha e invasão; zero é
  imediato, o padrão). Com atraso, o nome no
  vídeo não espera o aviso; a saída espera o mesmo tempo, para não vir antes.
- **Veículo já identificado**: repetir ou não, e só depois de tantos minutos.
  Calado pelas regras, cala também na saída. Os 20 s do "mesmo veículo de há
  pouco" continuam como eram.
- **Textos**: 18 modelos (fala do Zelo e da Alexa; título e texto do push e do
  WhatsApp). Sem reescrever vale a frase de sempre, com a concordância toda;
  reescrita, vale para todas as situações, e as variáveis levam a diferença
  (`{quem}`, `{pela_roupa}`…; `{Quem}` começa a frase).
- **Alertas pelo perfil** (`avaliar-regras-de-aviso.ts`): conferidos a cada
  mudança na tela, antes de salvar, com números medidos — a frase leva ~4 s,
  as filas descartam o que espera mais de 15 s, e sem placa a voz toma
  processador do YOLO. Alerta não impede de salvar.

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
- **A fila de vídeo e o YOLO seguem a placa da máquina** (`aceleracao.py`,
  2026-10-06, para o notebook i5 com Intel Iris). A marca vem do registro do
  Windows (id PCI), sem abrir processo. NVIDIA: `hevc_cuvid` → `h264_nvenc` e
  torch com CUDA, como sempre. Intel: `hevc_d3d11va` (o `hevc` com a
  aceleração do Windows) → `hevc_qsv` → software; `h264_qsv` → `h264_mf` →
  `libx264`; YOLO pelo **OpenVINO na placa Intel**, com o modelo exportado na
  forma da imagem de cada câmera (`modelos/yolo26s_<alt>x<larg>_openvino_model`,
  ~2 s, uma vez). Sem OpenVINO ou sem placa Intel, o YOLO é o torch no
  processador — no processador o OpenVINO não rende mais por núcleo. **Provado
  só na RTX daqui** (D3D11VA, `h264_mf`, OpenVINO pelo OpenCL, mesmas caixas
  do torch); o Quick Sync e a Iris de verdade faltam. `CAMERA_YOLO_MOTOR`,
  `CAMERA_YOLO_APARELHO` e `CAMERA_PLACAS` forçam cada escolha pelo `.env`.
- **Perfil da máquina** (`docs/teste-performance.md`): `CAMERA_VIDEO`
  (auto/gpu/cpu), `CAMERA_DETECCOES_TOTAIS` (teto dividido entre as câmeras
  que detectam), `CAMERA_YOLO_THREADS`, `CAMERA_RASTREADOR`, e a emulação
  `CAMERA_SEM_PLACA`/`CAMERA_NUCLEOS` (`_aplicar_emulacao` na ponte, antes do
  torch). Quem define é o `infra/dev.mjs`; sem perfil, tudo como antes. O
  estado da câmera publica `deteccoesPorSegundo` e `yoloNa`.
- **A foto espera o rosto assentar** (`EscolhaDoRosto`, 2026-10-03, MELHORIA*3.mp4):
  com a pessoa inteira no quadro, até 2 s escolhendo o quadro de maior
  \_qualidade × firmeza* — firmeza é o rosto parado **e** igual ao do quadro
  anterior. O primeiro quadro é o pior (andando, a compressão estraga o
  rosto), e a `qualidade` sozinha se engana: bloco de compressão é "nítido".
  Sem rosto nenhum em 0,5 s, fotografa como antes.
- **A IA do rosto (GFPGAN) só com firmeza ≥ 0,6, e só no miolo do rosto**
  (`_so_o_miolo`): cabelo, orelhas e fundo são os pixels da câmera. A saída
  inteira do modelo desenhava óculos e cabelo grisalho em quem não tem.
  Testados e descartados para rosto de ~40 px: Real-ESRGAN x4, SPAN e
  ClearReality (FaceFusion) — com quadro ruim deformam também.
- **Recorte ampliado: no máximo 3×**, Lanczos, com limpeza leve dos blocos.
- Foto e rosto revisto levam `naPorta`/`naInvasao` (a pessoa está **agora**
  na zona): com eles a API diz "José está na entrada" quando o nome chega
  depois da campainha.
- **Veículo de relance** (`VigiaDeRelance`, 2026-10-03, MELHORIA_4.mp4): à
  noite o YOLO vê o carro com 0,08–0,32 e a moto com 0,13–0,31 — abaixo do
  piso de 0,45. Três vistas fracas (≥ 0,10) em 1,5 s **e** o objeto andando
  ≥ 25% do quadro por segundo viram uma passagem de veículo (`deRelance`),
  com foto e saída em 2 s. O `track` roda com piso 0,10 e o gancho
  `_antes_do_rastreador` devolve ao rastreador só o que passa de 0,25 — as
  trilhas e as pessoas não mudam. Caixa do tamanho da cena (clarão do farol)
  e objeto parado não contam.
- **Saída da pessoa em 2 s** quando vista por último na borda da imagem ou
  na zona da porta (`_todos_na_saida`); 5 s no meio da cena. Eram 10 s
  fixos, e "saiu da entrada" vinha com a pessoa já dentro de casa.
- **Vídeo noturno engana o `achar_recorte`** do `depurar_video` (ele procura
  a região clara): passe `--recorte 55,628,1809,1018` (o painel em tela cheia).
- **O YOLO de uma câmera fechada volta à reserva** (`_YoloEmprestado`,
  2026-10-03) e a próxima sessão o reaproveita. Solto, ele era o único lixo
  da sessão para a coleta cíclica (192 parâmetros do torch), e era nessa coleta
  — no `gc.collect()` do `parar` ou na automática durante o carregamento do
  YOLO seguinte — que a ponte morria com outra câmera ao vivo ("a conexão cai
  ao trocar de câmera"; `ponte-crash.log`, três quedas em três minutos). Não
  há mais `gc.collect()` no `parar`. Limpar as trilhas é à mão: o `reset()` do
  rastreador zera o contador de ids do processo inteiro.

---

## Alarme Intelbras (2026-10-07)

Não mora aqui: é um adapter em TypeScript, `apps/api/src/infrastructure/alarme/`,
atrás da port `CentralDeAlarme`. Sem processo novo — um socket TCP aberto no
clique e fechado em seguida, dentro da própria API.

- **Pelo Cloud da fabricante** (`amt.intelbras.com.br:9015`), como o app
  Guardian: pede um byte, manda o pedido de conexão com o MAC embaralhado por
  esse byte, e daí em diante fala ISECNet v1 com a senha em cada quadro. A
  central do MR Despachante (ANM 24 Net G2) não atende comando na rede local.
- **A Intelbras não publica o protocolo.** Os quadros vieram de projetos
  abertos (citados em `isecnet.ts`) e foram conferidos contra a central. O
  que ainda não foi visto de verdade está em `docs/performance/auditoria-notebook.md`.
- **Uma conversa por vez, e nenhuma de pé.** O Cloud entrega a central a um
  aparelho só: o Zelo ligado direto deixaria o app do dono sem acesso.
- **A central manda sobras de outras sessões** (quadros `0xE7`, do app) à
  frente da resposta: o leitor pula o que não é `0xE9`.
- **Armar é forçado**: setor aberto é anulado (comando `0x42`, o mapa inteiro
  dos setores) e o armar repetido. A anulação cai no desarme.
- **Nesta ANM 24, "armada" está nos bits das partições** (byte 21 depois do
  `0xE9`), não no bit da central; e depois de um setor abrir ela recusa o
  armar (`0xE4`) por alguns segundos mesmo com o setor já fechado na leitura.
- A senha nunca vai ao registro; os bytes do estado e dos comandos, sim.

### Vídeo só para quem assiste (2026-10-07)

Na vigilância contínua ninguém assiste: a API manda `{tipo: 'video', ligar: false}`
pela conexão da câmera e a ponte deixa de codificar (`Transmissao.querer_video`,
`_alguem_assiste`). O decode continua, porque é dele que a detecção vive.
Conexão que não diz nada recebe vídeo, como sempre — a bancada e a depuração
não mudam. Medição pendente: `docs/performance/auditoria-notebook.md`.

---

## Perfil essencial v2 (2026-10-08)

Plano em `docs/essencial/BRIEFING.md`; o caminho da câmera em
`docs/essencial/specs/E3-pipeline.md` e a memória da câmera fechada em
`E4-cameras-fechadas.md`. Regras de quem mexe na ponte para o `essencial`:

- **Desligado = hoje.** Variáveis `CAMERA_*` novas ficam na tabela de
  `camera/desempenho.py` e no `.env.example`.
- **Lógica pura em módulo só com stdlib**, com teste (`desempenho.py`,
  `objetos_parados.py`); a `Transmissao` se testa com o PyAV de mentira
  (`test_aux_transmissao.py`).
- **Nada de reconhecimento no `essencial`:** `Rostos`, `LeitorDePlacas`, cor
  e ampliada não carregam.
- **O YOLO no OpenVINO não precisa das threads do torch** (hipótese H1):
  `CAMERA_TORCH_THREADS` passa por cima do perfil para o teste.
- **Veículo que nunca andou não avisa** (`CAMERA_VEICULO_EXIGE_MOVIMENTO`,
  `objetos_parados.py`): a caixa de papelão da Garagem era "Veículo 50%".
- **Zona de ignorar** (spec E3.6, todos os perfis, por câmera): caixa quase
  inteira dentro dela (`protocolo.coberta`, 24 de 30 pontos) some antes de
  qualquer vigia, da agenda e do overlay. O contrário do `encosta` das zonas
  de campainha e invasão — não troque um pelo outro.
- **A reserva de YOLOs** (`_RESERVA_DE_YOLOS`) é o que segura memória de
  câmera fechada. Com `CAMERA_YOLO_RESERVA_S`, o YOLO sem câmera sai depois
  do prazo pela `_soltar_reserva_vencida` (sob as travas da carga e da
  compilação, coleta desligada, ciclo desfeito); com o prazo, a carga de um
  YOLO novo passa pela mesma `_TRAVA_DA_CARGA`. O do torch/CUDA só com
  `CAMERA_YOLO_RESERVA_TORCH`, depois do teste na RTX (spec E4). Nunca solte
  modelo fora dessa função.
