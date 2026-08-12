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

## Câmera com YOLO — integração com o SAFE_HOUSE

**Pedido do Jose em 2026-08-12. Fica para depois dos cinco passos de D31.**

O `SAFE_HOUSE` já resolve a parte difícil: é um cliente Python de câmera PTZ
Yoosee, com o protocolo UDP obtido por engenharia reversa. Autenticação,
otimização e performance já existem lá. O que entra é o que vem por cima.

Escopo, na ordem que ele pediu:

1. **Detectar pessoa** passando na câmera — YOLO, e só para isso
2. **Reconhecer se é conhecida.** Não sendo, cadastrar no banco
3. **Anunciar por voz** quando alguém passar em frente à casa, dizendo quem
4. **Carros** — depois, e só depois

**A restrição que manda aqui é a GPU, não a acurácia.** Os 12GB da RTX 5070 já
sustentam faster-whisper e, no perfil privado, o XTTS. Um YOLO rodando o dia
inteiro disputa a mesma memória, e o sintoma não vai ser "a detecção está
lenta" — vai ser **o agente demorando a responder**, que é o requisito
não-funcional dominante do projeto (D6, §5 do planejamento).

Consequência prática: a detecção precisa de orçamento próprio e medido antes
de existir, como o XTTS teve em D22. Provavelmente modelo pequeno, resolução
reduzida, e amostragem de quadros em vez de tempo real — o caso de uso é
"alguém passou", não "rastrear em 30fps".

O reconhecimento facial é o segundo problema, e o mais delicado: é dado
pessoal de **terceiros**, não do usuário. Vale decidir antes de construir onde
isso vive, por quanto tempo, e o que acontece com o rosto de quem só passou na
calçada.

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
