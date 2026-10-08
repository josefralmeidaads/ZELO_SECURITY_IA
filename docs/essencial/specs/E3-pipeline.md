# E3 — O caminho da câmera até o aviso

**Objetivo:** 3 câmeras detectando pessoa e veículo com folga, sem perder
detecção. Código em `integrations/camera/` (ponte) e no domínio da API para os
rótulos.

Cada item: o que muda, o que se espera, como provar. **Tudo atrás do perfil
`essencial` ou de variável; desligado = hoje.**

## 3.1 Threads do torch (H1)

- **Muda:** com o YOLO no OpenVINO na placa, o torch usa 1 thread, e o pool
  dele dorme (`OMP_WAIT_POLICY=PASSIVE`, `KMP_BLOCKTIME=0` no ambiente da
  ponte). Hoje o perfil manda 5 (`avaliar-maquina.ts`, `threadsDoYolo`).
- **Já na aux:** `CAMERA_TORCH_THREADS` (por cima do perfil), para o teste.
- **Depois do sábado, se H1 confirmar:** o perfil grava `threadsDoYolo: 1`
  quando `ondeDetecta` é a placa Intel, e o `dev.mjs` põe as duas variáveis do
  OpenMP só na ponte.
- **Prova:** CPU por programa (`ponte`) cai; det/s igual; `track` igual.
- **Cuidado:** se o OpenVINO não subir e o YOLO cair no torch do processador,
  1 thread deixa a detecção lenta. A regra só vale com `yolo_na == "placa"`.

## 3.2 O quadro no tamanho do modelo

- **Muda:** `quadro.reformat(width=640, height=360, format="bgr24")` em uma
  passada (PyAV/swscale), no lugar de `to_ndarray("bgr24")` em 1280x720 e do
  redimensionamento do ultralytics. O YOLO já vê 640x360 (+ bordas até
  640x384): a entrada dele não muda.
- **A foto continua cheia:** o quadro em tamanho original só é convertido
  quando há foto pendente (`EsperaDaFoto`, candidato a foto do veículo).
- **Implementado** na `mr_despachante_essencial_v2` (2026-10-08):
  `CAMERA_DETECCAO_NO_TAMANHO_DO_MODELO=ligado`, só sem reconhecimento.
  `tamanho_da_deteccao` (`desempenho.py`) calcula o tamanho;
  `Transmissao._cheio` converte o quadro original só para os candidatos a
  foto (pessoa, veículo e veículo de relance) e o solta ao fim de cada
  quadro. A linha de métricas ganha `bgr cheio … ×N` — quantas vezes o
  quadro cheio foi preciso. Testes: `test_tamanho_do_modelo.py`.
- **O quadro guardado é do decodificador** (revisão de 2026-10-08): o
  `finally` do `_decodificar` e o do secundário esperam a detecção soltá-lo
  (`_esperar_quadro_da_foto`, até 2 s) antes de o decodificador morrer — a
  regra de 2026-10-02 (quadro da GPU nunca sobrevive a ele). Refazer o E7
  #15 com a variável ligada.
- **Falta:** o A/B de contagem nos clipes de sábado e a medição no notebook.
- **Esperado:** some a maior parte dos 9–26 ms do `bgr` e o redimensionamento
  do pré-processamento, por detecção.
- **Prova:** `bancada_etapas` antes/depois; A/B de contagem de pessoas e
  veículos nos mesmos clipes da loja (tolerância: diferença ≤ 2%).

## 3.3 Fonte da detecção: secundário do DVR (portão G1 + G3)

- **Só se** o DVR der secundário em D1 (704x480) ou maior, a 10–15 fps, o
  cliente aceitar a mudança, e a H3 mostrar que o decode contínuo do principal
  pesa.
- **Muda:** a detecção lê o secundário; o principal só abre no "HD" (E6). A
  aux já tem o caminho (`CAMERA_DETECCAO_SUBSTREAM`): decode H.264, volta ao
  principal se o secundário cair.
- **Falta:** corrigir a proporção da foto (D1 é 4:3 de uma cena 16:9); repasse
  do vídeo (E6).
- **Prova:** A/B de contagem nos clipes gravados dos dois fluxos ao mesmo
  tempo; CPU e memória da ponte com 3 câmeras.
- **Em 352x240, não:** o YOLO veria menos que hoje.

## 3.4 Agenda adaptativa

- **Já na aux:** `CAMERA_DETECCAO_ADAPTATIVA` — 3/s na câmera sem ninguém,
  até 8/s na câmera com gente, folga de 5 s; o que sobra do teto não é gasto.
  Corrigida em 2026-10-08: caixa fraca não conta como atividade.
- **Falta:** o expositor do Canal 3 ("Pessoa 67%") deixa a câmera ativa para
  sempre → zona de ignorar (3.6, implementada: o que ela tira não conta como
  atividade).
