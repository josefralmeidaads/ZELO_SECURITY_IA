# E4 — Câmera fechada não ocupa memória

**Objetivo:** câmera que ninguém assiste e que não está na vigilância não
deixa nada na memória, em **nenhum** perfil. Pedido do Jose em 2026-10-08.

## Estado

- A sessão fecha `CAMERA_OCIOSA_S` (20 s) depois do último espectador
  (`ponte.py`, `_parar_se_ociosa`): threads, decode, encode e filas saem.
- **O YOLO não sai.** Volta para `_RESERVA_DE_YOLOS` e fica até a ponte
  morrer. Foi de propósito (2026-10-03): soltar o modelo do torch com CUDA
  deixava lixo para a coleta cíclica do Python, e a coleta, com outra câmera
  ao vivo, derrubava a ponte (`ponte-crash.log`, access violation).
- Nos perfis com reconhecimento, `Rostos` é por câmera (sai com a sessão) e o
  `LeitorDePlacas` é do processo (não sai).
- Bancada: cada câmera a mais custou +320 MB de RAM e +280 MB de memória de
  placa (`cameras-1.json`, `cameras-2.json`) — não separado entre modelo e
  vídeo.

## Implementado (branch `mr_despachante_essencial_v2`, 2026-10-08)

- `CAMERA_YOLO_RESERVA_S=60`: YOLO sem câmera há 60 s sai da memória. Sem a
  variável, a reserva fica como sempre (o modelo até a ponte fechar).
- **Só o do OpenVINO** é solto por padrão. O do torch (CUDA) só com
  `CAMERA_YOLO_RESERVA_TORCH=ligado`, depois do teste na RTX abaixo.
- A soltura (`_soltar_reserva_vencida`): tira das listas sob as travas
  delas; depois, sob a `_TRAVA_DA_CARGA` e a `_TRAVA_DA_COMPILACAO` e com a
  coleta automática desligada, cada modelo desfaz o ciclo modelo → gancho →
  emprestado (`_YoloEmprestado.soltar`) e um `gc.collect()` leva o resto ali
  mesmo.
- **A carga inteira** de um YOLO novo (`YOLO(...)`, o modelo do OpenVINO, a
  compilação) passa pela `_TRAVA_DA_CARGA` quando há prazo
  (`_trava_da_carga`): a soltura nunca coincide com a carga de outra câmera.
  Sem a variável, as cargas seguem em paralelo, como sempre. Ordem fixa:
  carga antes da compilação. (Revisão de 2026-10-08: antes só a compilação
  do OpenVINO estava sob trava.)
- Uma thread `camera-reserva` olha a reserva a cada 10 s; só sobe com a
  variável.
- Log: `[camera] N YOLO(s) sem câmera há 60 s soltos da memória`, com a
  memória do processo antes e depois.
- Testes: `integrations/camera/test_reserva.py`.

**Falta:** o `LeitorDePlacas` do processo (item 4 abaixo; não existe no
`essencial`) e virar padrão do perfil depois das provas.

## O que fazer

1. **Reserva com prazo:** YOLO sem dono há `CAMERA_YOLO_RESERVA_S` (padrão
   60 s) é solto. Reabrir dentro do prazo reaproveita, como hoje.
2. **Soltura segura**, igual para OpenVINO e CUDA:
   - sob a mesma trava global de carga e compilação (`_TRAVA_DA_COMPILACAO`),
     para nenhuma carga correr junto;
   - com a coleta automática desligada (`gc.disable()`) durante cargas e
     solturas, e um `gc.collect()` **dentro** da trava, logo depois de soltar,
     para o lixo do modelo morrer ali e não no meio de outra câmera;
   - limpando as referências que o próprio ultralytics guarda (preditor,
     rastreadores, callbacks com `dono`), e `torch.cuda.empty_cache()` no fim
     quando houver CUDA.
3. **Com o YOLO único** (E3.5): solto quando nenhuma câmera detecta há 60 s.
4. **`LeitorDePlacas` do processo** (perfis com placa): a mesma regra — solto
   quando nenhuma câmera lê placa há 60 s.
5. **Log** de cada soltura com a memória antes e depois (`psutil`), para a
   medição ver.

## Como provar

1. **No PC com a RTX primeiro** (onde o defeito apareceu), em duas rodadas:
   - **OpenVINO no processador** (`CAMERA_YOLO_MOTOR=openvino`,
     `CAMERA_YOLO_APARELHO=CPU`, `CAMERA_YOLO_RESERVA_S=60`): o mesmo caminho
     do notebook;
   - **torch com CUDA** (`CAMERA_YOLO_RESERVA_S=60`,
     `CAMERA_YOLO_RESERVA_TORCH=ligado`): o caminho que já derrubou a ponte.

   Em cada uma: uma câmera ao vivo e outra abrindo e fechando 50 vezes, com
   ~90 s entre fechar e abrir em metade das vezes (20 s de ociosa + 60 s de
   reserva + a volta do vigia), para forçar a soltura. Nenhuma queda;
   `ponte-crash.log` sem linha nova; o log mostra as solturas.

2. **No notebook:** memória da ponte sem câmeras → com uma aberta → fechada
   há 70 s. O terceiro número volta para perto do primeiro (tolerância: o que
   o Python não devolve ao Windows, a medir). E a mesma rodada de abrir e
   fechar do item 1 com o **OpenVINO na placa Iris** (o caminho do cliente),
   com uma câmera vigiada ao vivo ao lado. **Até essas duas provas,
   `CAMERA_YOLO_RESERVA_S` fica desligada no cliente.**
3. E7 inteira.

## Não fazer

- Voltar ao `gc.collect()` solto no `parar`, sem a trava.
- Soltar o modelo de uma câmera que ainda está detectando.
