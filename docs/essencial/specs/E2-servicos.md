# E2 — Serviços e dependências do `essencial`

**Objetivo:** no `essencial` sobe só o que ele usa, e o Zelo não cobra
instalar nem configurar o resto. Pedido do Jose em 2026-10-08.

## Fica

- **Ponte das câmeras** (Python 3.12 do sistema, `integrations.camera.ponte`).
- **API** (Node): câmeras, avisos, **push**, **WhatsApp** (`whatsapp-web.js`,
  sem mudança), **Alarme Intelbras**, vigilância contínua, regras de aviso.
- **Console** compilado (E5), servido pelo `dev.mjs` no `:4173`.

## Sai do `essencial`

| O quê                                       | Onde hoje                                                            | Como sai                                      |
| ------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------- |
| Ponte da casa (Tuya)                        | `dev.mjs` sobe `integrations.tuya.ponte` sempre                      | não sobe; a API usa um controlador "sem casa" |
| Processo de voz (Piper, Whisper, wake word) | `dev.mjs` sobe `voice.principal` (modo só avisos)                    | não sobe; campainha e sirene tocam no console |
| XTTS                                        | só com `VOICE_PROFILE=privada`                                       | continua não subindo                          |
| Ollama                                      | não sobe no `essencial`, mas o `.env` e a tela de máquina falam dele | nem conferido nem mostrado                    |
| Alexa                                       | `CampainhaDaAlexa` instanciada sempre em `camera-e-avisos.ts`        | não instanciada; nenhum proxy de login aberto |
| Botão de voz, indicador de escuta           | painel                                                               | fora do console (E5)                          |

## Pré-requisitos

`conferirPreRequisitos` (`infra/dev.mjs`) hoje exige `voice/.venv`,
`integrations/tuya/casa.json` e a voz do Piper. No `essencial`:

- **cobra:** Node, pnpm, Python 3.12 da câmera com `av`, `websockets`,
  `ultralytics`, `openvino`, `numpy`, `opencv`, `psutil`, e o `.env`;
- **não cobra:** `voice/.venv`, `casa.json`, a voz do Piper, Ollama, XTTS,
  login da Alexa.
- `integrations/camera/requirements-essencial.txt` com as versões que rodam
  hoje no notebook (tiradas do `pip freeze` de sábado), para reinstalar igual.

## Regras

1. A decisão vem do **perfil**, não de variável solta: `componentes` do
   `perfil-da-maquina.json` ganha `voz`, `casa` e `alexa` (ausentes = `true`,
   como hoje, para os perfis gravados antes).
2. A API **não muda de comportamento** fora do `essencial`.
3. O que sai do `essencial` sai **por inteiro**: sem processo, sem porta, sem
   timer, sem import pesado. O teste é a memória e as portas abertas.
4. A tela "máquina" continua listando o que cada perfil liga e desliga.

## Como provar

- `memoria_do_zelo` sem `voz` e sem `casa`; `netstat -ano` sem a porta da
  casa nem a do login da Alexa.
- Instalação limpa num Windows sem `voice/.venv` nem `casa.json`: o "Zelo
  (leve)" sobe no `essencial` sem pedir nada disso.
- E7 inteira, com atenção a campainha e sirene no console.
