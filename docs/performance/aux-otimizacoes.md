# Otimizações do `essencial` — branch `mr_despachante_teste_performance_aux`

Feita em 2026-10-07 a partir de `5dffc6c` (a branch do cliente), sem rodar
nada no notebook do MR Despachante. **Toda mudança está desligada por padrão:**
com o `.env` de hoje, esta branch se comporta como a do cliente. Cada uma liga
com uma linha no `.env`, e desliga apagando a linha.

## O que entrou

| Variável no `.env`                                                        | O que faz                                                                                                         | Prompt  |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------- |
| `CAMERA_VEICULO_EXIGE_MOVIMENTO=ligado`                                   | Veículo que nunca andou não vira passagem: a caixa da Garagem ("Veículo 50%", avisando toda hora).                | §10     |
| `CAMERA_DETECCAO_ADAPTATIVA=ligada`                                       | O teto global (12/s) por atividade: 3/s na câmera parada, até 8/s na câmera com alguém em cena, folga de 5 s.     | §21, 69 |
| `CAMERA_VIDEO_FPS=10`                                                     | Vídeo do painel a 10/s (ou 15). O painel tem o seletor `fps` ao lado de "reiniciar". A detecção não muda.         | §41     |
| `CAMERA_YOLO_COMPARTILHADO=ligado`                                        | Um YOLO para todas as câmeras de mesma forma de imagem; o rastreador continua sendo de cada câmera.               | §31     |
| `CAMERA_TORCH_THREADS=1` (+ `OMP_WAIT_POLICY=PASSIVE`, `KMP_BLOCKTIME=0`) | Threads do torch por cima do perfil (que manda 5). Teste da hipótese H1 do `docs/essencial/BRIEFING.md`.          | §36     |
| `CAMERA_DETECCAO_SUBSTREAM=ligado`                                        | Só no `essencial` e **só com o secundário do DVR em D1 (704x480) ou maior**: em 352x240 o YOLO vê menos que hoje. | §35     |
| `VOICE_CARGA_PREGUICOSA=ligada`                                           | O Piper só carrega na primeira fala.                                                                              | §31     |
| `VOICE_DESCARREGAR_APOS_S=600`                                            | E solta a memória depois de 10 min calado.                                                                        | §31     |

Código: `integrations/camera/desempenho.py`, `objetos_parados.py`,
`transmissao.py`, `fonte_rtsp.py`, `ponte.py`; `voice/tts/engines/piper.py`;
`apps/api/.../ponte-da-camera.ts` e `rotas/camera.ts`; `apps/web/src/Camera.tsx`.

## Correções de 2026-10-08 (revisão rigorosa)

- **Adaptativa:** caixas fracas não contam mais como atividade. A caixa da
  Garagem oscilando em volta de 0,45 deixaria a câmera "ativa" o dia todo.
- **Veículo parado:** o carro vindo de frente para a câmera (centro parado,
  caixa crescendo) agora conta como andar; caixa encolhendo aos poucos (alguém
  entrando na frente) não conta.
- **Saíram** `CAMERA_OPENCV_THREADS` e `CAMERA_DECODE_THREADS`: não faziam
  nada aqui (o ultralytics já põe o OpenCV numa thread; o decode é na placa).
- **Voz:** sem `VOICE_CARGA_PREGUICOSA`, o Piper é exatamente o de antes (sem
  trava nova).
- **Novo:** `CAMERA_TORCH_THREADS` e a CPU por programa no
  `infra\medir-notebook.ps1` (colunas `cpu_por_processo` e `memoria_do_zelo`).
- **YOLO compartilhado:** a trava cobre o `track` inteiro e serializa o
  processador das câmeras. **Não testar no sábado**; vai ser refeito (E3 do
  briefing).

O roteiro do teste no cliente agora é `docs/essencial/SABADO-2026-10-10.md`.

## O que foi e o que não foi provado

Provado no ambiente da nuvem: os testes novos em Python
(`test_desempenho.py`, `test_objetos_parados.py`, `test_aux_transmissao.py`,
`voice/tts/test_piper_preguicoso.py`) e os antigos de `integrations/camera`
que não precisam de PyAV de verdade: 105 de 106 passaram, e o que ficou de
fora só pede o `tmp_path` do pytest, que o ambiente não tinha.

**Não provado** (o ambiente não tinha PyAV, ultralytics, OpenVINO nem as
dependências do pnpm):

- `pnpm verificar` (lint, typecheck e os testes da API, inclusive o novo de
  `ponte-da-camera.test.ts`) e o build do painel;
- o decode H.264 de verdade do secundário, e o `h264_d3d11va` na Iris;
- o ultralytics real com o rastreador trocado no preditor compartilhado (o
  teste imita o comportamento do `on_predict_start` do 8.4.x).

Por isso o passo 1 abaixo é no **seu** PC, longe do cliente.

## Passo a passo

### 1. No seu PC (não no cliente)

```powershell
git fetch origin
git switch mr_despachante_teste_performance_aux
pnpm install
pnpm verificar
py -V:3.12 -m pytest integrations/camera
cd voice; .venv\Scripts\python -m unittest discover -p "test_*.py"; cd ..
```

Se algo falhar, pare aqui: corrigimos antes de ir ao cliente. Se der, abra o
Zelo com uma câmera e ligue cada variável uma vez, só para ver que sobe.

