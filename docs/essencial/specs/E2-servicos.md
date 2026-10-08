# E2 — Serviços e dependências do `essencial`

**Objetivo:** no `essencial` sobe só o que ele usa, e o Zelo não cobra
instalar nem configurar o resto. Pedido do Jose em 2026-10-08, ajustado no
mesmo dia: **a voz que fala os avisos fica**; o que pesa e sai é Ollama,
Whisper e wake word.

## Fica

- **Ponte das câmeras** (Python 3.12 do sistema, `integrations.camera.ponte`).
- **API** (Node): câmeras, avisos, **push**, **WhatsApp** (`whatsapp-web.js`,
  sem mudança), **Alarme Intelbras**, vigilância contínua, regras de aviso.
- **Voz só avisos** (`voice.principal` → `so_avisos`): o Piper fala as frases
  dos avisos e toca a campainha e a sirene nas caixas do PC, como hoje. Sem
  microfone, sem Whisper, sem wake word.
- **Console** compilado (E5), servido pelo `dev.mjs` no `:4173`.

## Sai do `essencial`

| O quê                                 | Onde hoje                                                            | Como sai                                      |
| ------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------- |
| Ponte da casa (Tuya)                  | `dev.mjs` sobe `integrations.tuya.ponte` sempre                      | não sobe; a API usa um controlador "sem casa" |
| Escuta (Whisper, wake word)           | já não carrega no modo só avisos, mas é instalada e cobrada          | nem instalada nem cobrada                     |
| XTTS                                  | só com `VOICE_PROFILE=privada`                                       | continua não subindo                          |
| Ollama                                | não sobe no `essencial`, mas o `.env` e a tela de máquina falam dele | nem conferido nem mostrado                    |
| Alexa                                 | `CampainhaDaAlexa` instanciada sempre em `camera-e-avisos.ts`        | não instanciada; nenhum proxy de login aberto |
| Botão de escuta e indicador de escuta | painel                                                               | fora do console (E5)                          |

O indicador de **qual voz está ativa** fica (regra do `apps/web/CLAUDE.md`).

## Implementado (branch `mr_despachante_essencial_v2`, 2026-10-08)

- **Casa (Tuya):** `infra/dev.mjs` decide por `casaLigada()` — falso só com o
  perfil `essencial`. No boot direto (o "Zelo (leve)" com perfil gravado) e na
  espera da escolha, a casa não sobe nem o `casa.json` é cobrado; na troca de
  perfil, `acertarCasa` derruba a casa ao entrar no `essencial` e sobe ao sair
  dele. Sem perfil gravado (a primeira vez), o `casa.json` não é cobrado na
  espera; se o perfil escolhido usar a casa e o arquivo faltar, o Zelo segue
  sem ela e diz por quê (antes, nem abria).
- **Alexa:** com `ZELO_PERFIL=essencial`, a API não retoma a sessão, a Alexa
  sai da lista de campainhas e o pedido de conectar do painel é ignorado. O
  objeto continua existindo para a tela de avisos responder "desligada" (o
  módulo `alexa-remote2` ainda é importado — é leve; sem conexão, sem proxy,
  sem timer).
- **Voz:** fica como está (só avisos). A instalação enxuta é
  `voice/requirements-essencial.txt`.
- **Ollama:** já não era conferido sem conversa.
- **Fora do `essencial`, nada muda** com o `casa.json` presente.
- **Não verificado aqui:** `pnpm verificar` e um boot de verdade. Testar no PC:
  `essencial` sem `casa.json` sobe; troca para `baixo` sobe a casa; volta
  derruba.

**Falta:** os componentes no `perfil-da-maquina.json` (hoje a regra é o nome
do perfil) e a tela "máquina" mostrar que a casa e a Alexa não sobem no
`essencial`.

## Voz mais leve (opcional, decidido pela medição)

O Piper fica residente o dia todo (0,3 GB de RAM medidos em 2026-10-07) para
falar poucas frases. Já na aux, desligado por padrão:

- `VOICE_CARGA_PREGUICOSA=ligada`: carrega só na primeira fala;
- `VOICE_DESCARREGAR_APOS_S=600`: solta depois de 10 min calado.

Custo: a primeira fala depois de solto espera a carga do Piper (segundos). A
campainha e a sirene são sons prontos e não esperam. O sábado mede o ganho.

## Pré-requisitos

`conferirPreRequisitos` (`infra/dev.mjs`) hoje exige `voice/.venv` (instalado
com o `voice/requirements.txt` inteiro), `integrations/tuya/casa.json` e a voz
do Piper. No `essencial`:

- **cobra:** Node, pnpm, Python 3.12 da câmera com `av`, `websockets`,
  `ultralytics`, `openvino`, `numpy`, `opencv`, `psutil`; o `voice/.venv`
  instalado com `voice/requirements-essencial.txt`; a voz do Piper; o `.env`;
- **não cobra:** `faster-whisper`, `openwakeword`, `nvidia-cublas-cu12`,
  `nvidia-cudnn-cu12`, os modelos de wake word, `casa.json`, Ollama, XTTS,
  login da Alexa;
- `integrations/camera/requirements-essencial.txt` com as versões que rodam
  hoje no notebook (do `pip freeze` de sábado), para reinstalar igual.

## Regras

1. A decisão vem do **perfil**, não de variável solta: `componentes` do
   `perfil-da-maquina.json` ganha `casa` e `alexa` (ausentes = `true`, como
   hoje, para os perfis gravados antes). A escuta já é `componentes.escuta`.
2. A API **não muda de comportamento** fora do `essencial`.
3. O que sai do `essencial` sai **por inteiro**: sem processo, sem porta, sem
   timer, sem import pesado. O teste é a memória e as portas abertas.
4. A tela "máquina" continua listando o que cada perfil liga e desliga.

## Como provar

- `memoria_do_zelo` sem `casa`; `netstat -ano` sem a porta da casa nem a do
  login da Alexa.
- Instalação limpa num Windows só com o `requirements-essencial.txt` da voz e
  sem `casa.json`: o "Zelo (leve)" sobe no `essencial` sem pedir o resto, e
  fala o primeiro aviso.
- E7 inteira, com atenção à campainha e à sirene nas caixas do PC.
