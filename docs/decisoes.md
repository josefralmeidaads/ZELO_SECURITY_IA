# Decisões — resposta à verificação

Resolução dos 19 pontos de `docs/verificacao.md`. Cada item é uma decisão tomada, não uma opção.
Formato: **decisão → por quê → o que muda no código.**

2026-08-06. Nada aqui foi aplicado ao `CLAUDE.md` ainda — ver §Fechamento.

---

## D1 — A nuvem nasce desligada (resolve V1)

**Decisão.** A fase 5 entrega memória pessoal, `RoteadorDeModelo` e `AutorizadorDeCompartilhamento` **completos e testados**, com a rota de nuvem desligada por padrão. O portão ganha uma port de apresentação com duas implementações:

| Implementação                 | Fase | Comportamento                                                              |
| ----------------------------- | ---- | -------------------------------------------------------------------------- |
| `AutorizacaoNegadaPorOmissao` | 5    | Nega toda solicitação, registra o motivo `sem_superficie_de_consentimento` |
| `AutorizacaoPeloPainel`       | 6    | Abre o diálogo com o payload à vista                                       |

A escolha vem de variável de ambiente, e o **padrão é a que nega**.

**Por quê.** Não inverte o roadmap, não antecipa o painel, e o portão já nasce coberto por teste. A propriedade que importa é a de falha: se alguém ligar a flag da nuvem antes de a UI existir, o sistema **recusa** em vez de vazar. É o mesmo mecanismo do adapter de voz — o default seguro é o que sobrevive à distração.

**Muda.** Port `ApresentadorDeAutorizacao` em `apps/api/domain/ports/`. Teste que falha se o default do container resolver para qualquer coisa que não seja `AutorizacaoNegadaPorOmissao`.

---

## D2 — `Interacao` é o agregado que faltava (resolve V2)

**Decisão.** Criar `Interacao` como agregado raiz **na fase 3**.

```
Interacao (raiz)
├── id, sessaoId, iniciadaEm
├── Enunciado           (transcrição + confiança do STT)
├── Intencao?           (resolvida ou não — ausência é dado)
├── Comando[]           (emitidos)
├── Resultado           (sucesso | falha | ambigua | abandonada)
├── EtapaDaInteracao[]  (nome, inicio, fim) — VO
└── Compartilhamento[]  (destino, veredito, referência ao payload)
```

`EtapaDaInteracao.nome` ∈ `captura | transcricao | resolucao | roteamento | execucao | sintese`.

**O domínio registra as etapas.** A infraestrutura fornece apenas um `Relogio` (port). Nenhum `Date.now()` fora dela.

**Por quê.** `Interacao` e não `Traco`: o vocabulário do domínio é o do usuário, não o da observabilidade — e a tela já se chama "linha do tempo de interação". Sem esse agregado, a latência por etapa vira instrumentação solta na infraestrutura, exatamente onde `CLAUDE.md:81` proíbe que decisão de domínio caia. Marcar tempo _é_ decisão de domínio aqui, porque latência é o requisito não-funcional principal.

**Muda.** `packages/domain-core/`: `Interacao`, `EtapaDaInteracao`, `Compartilhamento`. Port `Relogio`. Teste de arquitetura reprova `Date.now()` dentro de `domain/`.

---

## D3 — A fase 2 não interpreta nada (resolve V3)

**Decisão.** Renomear a entrega da fase 2 para **"Home Assistant + LocalTuya: conectividade verificada"**. Ligar e desligar por chamada direta (CLI ou rota HTTP com `dispositivoId` explícito). Zero linguagem natural, zero parsing. Toda interpretação nasce na fase 3, dentro do `ResolvedorDeIntencao`.

**Por quê.** A fase 2 tem valor real e independente: obter `device_id`/`local_key`, provar que LocalTuya responde, medir a latência de ida e volta. Nada disso precisa entender português. Manter "acender/apagar **por comando**" obrigaria a `if`s no adapter — o retrabalho que `planejamento.md:39` condena, chegando por _seguir_ a ordem em vez de pular.

**Muda.** Uma linha no roadmap. E a fase 2 passa a produzir um número que a tabela de latência precisa: quanto custa o salto até a lâmpada.

---

## D4 — O histórico guarda o evento, não o conteúdo (resolve V4)

**Decisão.** Três regras:

1. **Padrão:** o registro guarda destino, veredito, timestamp, os _nomes_ dos fatos envolvidos e um hash do payload. **Não** o payload.
2. **Payload integral:** só quando a autorização foi **concedida**, com expiração de **30 dias**.
3. **Negado:** nunca guarda conteúdo. Guardar o texto de algo que o usuário recusou enviar é o pior resultado possível.

Esquecer um `FatoPessoal` propaga em cascata: apaga os payloads integrais que o contenham, e **preserva o registro do evento** sem o conteúdo. A trilha de auditoria sobrevive; o dado, não.

Retenção do histórico de `Interacao`: **90 dias**, configurável.

**Por quê.** O log existe para responder "o quê saiu, para onde, autorizado?". Nenhuma dessas três perguntas exige o texto integral guardado para sempre. Sem essa separação, o histórico vira um segundo banco de dado pessoal — e um que a tela de "esquecer sem fricção" não alcança.

**Ressalva honesta:** hash de texto curto não é anonimização — para um fato como "meu aniversário é 3 de maio", o espaço de busca é pequeno. O hash serve para correlação e integridade ("foi este conteúdo"), não como proteção. Por isso ele acompanha o registro, mas o registro continua sendo dado sensível e fica fora do Git.

**Muda.** Tabela `compartilhamento` com `payload` anulável + `expiraEm`. Job de expiração. `EsquecerFatoPessoal` recebe a cascata como parte do caso de uso, não como faxina posterior.

---

## D5 — Bind local por padrão, token quando sair (resolve V5)

**Decisão.**

- A API faz bind em `127.0.0.1` por padrão.
- Expor na rede é **opt-in explícito** (`API_HOST=0.0.0.0`), e ligar isso **sem** `API_TOKEN` definido faz o processo abortar no boot com mensagem clara.
- O token é gerado no primeiro boot e mostrado uma vez.
- Para o celular, o caminho recomendado é **Tailscale**, não abrir a LAN.

**Por quê.** "Sem autenticação complexa" é atendido: um token, sem usuários, sem sessão, sem OAuth. O que importa é o default — bind local é o que impede o vazamento por esquecimento, e abortar no boot é o que impede a combinação exposto-e-aberto de existir. Tailscale mantém a premissa de `planejamento.md:13` (privacidade por padrão) sem abrir porta nenhuma: o celular entra na rede, a casa não.

