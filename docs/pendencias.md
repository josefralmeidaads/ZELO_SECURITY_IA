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

---

## Câmera universal e "Config. Câmera"

**Pedido do Jose em 2026-10-01.** Feito no mesmo dia: Config. Câmera (atalho 9)
com busca, RTSP, Yoosee pelo ID, reconhecimento pelo MAC, zona desenhada no
vídeo e presa ao chão (`integrations/camera/ancora.py`), canais da campainha,
várias câmeras ao mesmo tempo e a câmera pelo nome por voz. **Falta provar ao
vivo** — tudo foi testado com o vídeo de 08:09 e testes, não com as duas
câmeras abertas juntas. Abertos:

- **Listar as Yoosee pela conta** — a nuvem tem `GetListDevice` (visto no log
  do Yoosee.exe, com `remarkName` "Quintal"/"Entrada"), mas ler o formato do
  pedido no log foi barrado pela permissão do terminal por envolver credencial.
  Decisão do Jose: liberar, ou seguir com o cadastro pelo ID.
- **Google Assistant / Nest** — adiado a pedido do Jose.
- **Som pelo RTSP** (G.711 → AAC) e **PTZ pelo ONVIF** para câmeras que o
  tenham de verdade (o da Yoosee é de fachada).

Lista original:

1. **PTZ pelo ONVIF** (porta 5000 na Yoosee) — girar e "siga a pessoa" pelo
   RTSP, sem a DLL.
2. **Som pelo RTSP** — a câmera manda G.711 (`pcm_alaw`); o painel toca AAC.
   Converter na ponte.
3. **Ligar o RTSP de vez** — trocar a fonte padrão e manter a DLL como plugin.
4. **Busca de câmeras** — descoberta ONVIF (WS-Discovery) + varredura da porta
   554 nas redes do PC, com fabricante, modelo e se pede senha.
5. **Painel "Config. Câmera"** — lista o que a busca achou, testa a senha,
   mostra a prévia, escolhe a câmera e salva. Várias câmeras, cada uma com a
   própria zona da porta.
6. **Reconhecimento automático** — câmera conhecida que mudou de IP é achada de
   novo pelo endereço MAC (o serial do ONVIF da Yoosee é `0000000`).
7. **Yoosee na busca** — além de RTSP e ONVIF, achar as Yoosee: pelo MAC
   (`1c:4e:a2`, o prefixo da Gwell, fabricante delas) e pela conta Yoosee, que
   alcança câmeras fora da rede do PC pela nuvem.
8. **Câmera Quintal** (Yoosee `5500253166`, MAC `1c:4e:a2:b2:20:e1`) com as
   mesmas regras da Entrada — YOLO, avisos, nome, campainha —, mas com a zona
   da porta na área da cobertura (marcada pelo Jose em 2026-10-01) e a câmera
   **abaixada 100%** ao abrir, para a zona cair sempre no mesmo chão.
9. **Várias câmeras ao mesmo tempo** — hoje a ponte assiste uma por vez. Entrada
   e Quintal vigiando juntas é uma transmissão por câmera, e o dobro de GPU:
   medir antes (~1 GB e ~30 ms por quadro cada).

10. **Desenhar a zona da porta no painel** — clicar os cantos sobre o vídeo ao
    vivo, por câmera, sem editar `.env`.
11. **Escolher onde a campainha toca** — Zelo (PC e navegadores), Alexa,
    push, WhatsApp, cada um ligável.
12. **Google Assistant / Nest** — adaptador de `Campainha` pelo Google Cast
    (local, e toca o áudio do Zelo, não uma voz do Google).

**Achado de 2026-10-01:** o PTZ pelo ONVIF da Yoosee é de fachada — aceita o
comando e não move (medido por foto: 0 px em quatro variantes). Nas Yoosee o
PTZ continua pela DLL; o ONVIF fica para câmeras que o tenham de verdade.

**A rede manda mais que o código.** A câmera só é alcançável pelo RTSP na mesma
rede do PC. Hoje ela está no hotspot do PC, e por isso o app Yoosee no celular
perdeu o acesso. Fora do hotspot (no segundo roteador, `192.168.101.x`), o
Zelo volta para a DLL e o RTSP não alcança. A solução de verdade é **uma rede
só**: o segundo roteador em modo _access point_ (ponte), ou a câmera no Wi-Fi
do roteador principal.