### 2. No cliente, numa janela combinada

A vigilância fica parada enquanto o Zelo reinicia — combine o horário.

1. **Antes de tudo, fora do código:** Samsung Settings em "Alto desempenho"
   (Fn+F11), carregador original, Claude, VS Code e Chrome fechados.
2. **Linha de base do dia**, ainda na branch do cliente, com a vigilância no
   Canal 1 e no Canal 3 e o painel fechado:

   ```powershell
   powershell -ExecutionPolicy Bypass -File infra\medir-notebook.ps1 vigiar -Minutos 5 -Rotulo base-do-dia
   ```

3. **Trocar de branch** (feche a janela do Zelo antes):

   ```powershell
   git fetch origin
   git switch mr_despachante_teste_performance_aux
   ```

   Abra o "Zelo (leve)". O painel é recompilado sozinho. Sem nada no `.env`,
   tudo tem de funcionar como antes. Meça de novo com `-Rotulo aux-sem-nada`.

4. **Uma variável por vez.** Acrescente a linha ao `.env`, feche e abra o
   Zelo leve, meça 5 minutos com o rótulo dela. Na ordem:

   | Ordem | Linha no `.env`                                                  | Rótulo da medição    | O que conferir                                                                                                |
   | ----- | ---------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------- |
   | 1     | `CAMERA_VEICULO_EXIGE_MOVIMENTO=ligado`                          | `aux-parado`         | Log: "Veículo 50% parado desde que apareceu … ignorado". Sem aviso da caixa. Um carro de verdade ainda avisa. |
   | 2     | `CAMERA_DETECCAO_ADAPTATIVA=ligada`                              | `aux-adaptativa`     | Métricas com "teto 3.0/s adaptativo" com a loja vazia e 8 com gente. Campainha e invasão iguais.              |
   | 3     | `VOICE_CARGA_PREGUICOSA=ligada` e `VOICE_DESCARREGAR_APOS_S=600` | `aux-voz`            | RAM livre maior. O primeiro aviso falado demora um pouco mais (a carga do Piper).                             |
   | 4     | `CAMERA_YOLO_COMPARTILHADO=ligado`                               | `aux-yolo-unico`     | Log: "YOLO compartilhado entre as câmeras". RAM livre maior; det/s não pode cair.                             |
   | 5     | `CAMERA_VIDEO_FPS=10`                                            | `aux-video10-painel` | Com o Canal 1 **aberto** no painel: `track` deve ficar perto do medido com o painel fechado.                  |
   | 6     | `CAMERA_DETECCAO_SUBSTREAM=ligado`                               | `aux-secundario`     | Ver abaixo antes de ligar.                                                                                    |

   Cada linha que não melhorar o número **sai do `.env`**, e as próximas são
   medidas sem ela.

5. **Secundário (item 6):** primeiro veja o que o DVR entrega:

   ```powershell
   ffprobe -rtsp_transport tcp -v error -select_streams v:0 -show_entries stream=codec_name,width,height,avg_frame_rate -of compact "rtsp://admin:SENHA@10.0.0.30:554/cam/realmonitor?channel=1&subtype=1"
   ```

   Digite a senha com cuidado: o DVR bloqueia a conta, que é a mesma do Zelo.
   Em 352x240 o YOLO vê menos que hoje (o principal chega a ele como 640x360)
   e perde quem está longe. Só vale com o secundário em ~640x360 ou D1
   (704x480) a 10 quadros/s. Mudar isso no DVR muda também o que o app da
   Intelbras mostra no celular do cliente: **só com o OK dele**, anotando os
   valores de antes. Com o secundário ligado, a foto do aviso sai do tamanho
   dele.

6. **No fim:** deixe no `.env` só o que ganhou, e mande as pastas de
   `docs\performance\medicoes\` do dia para o Git (ou me passe os números).

### Voltar atrás

Qualquer coisa estranha: apague as linhas do `.env` e reabra o Zelo leve. Ou
volte à branch do cliente:

```powershell
git switch mr_despachante_teste_performance
```

Os dados (`apps/api/dados/`), as câmeras salvas, as zonas e o `.env` estão
fora do Git e não mudam com a troca de branch. A referência da zona com o
secundário é outro arquivo (`<câmera>-secundario.png`): a do principal fica
intacta.

## Riscos conhecidos, por variável

- **Veículo parado:** o carro que **já estava parado** quando o Zelo abriu só é
  avisado quando sai do lugar. Antes, ele era avisado a cada abertura.
- **Adaptativa:** a câmera em repouso a 3/s leva ~1 s para confirmar uma
  chegada (eram ~0,6 s a 5/s). A campainha pede 3/s, que é o piso.
- **YOLO compartilhado:** a inferência das câmeras passa a ser uma de cada
  vez. Na Iris, isso já acontecia na prática, mas o pré-processamento de uma
  não corre mais junto com a inferência da outra: se det/s cair, a variável
  sai.
- **FPS do vídeo:** o vídeo fica menos fluido no painel; a detecção, as fotos
  e os avisos não mudam.
- **Voz preguiçosa:** a primeira fala depois de solta espera a carga do Piper.
- **Secundário:** foto menor; imagem do DVR esticada (4:3 de uma cena 16:9)
  que o YOLO vê deformada; e, com alguém abrindo a câmera, uma conexão RTSP a
  mais por câmera no DVR.
