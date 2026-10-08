# infra — CLAUDE.md

Ambiente, execução e hardware. Regras globais: `CLAUDE.md` da raiz.

---

## Topologia

```
┌─────────────────── PC (Windows, RTX 5070) ────────────────────┐
│  voice/ (Python)  ──  apps/api (Node)  ──  apps/web (Vite)    │
│       │                     │                                  │
│   Ollama (LLM local)    SQLite/Postgres                        │
└────────────────────────────┬───────────────────────────────────┘
                             │ LAN
                    ┌────────▼────────┐        ┌──────────────┐
                    │ Home Assistant  │───────►│ Luzes Tuya   │
                    └─────────────────┘        └──────────────┘
                             ▲
                    ┌────────┴────────┐
                    │ Satélites áudio │  (fase 8)
                    └─────────────────┘
```

LLM em nuvem, quando acionado, sai daqui — sempre passando pelo `AutorizadorDeCompartilhamento` se houver dado pessoal no contexto.

---

## Ambiente de desenvolvimento

Windows com WSL2 é o caminho mais previsível: o stack Python de áudio e ML tem muito menos atrito no Linux, e a GPU funciona via WSL2 com driver NVIDIA atualizado.

- **PyTorch com CUDA 12.8+** — RTX 5070 é Blackwell; builds com CUDA 12.1 não reconhecem `sm_120`
- Home Assistant em container Docker
- Ollama nativo ou em container, com acesso à GPU

---

## Perfil da máquina (2026-10-03)

O `dev.mjs` lê `apps/api/dados/perfil-da-maquina.json` (gravado pelo painel,
camada "máquina", atalho `m`) e passa a cada peça as variáveis do perfil:
`baixo` (só YOLO, sem Ollama e sem escuta), `medio` (+ escuta), `alto` (+
Ollama 3B), `ultra` (tudo, como sempre). **Sem o arquivo, nada muda.**

O arquivo é **vigiado**: gravar outro perfil derruba e sobe de novo câmera,
API e voz, na ordem do boot (`trocarPerfil`). A casa e o painel ficam. Filho
derrubado de propósito vai para `parados` e não conta como queda. Números e
regras: `docs/teste-performance.md`.

---

## Abrir pelo atalho — a verificação da máquina primeiro (2026-10-05)

`Zelo.bat`, na raiz, é o jeito de abrir o Zelo sem terminal: confere Node e
pnpm, instala as dependências na primeira vez e roda o `pnpm dev` com
`ZELO_INICIO=escolher`. `Zelo.bat atalho` (ou `infra/criar-atalho.ps1`) cria o
atalho "Zelo" na Área de Trabalho, com o ícone de `infra/zelo.ico`.

Com `ZELO_INICIO=escolher` o `dev.mjs` **espera a escolha do perfil**:

1. sobe só a casa, a API e o painel — a API com `ZELO_AGUARDANDO_PERFIL=1` e
   sem conversa (o Ollama pode nem existir) — e abre o navegador;
2. o painel vê `aguardando` no socket `/maquina` e mostra a **verificação da
   máquina** (`apps/web/src/Inicio.tsx`) no lugar do painel de sempre:
   processador, memória, placa, o que o Ollama tem, e os quatro perfis, do
   completo ao "só YOLO";
3. escolher grava `perfil-da-maquina.json`; o vigia do `dev.mjs` vê e sobe o
   resto com ele (`trocarPerfil`, com `primeiraSubida`) — câmera, API de novo,
   painel do celular, voz;
4. a API volta sem a marca, e o painel de sempre aparece.

- **Quem manda é a API, não o endereço da página.** Recarregar no meio da
  espera volta à verificação; um `pnpm dev` comum sobe tudo direto e nunca
  passa por ela.
- **Perfil com conversa e o Ollama fora do ar (ou sem o modelo)**: a tela
  avisa antes, e o `dev.mjs` sobe **sem conversa** dizendo o motivo, em vez de
  não subir nada.