---

## Pedidos de 2026-10-05, ainda por fazer

- **Avisos personalizáveis — feito em 2026-10-05** (camada de avisos, "regras
  de aviso"). Falta provar com gente e carro de verdade: os máximos, o atraso
  e os textos reescritos foram provados por teste e pela API viva, não numa
  passagem real. Subir sem Ollama, wake word e Whisper já é o perfil `baixo`
  da camada máquina (`m`).
- **Abrir pelo atalho (`Zelo.bat`) — feito e provado em 2026-10-05** (o Jose
  abriu pelo atalho, escolheu o perfil e tudo subiu). Não é instalador: exige
  o que o `pnpm dev` exige (Node, pnpm, o `voice/.venv`, `casa.json`).
- **A verificação da máquina também no `pnpm dev` — feito em 2026-10-05.**
  O `pnpm dev` abre na verificação e só sobe câmera, wake word, Whisper e
  Ollama depois do perfil confirmado; sem escolha, entra sozinho em 20 s com
  o perfil da última vez (se ainda couber) ou o recomendado.
  `ZELO_INICIO=direto` sobe direto (é o que o "reiniciar o Zelo" usa).
  `pnpm atalho` cria o atalho na Área de Trabalho.
- **Vigilância contínua por câmera, sempre à vista — feito em 2026-10-05.**
  Desligada por padrão (só liga com a preferência salva). A escolha —
  nenhuma, uma, várias ou todas — fica sempre à vista na camada de avisos e
  na de câmeras (`EscolhaDaVigilancia.tsx`); desmarcar a última desliga.
- **Várias pessoas e vários veículos na mesma foto — feito em 2026-10-05.**
  Um cartão por pessoa **que está na foto** (as caixas), na Chamada e na tela
  que o push abre; as amostras de outras trilhas vão para quem tem o rosto
  igual, e o resto fica de fora. A revista de rosto gira entre as pessoas. O
  veículo mostra os outros veículos da mesma foto, cada um com recorte, foto
  ampliada e nome. Falta: o **WhatsApp** e a página pública ainda perguntam
  só pela pessoa da foto; as passagens antigas (sem caixas) mostram só a
  pessoa da foto; e quem o YOLO não marca na foto (sentado atrás do balcão,
  meio encoberto) não ganha cartão.
- **Máquina sem placa NVIDIA: vídeo e IA prontos para o que houver**
  (pedido de 2026-10-05; **a parte Intel foi feita em 2026-10-06**, para o
  notebook i5 com Iris no perfil `baixo` — `docs/teste-performance.md` §11).
  A ponte lê a marca da placa e monta a fila: Intel e AMD decodificam pelo
  D3D11VA e codificam pelo Quick Sync ou pelo Media Foundation, e o YOLO roda
  na placa Intel pelo OpenVINO (`integrations/camera/aceleracao.py`). A
  avaliação da máquina (`m`) passou a contar a Intel integrada. Provado só na
  RTX daqui, pelos caminhos que servem a qualquer placa. **Falta:** rodar a
  bancada no notebook de verdade (Quick Sync, D3D11VA e YOLO na Iris) e
  trocar a estimativa de 12 detecções/s pelo medido; e o YOLO em placa AMD,
  que continua no processador.
- **Passagens recentes no PC — feito em 2026-10-05.** A Chamada e a tela
  Veículos têm "todas as passagens recentes", as mesmas do push e do
  WhatsApp. Gente e veículo com tetos separados (50 e 150): os carros da rua
  apagavam em minutos as passagens de gente. Fotos antigas sem caixas:
  `integrations/camera/recuperar_caixas.py` as recupera pelas marcas azuis
  da própria foto.
- **"Ensinar" e "não conheço" sem resposta — feito em 2026-10-05.** O
  socket das telas de nomear volta sozinho (`use-notificacoes.ts`: reabre em
  2 s e quando a aba volta, guarda o pedido feito com ele fechado). Cada
  pedido leva um `ref`, e a API o devolve em todo `resultado` — também no
  pedido inválido, que antes era ignorado. O cartão mostra "salvando…" e
  "salvo" e, respondido, sai da lista (Chamada, recentes de gente e de
  veículo, pessoas de uma foto); "mostrar os já respondidos" traz o resto
  para corrigir. Falta provar no iPhone com a aba voltando do segundo plano.
- **Vários celulares no push e no WhatsApp — feito em 2026-10-05.** O push já
  aceitava vários aparelhos; agora cada um tem nome próprio ("Android da
  Maria"), dado ao ativar e trocado na lista. O WhatsApp recebe até 5
  números: a foto e o "você conhece?" vão a todos, quem responde primeiro
  segue a conversa do nome, e a confirmação volta a todos. Falta provar com
  o Android de verdade e com resposta vinda de outro número (`@lid`).
- **Câmera 5 aos trancos — medido em 2026-10-05.** A causa é a rede da
  câmera, não o Zelo: lendo o RTSP cru, 13–16 buracos de mais de 300 ms a
  cada 30 s (até 938 ms), ping de 71 ms de média e 282 ms de pico (o DVR: 31
  ms). A ponte em si entrega 12–13 fps estáveis, no processador e na placa,
  com até 4 câmeras abertas. O vídeo secundário (640x720) chega com 2
  buracos em vez de 13, mas é pequeno demais. Baixar para 1080p só pelo
  iCSee: o ONVIF dela não oferece outra resolução. Falta: cabo, repetidor ou
  a câmera mais perto do roteador; e, no painel, um buffer curto que toque os
  quadros no ritmo da câmera em vez de "trava e acelera". O perfil gravado
  estava com vídeo no processador numa máquina com RTX — a escolha agora
  aparece na verificação da máquina, com aviso.
- **Placa legível que o OCR não lê**: carro de frente na câmera da rua,
  "Carro 94%", placa visível a olho e sem leitura.
- **Mosaico**: medir de verdade mais de 5 câmeras com YOLO (a bancada parou
  em 5, e é esse o teto do `ultra` hoje) e o custo do vídeo sozinho na placa.
- **Ponte só decodifica HEVC**: o vídeo secundário do DVR Intelbras (H264,
  352x240) aparece na busca e não entra.
- **FPS das XM**: 12 por segundo, e a câmera recusa mudar pelo ONVIF. Só pelo
  app iCSee, ou pelo protocolo dela (porta 34567), que o Zelo não fala.

---

## Pedidos de 2026-10-06 — câmeras caindo (MR Despachante)

**O que foi medido em 2026-10-06**, com o PC no Wi-Fi (2,4 GHz, 802.11n) do
Tenda `192.168.1.1` e o DVR Intelbras na rede de cima:

- **O DVR mudou de endereço**: saiu de `10.0.0.30` e apareceu em `10.0.0.31`
  (o roteador de cima deu outro IP). Atrás do Tenda o MAC dele não aparece, e
  o reconhecimento automático só segue câmera pelo MAC — os canais ficaram em
  "conectando" no endereço morto até serem salvos de novo.
- **A varredura da busca derruba a rede do PC.** Repetida com as mesmas
  portas, prazo e 200 conexões juntas do `buscador-de-cameras.ts`, com o vídeo
  dos canais 1 e 4 sendo lido: a da rede local (2,5 s) fez o Tenda parar de
  responder ao ping por ~4 s e abriu buracos de 1,5 a 8 s no vídeo; a da rede
  de cima (9 s) deixou o PC sem o Tenda por ~10 s e depois por mais ~30 s, com
  um buraco de 25 s nos dois canais. Sem varredura, 45 s limpos: 30 quadros/s,
  ~530 kbit/s por canal, nenhum buraco. A ponte desiste da leitura em 3 s
  (`PRAZO_DE_LEITURA_S`), então cada varredura derruba toda câmera aberta — e
  a de rotina roda no boot e **a cada 10 minutos**. A internet some junto.

**Feito em 2026-10-06**, no branch `cliente_mr_despachante` (sem commit):

1. **Busca que não pesa na rede — feito e medido.** A varredura abre 16
   conexões de cada vez (eram 200), uma rede por vez, e na primeira passada
   bate só na 554 de cada endereço; as portas do ONVIF, só em quem respondeu
   (`buscador-de-cameras.ts`). A rotina de 10 minutos deixou de varrer:
   confere **uma conexão por aparelho salvo**. Medido com a busca pedida pela
   API: 54 s de busca, as 3 câmeras e os 12 vídeos achados, **0 de 150 pings
   perdidos** no Tenda, no DVR e na internet, e o vídeo do canal 1 sem buraco.
2. **Busca que não achava e não mostrava que estava buscando — feito.** Não
   achava porque derrubava a própria rede (item 1); o `tracert` que descobre a
   rede de cima agora roda antes da varredura, e as redes da última busca
   valem de novo. O "buscando…" não aparecia porque o socket `/cameras` do
   painel não voltava depois de a API reiniciar, e o clique sumia sem erro:
   `use-cameras.ts` agora reconecta, guarda o pedido, acende o carregamento no
   clique e avisa em 8 s se o Zelo não respondeu. A etapa conta os endereços
   ("96 de 254"). **Falta o Jose ver na tela.**
3. **Câmera que mudou de IP — feito e provado na rede.** `reencontrar-camera.ts`:
   confere o endereço salvo; com MAC, olha a tabela ARP; sem MAC, procura na
   rede do aparelho os da mesma família e exige que o endereço salvo (caminho,
   usuário e senha) **abra o vídeo** ali. Todos os canais do aparelho mudam
   juntos. Automático: no boot, a cada 10 minutos e quando a câmera que alguém
   vê passa de 1 minuto fora do ar; sem achar, espera 5 minutos e dobra até 1
   hora. Botão "procurar de novo" em cada câmera RTSP do Config. Câmera.
   Aparelho que recusa a senha não é tentado de novo. Provado com uma câmera
   de mentira em `10.0.0.30`: achou `10.0.0.31` em 31 s, nenhuma senha
   recusada. **Falta** ver o automático acontecer com uma troca de IP de
   verdade, e o botão na tela.
4. **A melhor conexão de cada câmera — feito e medido.** Depois da busca, em
   segundo plano e um vídeo por vez (2,5 s, só contando pacotes, sem
   decodificar): quanto a câmera demora a responder e, por TCP e por UDP,
   quadros por segundo, taxa, tempo para abrir, pacotes perdidos e o maior
   tranco (`medidor-de-conexao.ts`, `melhor-conexao.ts`). O vídeo passa a
   indicar o transporte que mediu melhor, e a câmera salva no outro ganha o
   atalho "usar tcp/udp". Medido aqui: DVR 30 quadros/s e XM 12, sem perda nos
   dois transportes — empate, e o empate é do TCP. **Não feito:** escolher
   entre os dois IPs do mesmo aparelho, e entre principal e secundário (isso
   segue pelo perfil da máquina).
5. **Aviso "sem conexão com a internet" — feito.** A API confere a cada 30 s
   (`vigia-da-internet.ts`: um aperto de mão TCP em 1.1.1.1 e 8.8.8.8, duas
   falhas seguidas = caiu) e o cabeçalho do painel mostra "sem conexão com a
   internet" em qualquer tela. Provado: o estado chega ao abrir o painel. **A
   queda em si só foi provada por teste** — falta ver o aviso com a internet
   fora de verdade.

Ainda aberto: as falhas de sessão da ponte (`a leitura da câmera parou`,
`não consegui abrir`) só vão para o terminal do `pnpm dev`. Um
`dados/camera/sessoes.log`, como o da campainha, mostraria a hora de cada
queda sem precisar reproduzir. E o painel do celular (compilado) só pega
estas mudanças com o `pnpm dev` reiniciado.

---

## Nome do projeto para distribuir

"Zelo" é personagem da Marvel (Disney) — marca registrada. Para distribuir,
o projeto precisa de outro nome **e de outra palavra de ativação**: o modelo
`hey_jarvis` do openWakeWord é pré-treinado, e um nome novo exige treinar um
modelo próprio (o openWakeWord treina com fala sintética).

Distribuir também muda o escopo do `CLAUDE.md` da raiz ("não é produto para
distribuição") — instalador, configuração sem `.env`, segurança. É decisão do
Jose antes de virar fase. Nome candidato e busca no INPI antes de adotar.