- **Depois:** ligada por padrão no `essencial`, teto total recalculado para 3
  câmeras pela medição.
- **Prova:** linha de métricas com "teto N/s adaptativo"; campainha e chegada
  iguais na E7; CPU e placa menores com a loja vazia.

## 3.5 Um YOLO para todas as câmeras

- **Hoje na aux** (`CAMERA_YOLO_COMPARTILHADO`): um modelo, o rastreador de
  cada câmera trocado no preditor — mas a trava cobre o `track` inteiro e
  serializa o pré e o pós-processamento das câmeras. **Não usar.**
- **Refazer:** um modelo compilado por forma de imagem; cada câmera com o
  próprio preditor e rastreador; a trava **só na inferência** (o `forward` do
  backend compartilhado). Se o ultralytics não permitir sem mexer em
  internals frágeis, fica um modelo por câmera.
- **Prova:** RAM e memória de placa por câmera a mais (bancada); det/s não cai
  com 3 câmeras.

## 3.6 Falsos positivos fixos

- **Veículo parado** (aux, `CAMERA_VEICULO_EXIGE_MOVIMENTO`): veículo que
  nunca andou não vira passagem. Corrigido em 2026-10-08 para o carro vindo de
  frente. Ligado por padrão no `essencial` depois do sábado.
- **Zona de ignorar**: por câmera, desenhada no Config. Câmera como as
  outras zonas. Caixa **quase inteira** dentro dela não conta para nada (nem
  aviso, nem atividade, nem overlay). É o caminho para o expositor e qualquer
  objeto fixo que o modelo confunda. Para **pessoa** não existe filtro
  automático de parado: atendente atrás do balcão também fica parado.
- **Implementado** na `mr_despachante_essencial_v2` (2026-10-08), em todos os
  perfis — sem desenho, nada muda:
  - **A regra** (`protocolo.coberta`): 24 dos 30 pontos do `PONTOS_DO_CORPO`
    (grade 5x5 da caixa + a base) dentro da zona. Não é "a base dentro"
    (o rascunho acima): quem passa **na frente** do expositor é maior que o
    desenho e continua contando; só some o que cabe nele. É o contrário do
    `encosta` das outras zonas, de propósito.
  - **Onde** (`Transmissao._tirar_ignorados`): logo depois do `track`, antes
    do filtro do veículo parado, da agenda adaptativa e de publicar as caixas
    ao overlay — pessoas, veículos e as caixas fracas do relance. O
    rastreador continua vendo tudo (as trilhas não mudam).
  - **Câmera girada, ou seguindo alguém:** a zona não vale e nada some, como
    a campainha. Uma zona de ignorar sozinha também liga a âncora.
  - **Caminho:** `zonaDeIgnorar` e `zonaDeIgnorarDesligada` na câmera salva
    (contrato `CameraConfigurada`); `qual: 'ignorar'` nos pedidos `zona` e
    `zonaLigada`; a fonte da ponte leva `zonaDeIgnorar` sempre (vazia =
    nenhuma), como a de invasão; a ponte troca na hora
    (`definir_zona(..., "ignorar")`). "Apagar todas" apaga as três.
  - **Painel:** botão "ignorar" no editor de zonas, desenho cinza com véu, e
    liga/desliga sem perder o desenho, como as outras.
  - **Log:** a linha de métricas ganha `N na zona de ignorar`. O
    `depurar_video` lê a zona salva (ou `--ignorar`) e mostra a caixa
    ignorada em cinza.
  - Testes: `test_zona_de_ignorar.py`, `cameras-salvas.test.ts`,
    `ponte-da-camera.test.ts`.
  - **Cuidado de uso:** desenhe com folga em volta do objeto e **fora do
    caminho das pessoas**. Quem para inteiro dentro da zona some enquanto
    estiver lá.
- **Prova:** a caixa da Garagem e o expositor sem aviso por 1 h; uma pessoa
  passando na frente do expositor ainda é avisada; a linha de métricas do
  Canal 3 com `teto 3.0/s` (agenda adaptativa) com a loja vazia.

## 3.7 Rótulos do veículo

`carro`, `moto`, `veículo` (caminhão e ônibus). "Caminhão" só como opção por
câmera (`BRIEFING.md` §6.4). As frases, o overlay e o push usam o rótulo.

## 3.8 Âncora da zona só com PTZ

A âncora (`AncoraDaZona.observar`, a cada 0,5 s) existe para câmera que gira.
Câmera do DVR é fixa: sem PTZ, a âncora não roda. Ganho pequeno, risco zero.

## Não fazer

- YOLO26n, imgsz abaixo de 640, INT8 sem bancada, detecção de movimento,
  ROI por desempenho, multiprocessing, trocar o rastreador.
- Tirar o torch ou o ultralytics.
- Carregar qualquer modelo de rosto, roupa, placa ou cor no `essencial`.