**Muda.** Validação de configuração na fase 0, antes de existir qualquer rota. Entra na tabela de riscos como item de gravidade alta.

---

## D6 — O TTS entra no orçamento, e a voz privada tem gate (resolve V6)

**Decisão.** Tabela de latência revisada:

| Etapa                      | Alvo        | Nota                  |
| -------------------------- | ----------- | --------------------- |
| Wake word → captura        | < 200ms     |                       |
| Fim da fala → transcrição  | < 800ms     |                       |
| Resolução de intenção      | < 100ms     | lógica local, sem I/O |
| LLM → primeira palavra     | < 1,5s      |                       |
| **TTS → primeira amostra** | **< 300ms** | **novo**              |
| **Total percebido**        | **< 2,9s**  |                       |

A **execução no dispositivo sai do caminho crítico**: o agente começa a falar antes de a luz responder. Se falhar, ele corrige em seguida.

**Gate para a fase 7:** medir XTTS-v2 na RTX 5070 **antes** de começar. Se não entregar a primeira amostra em <300ms, a voz privada não entra no caminho crítico — fica para respostas longas e assíncronas, com Piper respondendo o resto. O adapter plugável já torna isso configuração, não refatoração.

**Por quê.** A tabela original somava 2,5s de um alvo de 3s sem incluir a síntese — o orçamento estava estourado no papel. E o mesmo documento que manda "preferir modelo menor e rápido" escolhia XTTS na fase 7. Ou o alvo muda, ou o engine tem gate. Escolhi o gate: o alvo é o requisito, o engine é meio.

**Muda.** Duas linhas na tabela de `planejamento.md:97`. Um script de medição em `voice/` como pré-requisito da fase 7.

---

## D7 — `SeletorDeModelo` com lista, não heurística (corrige V7)

> **Correção.** V7 dizia que o roteamento local/nuvem não tinha dono nomeado. Isso estava errado: `apps/api/CLAUDE.md` já define um `SeletorDeModelo` no domínio, com cinco regras. Aquele arquivo não estava presente quando a verificação foi feita. O nome canônico é **`SeletorDeModelo`** — não `RoteadorDeModelo`. O que segue abaixo complementa as regras existentes; não as substitui.

**Decisão.** Manter `SeletorDeModelo` no domínio e tornar o critério da regra 3 ("tarefa que excede a capacidade local") explícito. Vai para a nuvem **apenas** quando:

- o usuário pediu explicitamente ("pergunta pro modelo grande"); **ou**
- o modelo local já tentou e falhou ou recusou; **ou**
- a tarefa está numa lista curta e nomeada (código, raciocínio de várias etapas, texto longo).

Fora disso, **local**. O roteador devolve `DecisaoDeRoteamento { destino, motivo }`, e o **motivo aparece na timeline**. Se o roteador não sabe justificar em uma frase, o destino é local.

**Por quê.** Um critério auditável vale mais que uma heurística boa: esta decisão tem consequência de privacidade, e privacidade que depende de heurística não é verificável. O motivo na tela é o que permite calibrar a lista depois com dado real em vez de intuição.

**Muda.** `RoteadorDeModelo` em `domain/`, com a lista de gatilhos como dado testável. A timeline ganha a linha "roteamento" com o motivo.

---

## D8 — A fase 6 entrega as 5 telas, e configuração não troca a voz (resolve V8)

**Decisão.** A entrega da fase 6 passa a ser: **linha do tempo, dispositivos, memória, rotinas, diagnóstico**.

A tela de configuração vira uma aba dentro de diagnóstico e é **somente leitura** para o que é decisão de ambiente. Ela **exibe** a voz ativa, o nome da variável e o valor lido — e não oferece troca.

**Por quê.** Um seletor de voz na UI destruiria a salvaguarda de `CLAUDE.md:87`. O ponto do adapter plugável é que trocar a voz exija um ato deliberado fora da aplicação. Um dropdown é o oposto disso. Mas _exibir_ de onde veio a decisão é o que torna o badge confiável em vez de mágico.

---

## D9 — `Rotina` sai da fase 3 e vai para a 6 (resolve V9)

**Decisão.** `Rotina` migra para a fase 6, junto da tela que a cria. A fase 3 entrega `Interacao` (D2) no lugar.

**Por quê.** `Rotina` na fase 3 ficaria três fases sem consumidor — logo, sem validação. `Interacao` tem consumidor imediato: é o que a timeline lê, e é o que instrumenta a tabela de latência de D6. Troca de um agregado ocioso por um agregado que trabalha desde o primeiro dia.

---

## D10 — Recuperação de memória com teto e métrica (resolve V10)

**Decisão.** No máximo **5 fatos por enunciado**, por relevância. A tela de diagnóstico mede a **taxa de enunciados que carregam ≥1 fato pessoal**. Se passar de **40%**, o critério de recuperação apertou errado e precisa ser revisto — não o portão.

**Por quê.** A mitigação de `planejamento.md:87` ("chamada sem fato pessoal passa direto") só funciona se existirem muitas chamadas assim. Isso não é garantido por decisão de arquitetura — é consequência de quão generosa é a recuperação. Sem número, ninguém percebe quando a mitigação parou de funcionar; percebe só a fadiga.

---

## D11 — SQLite (resolve V11)

**Decisão.** **SQLite com WAL.** Postgres fica fora até existir um motivo que hoje não existe.

**Por quê.** Um usuário, uma máquina, escrita sem concorrência real, leitura por período. SQLite atende com folga e remove um serviço do boot — o que importa num sistema cujo requisito principal é latência e que precisa subir junto com a máquina. Os satélites da fase 8 falam com a API, não com o banco, então não trazem multi-escritor.

---

## D12 — `@fastify/websocket` (resolve V12)

**Decisão.** Adicionar à stack. Não é troca de stack nem framework novo — é plugin do Fastify que já foi escolhido, atendendo um requisito que `ui-referencia.md:49` já exigia.

---

## D13 — Repositório privado (resolve V13)

**Decisão.** Privado. O que for público sai dele deliberadamente: vídeo, capturas com dados falsos, trechos de código.

**Isso não relaxa o `.gitignore`.** Pesos de voz e áudio de treino continuam bloqueados desde o commit 1, porque "privado hoje" não é "privado sempre" e histórico de Git não esquece — o argumento de `planejamento.md:71` vale igual.

---

## D14 a D19 — Os menores

