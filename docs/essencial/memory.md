# Zelo · MR Despachante · memória do projeto

Atualizado em 2026-10-08. Zelo (ZELO_SECURITY_IA) no notebook do cliente MR Despachante (Samsung i5-1235U, Iris Xe, 8 GB). O plano completo está no repositório em `docs/essencial/BRIEFING.md`.

## Branches

| Branch                                 | Situação                                              |
| -------------------------------------- | ----------------------------------------------------- |
| `mr_despachante_teste_performance`     | A do cliente, rodando (`5dffc6c`). **Não é tocada.**  |
| `mr_despachante_teste_performance_aux` | Testes e o `essencial` v2. Tudo desligado por padrão. |

## Decisões do Jose (2026-10-08)

- Foco: perfil **`essencial`** neste notebook, com **até 3 câmeras** com folga.
- Fica: pessoa e veículo pelo tipo (carro, moto, veículo), zona de **campainha** e de **invasão**, **push**, **WhatsApp**, **Alarme Intelbras** e a **voz que fala as frases dos avisos** (Piper, só avisos, com campainha e sirene nas caixas do PC).
- Sai do `essencial`: rosto, roupa, biometria, placa, cor do veículo, escuta (Whisper, wake word, microfone), XTTS, Ollama, Tuya, Alexa, e os painéis que dependem deles.
- O `essencial` **não cobra instalar nem configurar** o que não usa: Whisper, wake word e as bibliotecas CUDA deles (`voice/requirements-essencial.txt`), `casa.json`, Ollama.
- **A biblioteca do WhatsApp não muda.**
- **Câmera fechada não ocupa memória**, em nenhum perfil.
- Tirar torch e ultralytics: analisado e **descartado** (~3–5 ms por detecção; dias de risco).
- Painel em outra linguagem: **descartado**. No `essencial`, vira um console enxuto no mesmo React.
- O `ANALISE_PERFORMANCE.md` antigo foi para `docs/performance/historico/`; vale o `BRIEFING.md`.
- McAfee já removido do notebook.

## O que as medições mostram

- 2 câmeras vigiadas: CPU 98–100% a ~0,5 GHz, limite do firmware em 79%.
- `track` limpo: 27,9 ms (pré 5,6 + inferência 19,6 na Iris + pós 1,3).
- Painel com câmera aberta: `track` 27 → 54 ms, processador 925 → 547 MHz.
- Bancada: 1 câmera ocupou 9,1 núcleos; cada câmera +320 MB de RAM e +280 MB de memória de placa.
- RAM: python 2,3 GB (ponte+voz+casa), Chrome do WhatsApp 1,1 GB, widgets 587 MB, Defender 350 MB, Bixby 256 MB, Edge ~230 MB sem painel.
- YOLO26n: 34% menos pessoas. Não usar.
- Falsos positivos fixos: caixa da Garagem ("Veículo 50%"), expositor do Canal 3 ("Pessoa 67%").

## Hipóteses que o sábado decide

- **H1:** o torch gira à toa (o perfil manda 5 threads; o YOLO roda no OpenVINO). Teste: `OMP_WAIT_POLICY=PASSIVE`, `KMP_BLOCKTIME=0`, `CAMERA_TORCH_THREADS=1`.
- **H2:** o limite do processador vem do carregador, do modo da Samsung ou de temperatura (HWiNFO).
- **H3:** o decode contínuo do principal pesa.
- **H4:** câmera fechada segura o YOLO na reserva.
- **H5:** o painel em repouso gasta placa.

## Frentes do `essencial` v2 (specs em `docs/essencial/specs/`)

E0 medição · E1 máquina · E2 serviços enxutos · E3 caminho da câmera · E4 câmera fechada · E5 console · E6 vídeo sob demanda · E7 regressão.

Fases: **F0 sábado 2026-10-10** (coleta) → F1 (E1, E2, E3, E4) → F2 (E5, E6, secundário do DVR se der) → F3 (3 câmeras por 30 min no cliente, só então para a branch do cliente).

## Na branch aux hoje

- `CAMERA_VEICULO_EXIGE_MOVIMENTO` (caixa da Garagem; corrigido para carro vindo de frente).
- `CAMERA_DETECCAO_ADAPTATIVA` (corrigida: caixa fraca não conta como atividade).
- `CAMERA_VIDEO_FPS` e seletor de FPS no painel.
- `CAMERA_TORCH_THREADS` (novo, teste da H1).
- `CAMERA_DETECCAO_SUBSTREAM` (só com secundário em D1 ou maior).
- `CAMERA_YOLO_COMPARTILHADO` (**não usar**; vai ser refeito).
- `VOICE_CARGA_PREGUICOSA` e `VOICE_DESCARREGAR_APOS_S`: Piper só na primeira fala; o sábado mede se vale no `essencial`.
- `voice/requirements-essencial.txt`: a voz só avisos sem Whisper, wake word e CUDA.
- `infra\medir-notebook.ps1` com CPU e memória por programa.
- `integrations.camera.gravar_fluxo`: diz o que o DVR manda e grava clipes.
- Agents `essencial-medidor`, `essencial-ponte`, `essencial-console`, `essencial-revisor`; skills `perfil-essencial`, `medir-no-notebook`, `teste-no-cliente`; regras novas nos `CLAUDE.md`.

## Pendências fora do `essencial`

- `voice/principal.py`, linha 233: `ditando` não está definido (achado no lint de 2026-10-08).

## Próximo passo

Sábado, 2026-10-10, no cliente: roteiro `docs/essencial/SABADO-2026-10-10.md` (também exportado como arquivo). Depois, mandar as medições, as fotos e as anotações para comparar.