- **Três atalhos** (2026-10-06, para o notebook de 8 GB): "Zelo" é o de
  sempre; "Zelo (sem painel)" roda `Zelo.bat direto` — `ZELO_INICIO=direto`
  com o perfil já gravado, janela minimizada e **nenhum navegador** (sem
  perfil gravado, cai na verificação); "Painel do Zelo" abre só o painel pelo
  Edge em modo de aplicativo, sem as abas e extensões do navegador de todo dia.
- **O Zelo leve** (2026-10-07, o notebook de 8 GB do cliente): "Zelo (leve)"
  roda `Zelo.bat leve` — `ZELO_LEVE=1`, e `direto` se já houver perfil. É o
  Zelo de quem usa, não de quem programa: o painel é o **compilado**, servido
  pelo próprio `dev.mjs` em `:4173` (`infra/painel-compilado.mjs`, a mesma
  porta do celular), e a API roda o `src/main.ts` direto no Node — sem o Vite
  de desenvolvimento, o `vite preview`, o `tsx watch` nem os `pnpm` por cima.
  O painel só é recompilado quando o código ou o `.env` mudou. "Painel do
  Zelo (leve)" abre o `:4173` pelo Edge. **Salvar um arquivo não reinicia
  nada no leve**: quem está programando usa o "Zelo" de sempre.
- **Dois cliques no atalho**: o segundo acha a API no ar, abre o painel e sai.
- A janela do `Zelo.bat` **é** o Zelo: fechá-la encerra tudo. Com erro, ela
  fica aberta para o motivo ser lido.
- Fora desta máquina (o celular), a espera só diz que o Zelo aguarda a
  escolha no computador — escolher perfil é coisa de quem está nele.

---

## Hardware de captura

O PC é o servidor. Cada cômodo precisa de microfone e alto-falante:

| Opção                      | Nota                                            |
| -------------------------- | ----------------------------------------------- |
| **ESP32-S3-BOX**           | Feito para isso, integra bem com Home Assistant |
| **Raspberry Pi + mic USB** | Mais flexível, mais caro                        |
| **Celular antigo**         | Zero custo para prototipar                      |

Comece com o microfone do próprio PC nas fases 1–6. Satélites só na fase 8 — resolver captura multi-cômodo antes do pipeline funcionar é otimização prematura.

**Qualidade de microfone importa mais que modelo de STT.** Mic com array e cancelamento de eco muda mais a taxa de acerto do wake word que trocar `medium` por `large-v3`.

---

## Segredos

- `local_key` e `device_id` dos dispositivos Tuya
- Tokens do Home Assistant
- Chaves de API de LLM em nuvem

Tudo em `.env` fora do Git, com `.env.example` documentando as variáveis sem valores.

---

## O que NÃO versionar

```
voice/tts/voices/     # pesos de modelo de voz
voice/**/datasets/    # áudio de treino
.env
artifacts/
data/memoria*         # banco com fatos pessoais
```

Isso não é organização — é a proteção que impede material privado e dados pessoais de virarem públicos num commit. Configure **antes do primeiro commit**, não depois.

---

## Observabilidade

- **latência por etapa** (wake → STT → LLM → TTS) — identifica o gargalo real
- **falsos positivos do wake word** — ativação sem ninguém falando é o que mais incomoda no dia a dia
- **taxa de desambiguação** — se sobe, o problema costuma estar na nomeação dos dispositivos
- **falhas de dispositivo** — distingue problema de rede de problema de integração
- **saídas de dado pessoal para nuvem** — quantas, quais fatos, autorizadas ou negadas

---

## Perfil essencial enxuto (2026-10-08)

Na branch `mr_despachante_essencial_v2` (frente E2): no `essencial`, o
`dev.mjs` não sobe a casa (Tuya) nem cobra o `casa.json` (`casaLigada()`,
`acertarCasa()` na troca de perfil); a API não liga a Alexa. Sobem a ponte
das câmeras, a API, o painel e a voz só avisos (Piper), instalada com
`voice/requirements-essencial.txt` — sem Whisper, wake word e as bibliotecas
CUDA deles. Spec: `docs/essencial/specs/E2-servicos.md`.

`medir-notebook.ps1` grava, desde 2026-10-08, a CPU e a memória por programa
(com os Pythons do Zelo separados: ponte, voz, casa). Como medir: skill
`.claude/skills/medir-no-notebook/`.