| #             | Decisão                                                                                                                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D14** (V14) | Âmbar `#FBBF24` = atenção do agente; aviso = laranja `#FB923C`. Já aplicado em `design-system/iron_man_ia-painel/MASTER.md`.                                                                       |
| **D15** (V15) | `Sessao` não carrega consentimento. Garantido por **teste**, não por comentário: falha se qualquer campo de autorização aparecer nela. Comentário se ignora; teste vermelho, não.                  |
| **D16** (V16) | Copiar o `packages/config` do PANC Vision como ponto de partida e **desacoplar na hora**. Sem dependência viva entre os dois repositórios.                                                         |
| **D17** (V17) | Toda `Interacao` que executou comando guarda a **ação inversa** quando ela existe. Botão desfazer na timeline por 60s. Barato agora com luzes; indispensável quando entrar fechadura ou tomada.    |
| **D18** (V18) | Gate na fase 1: medir a taxa de falso positivo do wake word com o microfone atual **antes** de mexer em modelo ou sensibilidade. Sem número, não dá para saber se o problema é modelo ou hardware. |
| **D19** (V19) | `git init` como primeira ação, com `.gitignore` completo. Mover `planejamento.md` e `ui-referencia.md` para `docs/`. Os 6 `CLAUDE.md` de subpasta nascem junto com suas pastas, não antes.         |

---

## D20 — Controlar o computador entra por lista de permissão, ou não entra

_Decidido em 2026-08-10, durante o primeiro teste com voz humana. Não resolve um ponto de `verificacao.md`; nasce de uma pergunta do uso real: "ele consegue abrir o bloco de notas?"_

> **Sobre numeração de fases neste documento.** A tabela em §Roadmap revisado, abaixo, ficou **desatualizada**: ela reflete a ordem de agosto de 2026 antes do reordenamento que colocou o cérebro e a voz antes do domínio. O roadmap canônico é o do `CLAUDE.md` da raiz. Por isso as fases aqui em D20 são citadas **pelo nome**, não pelo número.

**Decisão.** Sim, mas como **fase candidata** — não entra antes da fase da **casa** (Home Assistant + LocalTuya) — e sob três restrições:

1. **Lista de permissão declarada, nunca execução arbitrária.** Os aplicativos que o agente pode abrir são nomeados em configuração. Nada fora da lista roda: nem com o nome certo, nem com o LLM insistindo, nem com o usuário mandando.
2. **A lista é dado, não código.** Mora em variável de ambiente ou arquivo de configuração, no mesmo lugar conceitual de `VOICE_PROFILE` — um ato deliberado fora da aplicação.
3. **O `ResolvedorDeIntencao` recusa o que não está na lista** com resposta clara ("não sei fazer isso, senhor"), em vez de deixar cair em `Conversa` e o LLM inventar que abriu.

Forma: um alvo novo (`Aplicativo`) ao lado de `Dispositivo`, verbos novos (`abra`, `abre`, `feche`), port `ControladorDoComputador` e um adapter que executa. É o mesmo formato do `ControladorDeDispositivos` — e é justamente por isso que espera a fase 7: a troca do controlador falso pelo Home Assistant é o que prova que o padrão de port aguenta hardware de verdade.

**Por quê.** A capacidade é tecnicamente trivial — a API roda na máquina, e abrir programa é um `spawn`. O que não é trivial é a mudança de natureza do risco: acender a luz errada é irritante; executar o programa errado é **execução de código disparada por voz**, num sistema onde o wake word tem falso positivo medido e o STT confunde palavras. No mesmo teste que originou esta decisão, transcrições reais saíram como "E já..." e "Ei, Javis!", e uma resposta de confiança 0.02 chegou ao modelo.

A lista de permissão é o mesmo mecanismo do `AutorizadorDeCompartilhamento`: o sistema não precisa acertar sempre, precisa **falhar do lado seguro**. Sem ela, a única barreira entre um ruído e um processo novo seria a acurácia do reconhecimento de fala — que este projeto já mediu e sabe que não é suficiente.

**Muda.** Nada agora. Quando a fase existir: `Aplicativo` e `ControladorDoComputador` em `apps/api`, entrada nova no vocabulário do resolvedor, e um teste que reprove qualquer caminho capaz de executar algo fora da lista — no mesmo espírito do teste que garante que nenhum fato pessoal sai sem passar pelo portão.

> **Implementada em 2026-08-11**, a pedido do Jose, começando pelo bloco de notas. As três restrições valem como escritas. Duas notas do que a construção revelou:
>
> - **A garantia ficou estrutural, não procedural.** O adapter não tem caminho que receba texto e execute: `abrir` só aceita um `Aplicativo`, e a única fonte de `Aplicativo` é a lista que ele mesmo carregou. Uma checagem que alguém pudesse esquecer de fazer seria mais fraca que a ausência do caminho.
> - **A restrição 3 precisou de vocabulário além da lista.** Para recusar "abra o navegador" em vez de deixar cair em `Conversa`, o resolvedor precisa reconhecer que aquilo _soa_ como programa — o que é diferente de estar permitido. São duas listas com papéis distintos: `PALAVRAS_DE_PROGRAMA` é vocabulário e vive no domínio; `PROGRAMAS_PERMITIDOS` é permissão e vive na configuração.
>
> Diferente do painel, **o nome sozinho não abre**. "Jarvis, histórico" abre uma camada; "bloco de notas" não abre nada, e exige verbo. O custo de errar não é o mesmo: lá é uma camada aparecendo na tela, aqui é um processo nascendo.

---

## D21 — Tuya direto na LAN, sem Home Assistant, com uma ponte Python mínima

_Decidido em 2026-08-10, com a primeira lâmpada em mãos e medições reais._

**Decisão.** O `planejamento.md` previa **Home Assistant + LocalTuya**. Fica só o LocalTuya — mais precisamente, o protocolo local da Tuya falado direto. Home Assistant **sai**.

A conversa com a lâmpada acontece numa ponte Python em `integrations/tuya/`, e o adapter Node (`ControladorTuya`) fala com ela por HTTP em `127.0.0.1`.

**Por quê tirar o Home Assistant.** Medido nesta casa, com a lâmpada `LED BULB W5K`:

|                    |                                    |
| ------------------ | ---------------------------------- |
| leitura de estado  | funciona direto, protocolo **3.5** |
| ligar, sessão nova | 1026ms                             |
| ligar, sessão viva | **96ms**                           |

O Home Assistant seria um serviço inteiro — com banco, interface e ciclo de atualização próprio — para intermediar algo que responde em 96ms sem ele. É o mesmo argumento de D11 contra o Postgres: remove um serviço do boot num sistema cujo requisito principal é latência e que precisa subir junto com a máquina.

O que se perde é real e está registrado: quando entrar um dispositivo de outra marca, essa ponte precisa ser reescrita ou o Home Assistant volta. A aposta é que isso acontece tarde, e que até lá o custo de manter o HA teria sido maior.

