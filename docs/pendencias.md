# Pendências

Itens abertos que **não são fases do roadmap**. O roadmap canônico está no
`CLAUDE.md` da raiz; as decisões, em `docs/decisoes.md`.

Cada item diz o que está faltando e por quê importa. Quando um deles virar
decisão, ele sai daqui e entra em `decisoes.md`.

---

## O ruído do microfone limita a voz privada

**Resolvido em parte.** A gravação de referência existe desde 2026-08-12, feita
com `voice/gravar_referencia.py`: 3min50s, pico em −3 dBFS, sem estouro.

O que sobrou é a qualidade do sinal. O ruído entre palavras ficou em −52,7 dBFS
— **SNR de 29 dB**, contra os 40 e poucos de uma gravação folgada. A causa é o
ganho: o microfone entrava baixo demais e precisou de +15 dB no Windows, que
sobem o chiado do pré-amplificador junto com a voz.

Se o clone soar chiado, o caminho é **chegar mais perto do microfone e baixar o
boost**, e regravar. Gravar mais tempo no mesmo SNR não melhora nada.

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
