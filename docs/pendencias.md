# Pendências

Itens abertos que **não são fases do roadmap**. O roadmap canônico está no
`CLAUDE.md` da raiz; as decisões, em `docs/decisoes.md`.

Cada item diz o que está faltando e por quê importa. Quando um deles virar
decisão, ele sai daqui e entra em `decisoes.md`.

---

## Gravar o áudio de referência da voz privada

**Fase 8, último item.** O adapter está pronto e medido (D22, D23), mas todas
as medições usaram uma saída do Piper como locutor — vale para latência, não
para timbre. A voz só vira a sua quando existir a gravação.

O que precisa:

- **3 a 10 minutos** de fala limpa sua, em WAV mono
- Áudio **sujo rende clone pior que áudio curto** (`voice/CLAUDE.md`): sem
  música de fundo, sem reverb forte, sem fala sobreposta
- Guardar em `voice/tts/voices/` — a pasta está no `.gitignore`, e é assim que
  fica

Depois: `VOICE_REFERENCIA` no `.env` apontando para o arquivo, e
`VOICE_PROFILE=privada`. Nada mais muda.

---

## D20 — controlar o computador por voz, sob lista de permissão

Registrada em `decisoes.md`, **não implementada**. Nasceu do teste em que o
agente disse ter aberto o bloco de notas — duas vezes, sem ter aberto nada.

Enquanto não existir, o problema imediato não é a funcionalidade ausente: é o
agente **afirmar execução que não aconteceu**. Vale decidir se a persona
deveria recusar o pedido explicitamente antes de a lista de permissão existir.

---

## Aprender fatos por voz

`RegistrarFatoPessoal` existe e a tela funciona, mas nada extrai fato de
conversa: "aprenda meu nome" não guarda nada. Falta uma intenção
`registrar_fato` no `ResolvedorDeIntencao`.

Duas decisões pendentes, discutidas e não fechadas:

1. **Gatilho de um passo ou dois?** "Lembre que eu odeio café" grava direto, ou
   o agente confirma antes?
2. **Que sensibilidade um fato dito por voz recebe?** O portão de
   compartilhamento (D1) decide por sensibilidade, e um fato que entrou sem
   ninguém classificar precisa de um padrão. O padrão seguro é o mais restrito.

É a lacuna entre o que o `CLAUDE.md` da raiz promete — "lembra informações
sobre o usuário" — e o que o agente faz hoje.

---

## `integrations/CLAUDE.md` está desatualizado

Descreve a topologia **Home Assistant + LocalTuya**, superada por D21: hoje é
Tuya direto na LAN, com uma ponte Python, sem Home Assistant. O arquivo é
carregado como contexto ao trabalhar em `integrations/` — desatualizado, ele
orienta na direção errada.

---

## `local_key` da lâmpada foi exposta em conversa

Só vale dentro da LAN, e `integrations/tuya/casa.json` está fora do Git. Mas a
chave circulou fora do arquivo. Rotacionar exige **reparear a lâmpada pelo app
da Tuya**, que gera uma chave nova.

Risco baixo, custo baixo, decisão sua.