**Por quê a ponte existe, se a ideia era não ter serviço.** Porque o **TuyAPI do Node não fala o protocolo 3.5** — para na 3.3, e esta lâmpada é 3.5. As alternativas eram portar a negociação de sessão AES-GCM para TypeScript (criptografia escrita à mão, onde se erra caro) ou aceitar um processo Python. O processo ganhou.

E ele precisa ser **persistente**, não um script por comando: a diferença entre 1026ms e 96ms é exatamente a sessão viva. É a mesma lição do `keep_alive` do Ollama e do STT residente.

**O adapter confirma lendo, nunca supondo.** O `ControladorDeDispositivos` devolve o estado que a lâmpada reportou depois da ação, não o que se pediu. Um adapter que responde "ligado" porque enviou o comando é o defeito que o teste do `ControladorFalso` já cobre — e agora vale contra hardware de verdade, que às vezes não obedece.

**Muda.** `integrations/tuya/` com a ponte; `ControladorTuya` em `apps/api/src/infrastructure/casa/`; a composition root troca `ControladorFalso` por ele; `pnpm dev` sobe a ponte junto. As chaves ficam em arquivo fora do Git — `local_key` é credencial, ainda que só valha dentro da LAN.

---

## D22 — O gate de D6 aprova o XTTS, mas o padrão do coqui reprovava (cumpre D6)

_Medido em 2026-08-11 na máquina, com `voice/bancada_xtts.py`._

**Decisão.** A voz privada **entra no caminho crítico**. O XTTS-v2 roda com `stream_chunk_size=10`, não com o padrão 20 do coqui-tts.

**O número.** Tempo até a primeira amostra, RTX 5070, torch 2.11+cu128, 5 frases × 3 repetições:

| `stream_chunk_size` | mediana   | pior      | RTF pior  |
| ------------------- | --------- | --------- | --------- |
| 5                   | 77ms      | 98ms      | 2,42x     |
| **10**              | **151ms** | **174ms** | **2,54x** |
| 15                  | 212ms     | 243ms     | 2,90x     |
| 20 (padrão)         | 272ms     | 328ms     | 2,84x     |

Linha de base do Piper na mesma bancada: mediana 56ms, pior 216ms.

**Por quê o padrão reprovava.** O primeiro pedaço só sai depois que o GPT produz `stream_chunk_size` tokens — o parâmetro é a latência inicial, quase independente do tamanho da frase. Com 20, a mediana deu 272ms e o pior caso 328ms: **marginal**, gastando o orçamento inteiro de 300ms e estourando de vez em quando. Foi por pouco que o gate quase reprovou o modelo por causa de um valor de configuração.

Com 10, sobram ~150ms de folga e o RTF continua em 2,5x — a fala não engasga depois do primeiro pedaço, que é o risco real de picotar demais. Descer para 5 ganha mais 74ms e ainda tem RTF 2,4x, mas dobra o número de emendas; a escolha entre 5 e 10 é de ouvido, não de cronômetro.

**Custos que o gate não zera:**

- **Carga a frio: ~10,9s.** Vale a mesma regra do STT e do Ollama — modelo residente, nunca carregado por frase. Some no boot, não no diálogo.
- **VRAM: 1,92GB**, convivendo com o faster-whisper nos 12GB da 5070.
- **Latentes do locutor: ~515ms**, calculados uma vez. Vão para cache em disco; se ficarem no caminho crítico, o gate volta a reprovar.
- **Licença CPML — não comercial.** Bate com o `CLAUDE.md` da raiz ("não é produto para distribuição pública"), mas fecha a porta se isso mudar.

**Ambiente separado.** O coqui-tts arrasta transformers, librosa, numba e tensorboard; fica em `voice/.venv-xtts` (`voice/requirements-xtts.txt`), longe do venv das fases 1–7. A voz pública não pode depender de uma linha disso — é o mesmo argumento de `planejamento.md:139`.

Duas armadilhas de instalação, registradas porque custaram tempo: o coqui-tts 0.27 declara `transformers>=4.57` mas quebra na 5.x (`isin_mps_friendly` sumiu), e o `torchaudio` do torch ≥2.9 exige torchcodec, que só carrega FFmpeg 4–7 — esta máquina tem a 8. A bancada lê o WAV de referência com soundfile e contorna.

**Muda.** `voice/bancada_xtts.py` e `voice/requirements-xtts.txt`. A fase 8 está liberada para escrever o adapter.

---

## D23 — A voz privada roda em processo separado, como a casa

_Decidido em 2026-08-11, ao escrever o adapter da fase 8._

**Decisão.** O XTTS-v2 vive em `voice/ponte_xtts.py`, num processo próprio com venv próprio (`voice/.venv-xtts`), e o pipeline de voz fala com ele por HTTP em `127.0.0.1:8788`. O adapter `SintetizadorXtts` é um cliente HTTP — não carrega modelo nenhum.

**Por quê não instalar no venv principal.** O coqui-tts arrasta torch, transformers, librosa, numba e tensorboard, e rebaixa o numpy (o numba exige `<2.5`). Instalado junto, um `pip install` da voz privada passa a poder quebrar a voz **pública** — que é precisamente a dependência que `planejamento.md:139` existe para impedir. A separação transforma "a voz privada nunca é caminho crítico do sistema" de disciplina em estrutura.

É o mesmo formato da ponte da casa (D21) com porquê diferente: lá o Node não falava o protocolo da lâmpada; aqui os dois lados são Python e a fronteira é de dependências.

**O que a ponte custa, medido.** O salto HTTP local acrescenta **~1ms**: a primeira amostra sai em 152ms de mediana através da ponte, contra 151ms medidos em processo (D22). Resposta em `Transfer-Encoding: chunked` — com `Content-Length` o cliente esperaria a frase inteira e a ponte devolveria a latência que o gate acabou de economizar.

**Streaming virou o caminho normal, não um extra do XTTS.** `Sintetizador` ganhou `sintetizar_em_pedacos`, e `_responder` fecha o cronômetro de `sintese` na **primeira amostra**, não na frase pronta. O Piper também passou a transmitir — ele já gerava em pedaços, e juntar tudo antes de tocar sempre foi desperdício. Sem isso, o XTTS entregaria a frase inteira (RTF 2,9x: dois segundos de fala custariam ~700ms) e o gate de D22 não teria valido de nada.

**Latentes do locutor em cache no disco**, ao lado da referência, com invalidação por tamanho + mtime. Custam ~550ms e não mudam enquanto a referência não muda. Trocar o áudio recalcula sozinho — o contrário seria depurar por que o agente continua falando com a voz antiga.

