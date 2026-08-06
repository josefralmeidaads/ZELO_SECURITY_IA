# Verificação cruzada — CLAUDE.md × planejamento.md × ui-referencia.md

Auditoria de coerência entre os três documentos de arquitetura. 2026-08-06.

Método: cada requisito de um documento foi confrontado com o roadmap, com o vocabulário de domínio e com os componentes de UI dos outros dois. O que está aqui são **contradições internas, lacunas de requisito e riscos não listados** — não sugestões de estilo.

Legenda: 🔴 bloqueante (impede implementar como está escrito) · 🟠 alto · 🟡 médio · ⚪ menor.

---

## 🔴 V1 — A fase 5 exige uma tela que só existe na fase 6

| Fonte                 | Diz                                                                                 |
| --------------------- | ----------------------------------------------------------------------------------- |
| `CLAUDE.md:112`       | Fase 5 = "Memória pessoal + roteamento local/nuvem **com autorização**"             |
| `CLAUDE.md:113`       | Fase 6 = painel web (depende de 5)                                                  |
| `CLAUDE.md:71`        | "O agente pergunta antes, **mostra o que vai enviar e para onde**"                  |
| `planejamento.md:83`  | "Perguntar no momento, **com o conteúdo à vista**"                                  |
| `ui-referencia.md:80` | O diálogo de autorização "mostra **o conteúdo exato** que será enviado e o destino" |

A autorização entra em operação na fase 5. Mas "mostrar o conteúdo exato" e "à vista" são requisitos **visuais**, e a única superfície visual do projeto chega na fase 6.

Consentimento por voz não resolve: ler um payload de contexto em voz alta é inviável, e o usuário não consegue auditar por áudio o que está autorizando. Ou seja, **a fase 5, como especificada, não é implementável antes da fase 6.**

Três saídas, e a escolha é sua:

1. **Antecipar o diálogo de autorização para a fase 5** como superfície mínima (uma janela, sem o painel completo). Mantém a garantia e não arrasta o resto do painel.
2. **Inverter 5 e 6.** Contraria a justificativa de `planejamento.md:128` ("o painel vem depois da memória porque a tela de memória é uma das mais importantes"), mas é coerente.
3. **Fase 5 sem nuvem.** Entrega memória pessoal e roteamento, com a rota de nuvem desligada por padrão até a fase 6 existir. É a mais segura e a mais barata.

> Recomendo a 3, com a 1 como plano B se a nuvem virar necessidade antes do painel.

---

## 🔴 V2 — A tela mais importante do painel não tem entidade de domínio

`ui-referencia.md:41` chama a linha do tempo de interação de "a mais importante", e `:46` define a cadeia que ela mostra:

```
áudio → transcrição → intenção resolvida → comando → resultado
```

com latência por etapa (`:51`) e registro de saída para a nuvem (`:53`).

O vocabulário de domínio em `CLAUDE.md:97` é: `Comando`, `Intencao`, `Dispositivo`, `Rotina`, `Sessao`, `Enunciado`, `FatoPessoal`.

**Não existe termo para a cadeia inteira.** `Enunciado` cobre a fala, `Intencao` cobre a interpretação, `Comando` cobre a ação — mas nada agrega os três com seus tempos e seu desfecho. Sem esse agregado, a tela principal não tem o que ler, e a captura de latência por etapa vira instrumentação improvisada na infraestrutura — exatamente onde `CLAUDE.md:81` proíbe que a decisão de domínio caia.

**Isso é trabalho de fase 3, não de fase 6.** Se passar batido, a fase 6 encontra os dados espalhados em logs e a tela nasce mentirosa.

→ Falta um agregado (`Interacao`, ou `Traco`) com: `Enunciado`, `Intencao` resolvida, `Comando` emitido, resultado, marcação de tempo por etapa, e a lista de saídas para a nuvem com veredito de autorização.

---

## 🔴 V3 — O roadmap força na fase 2 exatamente o que o planejamento condena

`planejamento.md:35-39` é categórico:

> "Concentrar essa decisão no `ResolvedorDeIntencao` (domínio) a torna testável, ajustável e consistente — **em vez de espalhada em `if`s dentro do adapter**."

Mas o roadmap (`CLAUDE.md:109-110`) coloca:

- Fase 2 = "Home Assistant + Tuya; **acender/apagar luz por comando**"
- Fase 3 = "Domínio e orquestrador: **intenções**, dispositivos, rotinas"

Interpretar "acende a luz da sala" na fase 2, sem `ResolvedorDeIntencao`, só é possível com `if`s no adapter. A fase 3 depois os joga fora. É retrabalho previsto no próprio documento que alerta contra ele — e `CLAUDE.md:123` diz "pular fases gera retrabalho", mas aqui o retrabalho vem de **seguir** a ordem.

→ Duas saídas: (a) a fase 2 entrega apenas **conectividade verificada** (ligar/desligar por chamada direta, sem linguagem natural), deixando toda interpretação para a 3; ou (b) trocar a ordem de 2 e 3. A opção (a) preserva o valor de validar LocalTuya cedo e não cria código descartável.