**O caminho da referência não existe em código.** Nem em `config.py`, nem no `dev.mjs`, nem como padrão no adapter: vem de `VOICE_REFERENCIA` no `.env`, e só a ponte o recebe. O identificador exposto à API e ao painel é `xtts:privada` — o perfil, nunca o arquivo. É o inegociável 3 do `voice/CLAUDE.md` implementado em vez de prometido.

**Alternar é editar duas linhas do `.env` e subir de novo.** `VOICE_PROFILE=privada` liga; `publica` volta. O `pnpm dev` só sobe a ponte quando o perfil pede, e recusa a subir com mensagem que diz o que falta — venv ausente, `VOICE_REFERENCIA` vazia, arquivo inexistente ou `COQUI_TOS_AGREED` não definida. Continua **não havendo botão no painel**: o painel mostra a voz ativa, trocar exige ato deliberado fora dele.

**Muda.** `voice/ponte_xtts.py`, `voice/tts/engines/xtts.py`, `Sintetizador` como Protocol em `voice/tts/engines/__init__.py`, streaming em `voice/principal.py`, `PONTE_VOZ_URL` em `voice/config.py`, e o `infra/dev.mjs` subindo a ponte sob perfil privado.

---

## D24 — Fato por voz: um passo com releitura, e nunca `baixa` por omissão

_Decidido em 2026-08-11, ao implementar a intenção `registrar_fato`._

**Decisão 1 — um passo, com releitura.** "Lembre que eu odeio café" grava direto e o agente responde `Guardado, senhor: eu odeio café`. Não há pergunta de confirmação.

**Por quê.** Confirmação existe para proteger de ação difícil de desfazer; guardar um fato não é uma delas — o painel apaga, e o apagar voltou a funcionar. E o gatilho já é explícito: perguntar "guardo isso?" é fricção sobre algo que a pessoa acabou de pedir, além de um turno a mais sobre o orçamento de D6. A **releitura resolve o mesmo problema depois em vez de antes**: se o STT ouviu errado, aparece na hora.

**Só com gatilho explícito** (`lembre que`, `anote que`, `guarde que`, `grave que`, `não esqueça que`). Nada de extrair fato de conversa comum — isso construiria um banco de dado pessoal em silêncio, o oposto do que o `CLAUDE.md` da raiz promete. Enunciado com `?` não dispara: "lembra que eu te falei?" é pergunta, e o Whisper transcreve a interrogação.

**Ordem no resolvedor: fato antes de rotina, e antes de verbo.** Gatilho de rotina casa por trecho — quem ensinou a frase "café" veria "lembre que eu gosto de café" acionar a rotina. E "lembre que eu deixo a luz da sala acesa" é um fato sobre a casa, não um pedido para acender nada.

**Decisão 2 — `media` por padrão, `alta` por assunto, nunca `baixa`.**

A recomendação inicial era "o mais restrito", ou seja `alta` para tudo. **Mudou ao ler o código**: a sensibilidade não controla nada no portão hoje. `AutorizarCompartilhamento` pede autorização para _qualquer_ fato pessoal que vá para a nuvem, classificado como for. Marcar tudo de `alta` não protegeria um bit a mais, e apagaria o único consumidor real da classificação — o destaque do painel que `apps/web/CLAUDE.md` pede. Tudo destacado é nada destacado.

O compromisso restritivo que sobrou é o que importa: **nada entra em `baixa` por omissão**. `baixa` existe para o usuário atribuir olhando o fato; é o degrau que sobreviveria a uma mudança futura em que a sensibilidade passe a liberar saída sem perguntar.

`alta` vem de uma lista curta e explícita — saúde, dinheiro, credenciais e qualquer menção a outra pessoa, exatamente as categorias que `value-objects/sensibilidade.ts` já nomeia. Errar para cima custa um destaque a mais no painel; errar para baixo não abre porta nenhuma, porque o portão continua perguntando. Por isso a lista é curta em vez de esperta.

**Muda.** `FatoDitado` em `intencao.ts`, `classificador-de-sensibilidade.ts`, `fatoDitado` no `ResolvedorDeIntencao`, `guardarFato` no `ProcessarEnunciado`. `RegistrarFatoPessoal` passa a devolver `{ fato, novo }` — responder "guardado" a algo que já estava lá faria o usuário achar que ensinou duas coisas.

---

## D25 — O celular é um microfone, não um segundo agente

**Contexto.** O painel abre no celular pelo Tailscale, em HTTPS. O Jose pediu para chamar o Jarvis por ali também. O aparelho tem microfone; o que ele não tem é palavra de ativação.

**Decisão.** O navegador captura por **botão** — aperta, fala, aperta de novo — e manda PCM 16 bits mono 16kHz em base64 pelo socket que já existe. A API **não transcreve**: repassa ao pipeline de voz pelo canal de comandos, e o `faster-whisper` que já está quente na GPU faz o resto. A resposta segue o caminho de sempre.

**Por quê.**

- **Nada de wake word no navegador.** Seria um segundo modelo, no aparelho de bateria menor, transmitindo áudio por uma VPN o dia inteiro para escutar silêncio. O dedo custa um toque e resolve.
- **Nada de segundo Whisper na API.** Um modelo dentro do Node custaria VRAM ao lado do que já está carregado, e os dois divergiriam na primeira atualização. Uma transcrição só, um comportamento só.
- **Base64 e não quadro binário.** Todo o canal do painel é validado por zod antes de virar comando; um quadro binário passaria por fora dessa porta. O custo é 33% sobre 32KB/s — 43KB/s medidos, irrelevante no túnel.
- **A volta remota roda na thread do laço do microfone**, não na que recebe o comando. O sintetizador e o alto-falante são de dono único; duas threads enfileirando ao mesmo tempo intercalariam duas respostas no mesmo alto-falante. O laço busca o áudio pendente entre dois quadros — 80ms no pior caso.
- **`AudioWorklet`, não `ScriptProcessorNode`.** O lint recusa o obsoleto, e com razão. O módulo vai por blob URL porque o Vite não serve um `.js` solto do `src`.

**Limite conhecido, e é o principal.** A resposta sai pelo **alto-falante da máquina**, não pelo do celular. Para uso na mesma casa isso é o esperado — o agente é da casa. De outro cômodo, você vê a resposta escrita e não a ouve. Devolver o áudio sintetizado pelo socket é construção separada, e cabe na fase 9 (satélites de áudio), que é exatamente esse problema.

**Muda.** `ouvir.trecho` e `ouvir.fim` no `ComandoDoPainelSchema`; `mandarAoPipeline` passa a devolver quantos pipelines alcançou, para o painel saber quando não há ninguém para transcrever; `_turno_remoto` em `voice/principal.py`; `apps/web/src/microfone.ts` e `BotaoDeFalar` no design system.

---

## D26 — O celular ouve e responde; o wake word continua sendo um só

**Contexto.** D25 deixou o celular como microfone de botão, com a resposta saindo no alto-falante da máquina. O Jose pediu as duas metades que faltavam: chamar por "ei jarvis" no telefone, e ouvir a resposta nele.

**Decisão.** O navegador transmite continuamente e o **detector do pipeline** decide se alguém chamou — uma segunda instância do openWakeWord, no mesmo processo. A fala sintetizada volta pelo socket em PCM base64 e toca no navegador. Quando a volta começou no celular, a resposta sai **só** no celular.

**Por quê.**

- **Nenhum wake word dentro do navegador.** Seria `onnxruntime-web` mais três modelos sobre uma bateria de celular, para chegar a um detector pior que o que já existe — o daqui está calibrado nesta voz, com `WAKE_LIMIAR=0.33` medido na fase 1. Transmitir 43KB/s é mais barato que carregar e recalibrar.
- **Segunda instância, e não a mesma.** O openWakeWord guarda estado entre quadros; intercalar dois fluxos de áudio numa instância só misturaria as duas salas. Nasce sob demanda: carregar os três modelos custa cerca de um segundo, e nem toda sessão usa o celular.
- **A resposta não toca nos dois.** Sairia a mesma frase duas vezes, defasada pela viagem. Quem perguntou de lá ouve de lá.
- **`reportar_em_ordem` ao lado de `reportar`.** O caminho normal descarta o aviso mais velho quando a fila enche, e isso é certo para nível de áudio e uso de CPU. Para áudio não: um pedaço perdido no meio não degrada a resposta, corta uma sílaba fora e vira outra palavra. O caminho novo espera vaga, com teto de dois segundos.
- **A saudação vai junto.** Sem retorno sonoro a pessoa repete "ei jarvis" achando que não pegou — foi o que motivou trocar o bipe por uma frase. No celular vale ainda mais: não há nem o LED do microfone da máquina para olhar. Vai o array já sintetizado no boot, e não uma chamada ao sintetizador, porque essa linha roda na thread de comandos.
- **O microfone cala enquanto ele fala.** No modo contínuo o microfone segue aberto durante a resposta, e o que ele capta é a voz do agente a centímetros de distância. Sem calar, a resposta atravessa a palavra de ativação e vira a pergunta seguinte. Calar sem fechar: fechar e reabrir acenderia o indicador de gravação do sistema a cada frase e pediria permissão de novo no iPhone.

**Limites conhecidos, e são do aparelho, não do código.**

1. **A aba tem que ficar em primeiro plano.** O iOS suspende o áudio de aba em segundo plano ou de tela bloqueada, e a escuta morre junto. Não há como contornar isso numa página web — só um app nativo resolveria.
2. **Consumo.** Uns 43KB/s subindo enquanto ligado, mais tela acesa. É modo de uso deliberado, não algo para deixar ligado o dia todo — daí ser um botão que se liga, e não o padrão.

**Muda.** `fala.inicio`/`fala.pedaco`/`fala.fim` e `ouvir.abrir` nos contratos; `confianca` vira opcional em `ouvindo`, porque o toque no botão não tem pontuação de wake word e inventar `1.0` afirmaria uma certeza que ninguém mediu. `voice/audio/remoto.py`, `reportar_em_ordem` no `Cerebro`, `apps/web/src/alto-falante.ts`.

---

## D27 — O satélite é um navegador, e o roteamento é por socket

_Fase 9, decidida em 2026-08-11 depois que o celular virou entrada e saída de áudio._

**Contexto.** O roadmap previa "satélites de áudio em outros cômodos" dependendo de hardware — um Raspberry Pi com microfone e caixa por cômodo, cada um rodando um pedaço do pipeline. Quando D25 e D26 deixaram o navegador capturando e reproduzindo, o hardware deixou de ser o caminho mais curto: qualquer aparelho com navegador e HTTPS já é um satélite completo.

**Decisão.** O satélite é uma aba aberta. Cada painel conectado ganha uma **identidade gerada pelo servidor**, e a fala sintetizada é **endereçada** a ela.

**Por quê.**

- **Roteamento por socket, não por nome.** O nome do cômodo é escolhido por quem instala e pode repetir; endereçar dois aparelhos com a mesma chave é o mesmo que não endereçar. O nome fica para o humano ler no console; quem endereça é o id do socket.
- **Um detector de wake word por satélite.** O openWakeWord guarda estado entre quadros — intercalar o áudio da cozinha com o do quarto na mesma instância faria o "ei" de uma e o "jarvis" da outra virarem uma ativação que ninguém fez. Custa cerca de um segundo de carga e nasce sob demanda.
- **Destino ausente quer dizer "todos".** É o que mantém o caminho antigo vivo sem ramificação: o painel do PC continua recebendo tudo, e nada precisou de um caso especial.
- **A API avisa o pipeline quando um socket fecha.** Sem isso um detector ficaria na memória para um cômodo que não existe mais — vazamento que só aparece depois de um dia ligado. Há um teto de seis satélites como rede embaixo disso, para a aba que fecha sem avisar.
- **O navegador descarta fala endereçada a outro.** Segunda tranca. Se o roteamento errar um dia, o sintoma seria a resposta saindo em dois aparelhos ao mesmo tempo — difícil de atribuir e fácil de confundir com eco.

**Nomear é `?comodo=cozinha`.** Abrir uma vez com o parâmetro basta; o nome fica guardado no aparelho. É a alternativa a uma tela de configuração para um campo que se preenche uma vez na vida do satélite.

**O que isto não resolve.** O limite continua sendo o do aparelho, não do código: no iOS a aba precisa ficar em primeiro plano, porque o sistema suspende o áudio de aba em segundo plano ou tela bloqueada. Para um cômodo com uso de verdade — um tablet velho de parede, sempre aceso — isso funciona. Para um satélite que deva escutar com a tela apagada, aí sim entra hardware dedicado, e aí a decisão é outra.

**Muda.** `destino` em `fala.inicio`/`fala.pedaco`/`fala.fim`; `origem` e `nome` nas ordens de escuta; `ouvir.fechar`; evento `identidade`; o estado do pipeline vira um dicionário por satélite.

---

## D28 — Desligar o computador entra com três travas, ou não entra

_Pedido do Jose em 2026-08-11, logo depois de D20 funcionar._

**Contexto.** D20 abriu a porta para o agente agir no computador sob lista de permissão. Desligar a máquina é a próxima coisa que se pede — e é de outra natureza: abrir o programa errado é irritante, desligar o computador errado apaga o trabalho de alguém.