---

## 🟠 V4 — "Esquecer" e "registrar" se contradizem

| Fonte                 | Diz                                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `ui-referencia.md:63` | A tela de memória precisa de "ação de esquecer, **direta e sem fricção**"                                             |
| `ui-referencia.md:53` | A timeline "registra toda saída de dado pessoal para a nuvem: **o que foi enviado**, para onde, autorizado ou negado" |
| `planejamento.md:138` | Mitigação do risco alto: "**registro no histórico**"                                                                  |

Registrar "o que foi enviado" significa **persistir o payload, que contém o fato pessoal**. O histórico vira um segundo depósito de dado pessoal — e esquecer um fato na tela de memória não apaga suas cópias no log.

Consequências não tratadas em nenhum documento:

- Não há política de retenção do histórico.
- Não há propagação do "esquecer" para os registros.
- Um log que guarda payloads é o arquivo mais sensível do projeto, e nada diz que ele fica fora do Git.

→ Decidir: o registro guarda o **payload integral**, um **hash + resumo**, ou payload com expiração curta? E "esquecer" apaga em cascata ou apenas marca?

---

## 🟠 V5 — O painel não tem autenticação, e vai ficar exposto na rede

`planejamento.md:14` diz "sem multi-tenancy, **sem autenticação complexa**". "Sem autenticação complexa" não é "sem autenticação" — mas nenhum documento define qual é a simples.

Enquanto isso, `ui-referencia.md:95` fecha com: "o painel será aberto **no celular também**". Celular não acessa `localhost` do PC; acessa pela LAN. Ou seja, o painel — que expõe **a lista de fatos pessoais, o histórico de conversas e o controle dos dispositivos da casa** — passa a responder na rede local.

Qualquer coisa na LAN alcança isso: convidado no Wi-Fi, TV, o próprio ecossistema Tuya.

Risco de gravidade alta, ausente da tabela de riscos de `planejamento.md:136`.

→ Mínimo viável: token único no `.env` + bind explícito de interface, ou acesso só por VPN/Tailscale. Precisa entrar na fase 0, porque depois vira retrofit.

---

## 🟠 V6 — O TTS não tem orçamento de latência, e a fase 7 escolhe o engine mais lento

A tabela de `planejamento.md:97-102`:

| Etapa                     | Alvo     |
| ------------------------- | -------- |
| Wake word → captura       | < 200ms  |
| Fim da fala → transcrição | < 800ms  |
| LLM → primeira palavra    | < 1,5s   |
| **Total percebido**       | **< 3s** |

Soma das etapas listadas: **2,5s**. Sobram 500ms para resolução de intenção, chamada ao Home Assistant **e síntese de voz até a primeira amostra de áudio**. A síntese não aparece na tabela.

Agrava: `CLAUDE.md:39` lista "Piper/XTTS" e a fase 7 é a clonagem com XTTS-v2 (`planejamento.md:67`). Piper é rápido; XTTS-v2 é significativamente mais pesado. O mesmo documento que declara latência como requisito não-funcional principal (`:95`) e manda "preferir modelo menor e rápido" (`:108`) escolhe, na fase 7, o caminho mais lento — sem orçar o custo.

→ Adicionar linha "TTS → primeira amostra" na tabela de alvos e medir XTTS **antes** de a fase 7 começar. Se estourar, o adapter plugável já resolve: voz privada em respostas longas assíncronas, Piper no caminho crítico.

---

## 🟠 V7 — O roteamento local/nuvem não tem dono nem critério

`CLAUDE.md:70` e `planejamento.md:79` definem a mesma regra: a nuvem entra "quando a tarefa exige capacidade que o modelo local não entrega".

Não há definição de **como** essa exigência é detectada, nem componente nomeado para decidir. O projeto nomeia com precisão o `AutorizadorDeCompartilhamento` (consentimento) e o `ResolvedorDeIntencao` (desambiguação), mas o roteador de modelo — que é uma decisão de domínio com consequência de privacidade — não existe no vocabulário.

→ Falta um `RoteadorDeModelo` no domínio, com critério explícito e testável. Sem ele, a regra vira `if` na infraestrutura, repetindo o problema que `planejamento.md:35` já diagnosticou para intenções.

---

## 🟡 V8 — A fase 6 e o ui-referencia listam telas diferentes

| `CLAUDE.md:113` (fase 6) | `ui-referencia.md:39-72`       |
| ------------------------ | ------------------------------ |
| histórico                | 1. Linha do tempo de interação |
| dispositivos             | 2. Dispositivos                |
| memória                  | 3. Memória pessoal             |
| configuração             | 4. Rotinas                     |
| —                        | 5. Diagnóstico                 |

**Rotinas** e **Diagnóstico** não têm fase atribuída. **Configuração** não está especificada em lugar nenhum — e é onde naturalmente moraria a escolha de voz, que é justamente o que `CLAUDE.md:87` manda vir de variável de ambiente e nunca de edição manual. Se "configuração" permitir trocar a voz pela UI, contradiz a salvaguarda.