**Decisão.** Entra, com três travas que não são negociáveis nem opcionais.

1. **Desligada por padrão.** Sem `DESLIGAR_PERMITIDO=true` no `.env`, o agente recusa. Mesmo ato deliberado fora da aplicação que D20 exige, e pelo mesmo motivo.
2. **Confirmação num segundo turno, que expira em 45 segundos.** O invariante 3 de `Sessao` já dizia: "comandos destrutivos nunca herdam confirmação de turno anterior". Aqui a confirmação **é** o turno seguinte, e "confirmar" dito sobre outro assunto não desliga nada — o caso de uso checa se havia pedido pendente.
3. **Vinte segundos de contagem, com cancelamento falado.** Uma trava que só existe antes do comando não protege de quem confirmou por engano. O tempo também é o que o agente leva para dizer que vai desligar — que é como o usuário fica sabendo que ainda dá para voltar atrás.

**Por quê o casamento é exato aqui, e tolerante nos aplicativos.**

D20 ganhou tolerância a uma letra por palavra depois de três pedidos perdidos por "bloco de nota". Aqui não. Lá, errar por uma letra custava um pedido perdido; aqui, **acertar por uma letra a mais custaria a máquina desligando sozinha**. Os dois erros não têm o mesmo preço, então não merecem o mesmo critério.

Pelo mesmo raciocínio, o verbo sozinho não vale: "desligue" é ordem de apagar luz, e a expressão precisa nomear o alvo.

**Muda.** `DesligamentoPedido` em `intencao.ts`, `desligar`/`cancelarDesligamento`/`podeDesligar` na port, `DESLIGAR_PERMITIDO` no ambiente, e a janela de confirmação no `ProcessarEnunciado`.

---

## D29 — Fechar sem salvar é uma pergunta, e toda pergunta precisa de saída

_Achado no uso real em 2026-08-12._

**Contexto.** D20 já cuidava para o agente não mentir sobre fechar: `taskkill` educado, confere se o processo sumiu, e relata `ProgramaEsperandoSalvar` quando o programa fica na tela perguntando sobre o texto não salvo. O relato estava certo. O que não existia era **o que fazer depois dele**.

No uso real isso travou a conversa inteira, e por três defeitos encadeados:

1. "Fechar sem salvar" não resolvia como intenção nenhuma e caía em `Conversa`.
2. O ditado continuava ligado — a caixa de diálogo tinha roubado o foco, então a frase foi digitada **dentro dela**, onde o campo em foco é o nome do arquivo. A frase dita para resolver o impasse virou nome de arquivo.
3. Chegando como conversa, o modelo anunciou um fechamento que não aconteceu.

**Decisão.** O impasse vira estado explícito, com as duas saídas faladas.

- `DescartePedido` é intenção própria: "sem salvar" descarta, "deixe aberto" desiste.
- O pendente vive no caso de uso e **expira em 45 segundos**, como a confirmação de D28 — o diálogo de dez minutos atrás já foi resolvido no mouse.
- `fecharDescartando` é método separado na port, não um booleano em `fechar`. Ele apaga trabalho, e um parâmetro esconderia isso na assinatura de quem chama.
- **O ditado morre quando o diálogo aparece.** Digitar às cegas numa janela que não é a esperada é o risco inteiro que `digitar` existe para não correr.

**Por quê o descarte é lido antes da desistência.** As negações contêm as afirmações: "não salve" tem "salve" dentro. Lendo na outra ordem, quem mandava descartar era entendido como querendo guardar.

**Muda.** `DescartePedido` em `intencao.ts`, `fecharDescartando` na port e no adapter, e o pendente de fechamento no `ProcessarEnunciado`.

---

## D30 — Ensinar rotina por voz exige o verbo de ensinar

_Pedido do Jose em 2026-08-12._

**Contexto.** Rotinas existiam desde a fase 7, mas só nasciam no painel. Criar por voz era o passo natural — e esbarra num problema que nenhuma outra intenção tem: **a frase ensinada carrega um comando dentro**.

"Quando eu disser cinema, apague a luz da sala" tem "apague a luz da sala" ali. Sem marcador, o resolvedor acha o verbo de ação e **apaga a luz na hora**, em vez de guardar a rotina.

**Decisão.** Dois marcadores, os dois obrigatórios: um verbo de ensinar (`ensine`, `aprenda`, `decore`) e o abridor de gatilho (`quando eu disser`). É o mesmo raciocínio do gatilho explícito de fato pessoal (D24): o que o agente guarda, ele guarda porque foi mandado.

- O ensino é resolvido **antes de tudo o mais** — qualquer regra que interceptasse antes executaria o comando embutido.
- Ensino começado e não terminado vira **erro falado**, nunca conversa. O verbo já declarou a intenção; cair no LLM faria o modelo dizer "aprendi, senhor" sem nada ter sido guardado.
- O gatilho é recusado se **já significar outra coisa**. Uma rotina com gatilho "apague a luz" nasceria morta: o resolvedor acha o verbo antes de chegar às rotinas, e o usuário passaria a semana achando que ela funciona.
- A rotina guarda o **efeito resolvido**, não a frase. Renomear a lâmpada no painel não pode calar uma rotina que já funcionava, e reinterpretar texto a cada disparo é uma chance nova de errar de alvo por dia.

**Muda.** `RotinaEnsinada` e `EfeitoEnsinado` em `intencao.ts`, o reconhecimento no `ResolvedorDeIntencao`, `ensinarRotina` no `ProcessarEnunciado`, e a transmissão da lista na rota de conversa — para a rotina ensinada falando aparecer no painel sem recarregar.

---

## D31 — Capacidade é código; vocabulário e parâmetro se aprendem

_Pedido do Jose em 2026-08-12, depois de pedir Spotify e YouTube._

**Contexto.** As nove fases estão fechadas. O pedido que abriu esta decisão foi outro tipo de coisa: _"não quero ficar pedindo para ele aprender essas coisas mais por aqui; quero que ele tenha esse tipo de inteligência autônoma quando eu pedir"_.

O incômodo é legítimo e o diagnóstico é preciso. Hoje, cada coisa nova exige editar código ou `.env`: um programa novo é uma linha em `PROGRAMAS_PERMITIDOS`, e uma frase nova é um item numa lista do `ResolvedorDeIntencao`. O agente não aprende — ele é reconfigurado.

**O que trava não é o que parece.** A leitura natural é que a lista de permissão de D20 é o obstáculo. Não é. O obstáculo é o projeto **misturar duas coisas de naturezas diferentes**:

|                             | O que é                                                   | Aprende?        |
| --------------------------- | --------------------------------------------------------- | --------------- |
| **Capacidade**              | _saber_ tocar no Spotify, abrir URL, acender luz          | Não — é adapter |
| **Vocabulário e parâmetro** | _quais palavras_ disparam, _qual_ música, _qual_ programa | **Sim**         |

Ninguém precisa que o agente aprenda a programar o Spotify. Precisa que, **tendo** a capacidade, ele descubra sozinho que "toca Grande é o Senhor do Ademar de Campos" significa `spotify.tocar(busca)`. Isso é seguro, e é justamente o que um modelo de linguagem faz bem.

**Decisão.** Separar as duas, e deixar a segunda ser aprendida.

1. **Capacidades formam um conjunto registrado, cada uma um adapter atrás de uma port.** Abrir programa, abrir URL, tocar no Spotify, agir num dispositivo. Crescer esse conjunto continua sendo escrever código — deliberadamente.

2. **O LLM ganha um segundo passe, e só ele.** Quando as regras não reconhecem nada, o modelo local recebe a lista de capacidades e devolve **JSON validado por zod**: nome da capacidade e parâmetros tipados. Não validou, ou nomeou capacidade que não existe? Vira conversa. O modelo **preenche formulário; não emite comando**.

3. **Programa se aprende falando.** "Aprenda a abrir o Spotify" procura o executável, confirma em voz alta e grava no SQLite. `PROGRAMAS_PERMITIDOS` deixa de ser a única fonte e passa a ser a semente.

4. **A resposta continua vindo de quem executou.** Nada aqui afrouxa isso. O LLM propõe; o domínio executa e relata. É o que impede o "tocando, senhor" sem música — a mesma mentira de D20, agora mais convincente, porque música é fácil de imaginar tocando.

**O que não muda, e não está em negociação.**

Não existe caminho `texto → shell`. O wake word deste projeto tem falso positivo **medido** e o STT confunde palavras — transcrições reais saíram como "E já..." e "Ei, Javis!". Um interpretador que aceitasse comando arbitrário transformaria cada ruído numa chance de execução, e nenhum LLM no meio conserta isso: ele **aumenta** a superfície, porque passa a ser mais uma coisa que pode ser convencida.

A diferença entre o que sai e o que fica é essa: sai a rigidez de precisar de um humano para cada frase nova; fica a barreira de o conjunto de ações possíveis ser finito, conhecido e escrito em TypeScript.

**Por que o formulário é seguro e o comando não.** Um parâmetro cai numa variável tipada e validada — o pior caso de "toque `rm -rf /`" é buscar uma música com esse nome. Um comando cai num interpretador, e o pior caso é o interpretador fazer o que foi pedido. É a mesma razão de `digitar` passar o texto por variável de ambiente em vez de concatená-lo no script.

**Os cinco passos.**

| #   | Passo                              | Destrava                           |
| --- | ---------------------------------- | ---------------------------------- |
| 1   | Abrir URL no navegador             | YouTube, e qualquer site           |
| 2   | Aprender programa por voz          | fim do `.env` para cada programa   |
| 3   | Interpretador de capacidades (LLM) | fala livre vira ação parametrizada |
| 4   | Spotify Web API                    | tocar de verdade (Premium + OAuth) |
| 5   | Rotina que combina capacidades     | "quando eu disser louvor, toque X" |

O passo 3 é o coração; os passos 1, 2 e 4 existem para dar a ele o que oferecer. O passo 5 junta isto com D30.

**Riscos novos.**

| Risco                                   | Mitigação                                                                |
| --------------------------------------- | ------------------------------------------------------------------------ |
| LLM inventa capacidade que não existe   | zod valida contra o registro; o que não casa vira conversa               |
| URL arbitrária dita por engano          | busca vai por endpoint conhecido, não por URL livre                      |
| Programa aprendido por falso positivo   | confirmação falada antes de gravar, e o painel lista o que foi aprendido |
| Credencial do Spotify no repositório    | `.env`, como a chave da Tuya; nunca em código nem em Git                 |
| Segundo passe estourar a latência de D6 | só roda quando as regras falham, e o caminho determinístico não muda     |

**Muda.** Uma port `Capacidade` com registro, `InterpretadorDeCapacidades` na infraestrutura de LLM, repositório de aplicativos aprendidos em SQLite, adapters de navegador e Spotify, e a `Rotina` passando a carregar capacidade além de `AcaoDaRotina`.

---

## Roadmap revisado

> ⚠️ **Registro histórico — não é o roadmap vigente.** Esta tabela é de
> 2026-08-06 e foi superada pelo reordenamento que levou o cérebro (Ollama) e
> a voz (Piper) para antes do domínio, com a casa passando para o fim por ser
> folha. **O roadmap canônico é o do `CLAUDE.md` da raiz.** A tabela fica aqui
> porque as decisões D1–D19 citam estes números e reescrevê-los apagaria o
> contexto em que foram tomadas.

Mudanças em **negrito**.

| Fase | Entrega                                                                                                              | Depende de |
| ---- | -------------------------------------------------------------------------------------------------------------------- | ---------- |
| 0    | Scaffold, CI, lint, teste de arquitetura, **bind local + token (D5)**, **tokens de design (MASTER.md)**              | —          |
| 1    | Wake word → STT → texto no console, **+ medição de falso positivo (D18)**                                            | —          |
| 2    | Home Assistant + LocalTuya: **conectividade verificada, sem linguagem natural (D3)**                                 | 1          |
| 3    | Domínio e orquestrador: intenções, dispositivos, **`Interacao` (D2)** — **`Rotina` sai**                             | 2          |
| 4    | TTS com voz genérica + persona Jarvis, **+ TTS no orçamento de latência (D6)**                                       | 3          |
| 5    | Memória pessoal + `RoteadorDeModelo` **(D7)** + `AutorizadorDeCompartilhamento`, **nuvem desligada por padrão (D1)** | 3          |
| 6    | Painel: **timeline, dispositivos, memória, rotinas, diagnóstico (D8, D9)** — liga a nuvem                            | 5          |
| 7    | Voz privada, **com gate de latência (D6)**                                                                           | 4          |
| 8    | Satélites de áudio                                                                                                   | 4          |

Os "porquês" de sequenciamento de `planejamento.md:126-130` continuam valendo. Nenhuma fase mudou de lugar; três mudaram de conteúdo.

---

## Fechamento

Estas decisões ainda **não** foram aplicadas ao `CLAUDE.md` nem ao `planejamento.md`. Elas mudam a tabela de latência, a de roadmap, a de riscos, a lista de stack e o vocabulário de domínio — reescrita dos seus documentos canônicos, que é sua chamada, não minha.

Discorde do que quiser: cada decisão está isolada e nenhuma depende das outras, exceto D9, que precisa de D2.