→ Alinhar a entrega da fase 6 com as 5 telas, e decidir explicitamente se a tela de configuração **exibe** a voz ativa (correto) ou **troca** (contradiz `CLAUDE.md:87`).

---

## 🟡 V9 — Rotinas ficam três fases sem interface

`CLAUDE.md:110` põe `Rotina` no domínio na fase 3. `ui-referencia.md:68` diz que rotinas são "o que voz faz mal e tela faz bem — vale investir aqui". A tela chega na fase 6.

Entre a 3 e a 6 não há como criar uma rotina, exceto editando dado à mão. Não é bloqueante, mas explica por que o domínio de `Rotina` ficará sem uso real — e portanto sem validação — por três fases.

→ Considerar adiar `Rotina` da fase 3 para junto da fase 6, e usar o espaço da fase 3 para o agregado de interação da **V2**, que tem consumidor imediato.

---

## 🟡 V10 — A mitigação da fadiga de consentimento pode não funcionar

`planejamento.md:87`:

> "Perguntar a cada chamada de nuvem gera fadiga de consentimento... **Chamada sem fato pessoal no contexto passa direto.**"

A mitigação depende de existirem muitas chamadas **sem** fato pessoal. Mas o produto é descrito como "agente que te conhece" (`:77`), e a memória é injetada no contexto para tornar a resposta útil (`:79`). Se a recuperação de memória for generosa, quase todo enunciado carrega algum fato — e o portão dispara sempre, restaurando exatamente a fadiga que se queria evitar.

→ A mitigação real não é "só quando há fato pessoal", é **quão seletiva é a recuperação de memória**. Vale definir um limiar e medi-lo na fase 5.

---

## 🟡 V11 a V13 — Decisões em aberto

| #   | Ponto                                                                                                                                                                                                                                                   | Onde           |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| V11 | "SQLite (local) **ou** PostgreSQL" — não decidido. Afeta o modelo do histórico da timeline e a política de retenção da V4.                                                                                                                              | `CLAUDE.md:42` |
| V12 | WebSocket é requisito (`ui-referencia.md:49`) mas não aparece na stack. Fastify precisa de plugin.                                                                                                                                                      | `CLAUDE.md:37` |
| V13 | O repositório será público? `planejamento.md:71` cita "repositório, portfólio" entre os materiais públicos, e `CLAUDE.md:26` diz que não é produto para distribuição. Nunca declarado. Muda o peso do `.gitignore` e de qualquer fixture com dado real. | ambos          |

---

## ⚪ V14 a V19 — Menores

| #   | Ponto                                                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| V14 | Âmbar é acento de marca (`ui-referencia.md:35`) e cor convencional de aviso — colide com "cor comunica estado" (`:19`). **Já resolvido** no `MASTER.md`: âmbar = atenção do agente, aviso = laranja.                                                                                                                                             |
| V15 | `Sessao` existe no domínio (`CLAUDE.md:97`) e `planejamento.md:83` proíbe consentimento por sessão. A entidade convida ao erro que o documento condena — vale um comentário explícito na classe.                                                                                                                                                 |
| V16 | `planejamento.md:151` prevê reaproveitar o `packages/config` do PANC Vision. Origem não mapeada; é dependência externa de fato.                                                                                                                                                                                                                  |
| V17 | Falso positivo do wake word tem mitigação de sensibilidade (`:140`), mas não há requisito de **desfazer** a ação executada. Trivial com luzes, não com fechadura ou tomada.                                                                                                                                                                      |
| V18 | "Investir em mic com array antes de trocar modelo de STT" (`:145`) é mitigação sem gate: nada valida o hardware antes da fase 1.                                                                                                                                                                                                                 |
| V19 | `CLAUDE.md:15-16` aponta `docs/planejamento.md` e `docs/ui-referencia.md`; os arquivos estão na raiz. Os 6 `CLAUDE.md` de subpasta (`:9-14`) não existem — e é neles que `:75` e `:89` delegam as regras de dado pessoal e de voz. O repositório também ainda não é Git, apesar de `planejamento.md:139` exigir `.gitignore` "desde o commit 1". |

---

## Resumo

Os três documentos são coerentes no **porquê** — a argumentação de `planejamento.md` sustenta as regras de `CLAUDE.md`, e o `ui-referencia.md` deriva a UI das mesmas prioridades. As rachaduras estão todas no **quando**:

- o consentimento precisa de tela antes de a tela existir (**V1**);
- a tela principal precisa de um agregado que ninguém modelou (**V2**);
- a fase 2 produz código que a fase 3 descarta (**V3**).

E há dois requisitos que atravessaram os três documentos sem virar linha em lugar nenhum: **retenção do histórico que contém dado pessoal** (V4) e **quem pode abrir o painel** (V5).

Nenhum deles é caro de resolver agora. Todos ficam caros depois da fase 3.
