# ZELO_SECURITY_IA — Planejamento

Agente pessoal de voz, local, com personalidade de mordomo britânico. Conhece o usuário e controla os dispositivos da casa.

Este documento guarda o **porquê** das decisões. As regras operacionais ficam nos `CLAUDE.md` de cada pasta.

---

## 1. Premissas

| Premissa                              | Consequência                                                                                                      |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Roda local na RTX 5070                | Sem custo recorrente, sem dependência de internet, privacidade por padrão                                         |
| Uso doméstico, um usuário             | Sem multi-tenancy, sem autenticação complexa                                                                      |
| Luzes Tuya já existem, hoje via Alexa | Home Assistant como abstração; Alexa pode conviver                                                                |
| Deve suportar outros equipamentos     | O domínio fala com dispositivos genéricos, não com Tuya                                                           |
| Voz privada só em casa                | Adapter plugável, voz pública como padrão                                                                         |
| Guarda informações pessoais           | Memória persistente + portão de consentimento para a nuvem                                                        |
| Windows como máquina principal        | WSL2 para o stack Python                                                                                          |
| Microfone do fone, no PC              | Alta relação sinal-ruído; **sem eco acústico** — o agente não escuta a si mesmo e não dispara o próprio wake word |
| Painel operado só no PC               | API faz bind em `127.0.0.1`; sem token, sem LAN, sem trabalho responsivo para celular                             |
| Agente responde em português          | Piper `pt_BR-faber-medium`; a personalidade britânica vive no prompt, não no timbre                               |

---

## 2. Por que essa arquitetura

### Por que Home Assistant no meio

Falar direto com a API Tuya seria mais simples hoje e um problema amanhã. O HA já resolve descoberta, estado, reconexão e — principalmente — outras marcas. Quando entrar um sensor ou uma tomada de outro fabricante, o domínio não muda: só a configuração do HA.

### Por que LocalTuya em vez da nuvem Tuya

Latência e independência. Um comando que sai do seu PC, sobe para a nuvem e volta para uma lâmpada a três metros leva de 300ms a 2s, e falha quando a internet cai. Local resolve em dezenas de milissegundos.

O custo é obter `device_id` e `local_key` de cada dispositivo — trabalho único.

### Por que o domínio decide e o adapter não

Numa casa com várias luzes, o erro mais comum não é técnico: é executar no alvo errado. "Apaga a luz" com três luzes acesas é ambíguo, e adivinhar erra metade das vezes.

Concentrar essa decisão no `ResolvedorDeIntencao` (domínio) a torna testável, ajustável e consistente — em vez de espalhada em `if`s dentro do adapter.

### Por que a voz é um adapter plugável

Duas razões, e a segunda é a que importa:

1. Permite trocar de engine TTS sem tocar no resto
2. **Impede a voz privada de vazar.** Com a escolha vindo de variável de ambiente e a voz pública como padrão, gravar uma demo com a voz errada exige ato deliberado, não esquecimento.

O padrão inverso — voz privada como default, trocando na hora de gravar — falha na primeira distração.

---

## 3. Voz: personalidade vs. timbre

A sensação de "Zelo" vem majoritariamente da **personalidade**, não do timbre:

- tratamento formal e constante ("senhor")
- respostas curtas, sem preâmbulo
- ironia leve, nunca obstrutiva
- relatórios de status proativos e objetivos

Tudo isso é prompt, não áudio. **Teste a persona com voz genérica antes de investir na clonagem** — é comum descobrir que já está satisfeito nesse ponto, e a clonagem vira refinamento em vez de pré-requisito.

### Material de treino

A clonagem parte de áudio que você possui legalmente. Este projeto não inclui, e não deve incluir, scripts para contornar proteção de mídia ou obter material de fontes não autorizadas.

Tendo o áudio, o gargalo é **qualidade, não quantidade**. XTTS-v2 clona com 3–10 minutos de fala limpa; áudio de filme exige separação de trilha (Demucs/UVR), segmentação por locutor (pyannote) e descarte agressivo de trechos com música residual, reverb ou fala sobreposta. Dez minutos sujos rendem pior que três minutos limpos.

### Uso privado vs. exposição

Voz privada apenas em casa; voz genérica em qualquer material público — demo, vídeo, repositório, portfólio. Os pesos e o áudio de treino ficam fora do Git desde o primeiro commit, porque histórico do Git não esquece.

---

## 4. Memória pessoal e a fronteira da nuvem

O que separa "assistente que executa comandos" de "agente que te conhece" é memória persistente: rotina, preferências, projetos em andamento, contexto que sobrevive entre conversas.

Isso cria uma fronteira. O LLM local (Ollama) mantém tudo dentro de casa. Mas quando a tarefa exigir capacidade que o modelo local não entrega, a nuvem entra — e junto com o enunciado vai o contexto pessoal que torna a resposta útil.

**A decisão tomada:** compartilhar é permitido, mas nunca silencioso. O agente pergunta antes, mostra o que vai enviar e para onde, e a autorização vale para aquela requisição.

**Por que pontual e não por sessão:** consentimento amplo dado uma vez vira consentimento esquecido. Perguntar no momento, com o conteúdo à vista, é o que mantém a decisão real.

**Por que negar não pode quebrar a conversa:** se recusar a nuvem deixasse o agente mudo, a autorização viraria formalidade — você aceitaria sempre. Respondendo com o modelo local, ainda que pior, a escolha continua tendo duas saídas viáveis.

**Por que só quando há dado pessoal:** perguntar a cada chamada de nuvem gera fadiga de consentimento, e você para de ler. Chamada sem fato pessoal no contexto passa direto.

Consequência de arquitetura: **um único portão**. Todo caminho que envia dado pessoal para fora passa pelo `AutorizadorDeCompartilhamento`. Adapter novo de LLM não abre rota nova.

---

## 5. Latência é o requisito não-funcional principal

Num agente de voz, latência pesa mais que qualidade de resposta. Um que responde em 5 segundos com resposta ótima é pior que um que responde em 1,5s com resposta boa — porque o usuário desiste de falar com ele.

| Etapa                      | Alvo        |
| -------------------------- | ----------- |
| Wake word → captura        | < 200ms     |
| Fim da fala → transcrição  | < 800ms     |
| Resolução de intenção      | < 100ms     |
| LLM → primeira palavra     | < 1,5s      |
| **TTS → primeira amostra** | **< 300ms** |
| **Total percebido**        | **< 2,9s**  |

A **execução no dispositivo fica fora do caminho crítico**: o agente começa a falar antes de a luz responder, e corrige em seguida se falhar.

A tabela anterior somava 2,5s de um alvo de 3s **sem incluir a síntese** — o orçamento estava estourado no papel. Daí a linha do TTS e o gate da fase 8: medir XTTS-v2 na RTX 5070 antes de começar. Se não entregar a primeira amostra em 300ms, a voz privada não entra no caminho crítico — fica para respostas longas, com Piper respondendo o resto. O alvo é o requisito; o engine é meio.

Implicações práticas:

- modelos ficam **carregados em memória**, nunca sob demanda
- VAD corta silêncio antes do STT
- streaming de resposta do LLM para o TTS começar a falar antes de a resposta terminar
- prefira modelo menor e rápido a modelo grande e lento

---

## 6. Roadmap e sequenciamento

Reordenado — decisões em `docs/decisoes.md`. A prioridade passou a ser **ver o agente conversando antes de integrar a casa**.

| Fase | Entrega                                                                 | Depende de |
| ---- | ----------------------------------------------------------------------- | ---------- |
| 0    | Scaffold, CI, lint, teste de arquitetura, bind local, tokens de design  | —          |
| 1    | **Ouvido** — wake word `hey_jarvis` → faster-whisper → texto no console | 0          |
| 2    | **Cérebro** — Ollama + persona Zelo, texto→texto, streaming             | 1          |
| 3    | **Voz** — Piper, streaming LLM→TTS. _O agente conversa._                | 2          |
| 4    | **Domínio** — `Interacao`, intenções, controlador de dispositivo falso  | 3          |
| 5    | **Painel** — timeline, escuta, badge de voz, diagnóstico                | 4          |
| 6    | **Memória** — fatos, `SeletorDeModelo`, autorização + telas             | 5          |
| 7    | **Casa** — Home Assistant + LocalTuya; troca o falso pelo real. Rotinas | 4          |
| 8    | Voz privada como adapter alternativo                                    | 3          |
| 9    | Satélites de áudio em outros cômodos                                    | 3          |

**Por que a voz privada vem depois da genérica:** ter a voz genérica funcionando primeiro garante que o sistema nunca dependa da voz privada para operar. Invertendo a ordem, a voz privada viraria caminho padrão por inércia.

**Por que a casa saiu do meio do caminho:** a entrega antiga da fase 2 — "acender/apagar **por comando**" — exigia interpretar linguagem natural sem `ResolvedorDeIntencao`, o que só é possível com `if`s no adapter. É o retrabalho que a §2 deste documento condena, chegando por _seguir_ a ordem. Reduzida a "conectividade verificada", a integração vira folha do grafo: nada depende dela, e ela pode ir para onde for mais útil.

**Por que o painel vem antes da memória agora:** a autorização de nuvem exige mostrar o payload à vista, e isso precisa de tela. Com o painel antes, o diálogo de autorização existe quando a nuvem for ligada. A **tela** de memória continua nascendo junto com a memória, na fase 6 — o argumento original está preservado.

**Por que a fase 3 fecha o loop de voz:** latência é o requisito dominante. Voz → Ollama → voz mede o orçamento de 2,9s inteiro antes de existir uma linha de domínio.

**Por que satélites ficam por último:** resolver captura multi-cômodo antes do pipeline funcionar é otimização prematura. O microfone do fone basta até a fase 9 — e fone fechado ainda elimina o eco acústico, que com caixa de som faria o agente disparar o próprio wake word.

---

## 7. Riscos

| Risco                                           | Impacto            | Mitigação                                                                       |
| ----------------------------------------------- | ------------------ | ------------------------------------------------------------------------------- |
| Dado pessoal indo para nuvem sem consentimento  | **Alto**           | Portão único; autorização pontual; registro no histórico                        |
| Voz privada vazar em material público           | **Alto**           | Adapter plugável, voz pública como padrão, `.gitignore` desde o commit 1        |
| Falsos positivos do wake word                   | Alto no uso diário | Ajuste de sensibilidade; palavra menos comum se necessário                      |
| Fadiga de consentimento (aceitar sem ler)       | Médio              | Perguntar só quando há fato pessoal envolvido                                   |
| Comando executado no alvo errado                | Médio-alto         | Desambiguação no domínio; nomeação distinta dos dispositivos                    |
| Latência acima de 2,9s                          | Alto               | Modelos residentes, VAD, streaming, modelo menor; TTS com alvo próprio          |
| **Painel acessível na rede**                    | **Alto**           | Bind em `127.0.0.1`; expor sem `API_TOKEN` aborta o boot (D5)                   |
| **Histórico virar 2º depósito de dado pessoal** | **Alto**           | Log guarda evento e hash; payload só se autorizado, e expira em 30 dias (D4)    |
| Dependência da nuvem Tuya                       | Médio              | LocalTuya com fallback                                                          |
| Qualidade do microfone                          | Médio              | Mic de proximidade (fone) já reduz falso positivo; medir antes de trocar modelo |

---

## 8. Relação com o PANC Vision

Mesmo padrão arquitetural de propósito: Turborepo, DDD, SOLID, React + shadcn. Isso permite reaproveitar convenções, o `packages/config` e o hábito de trabalho.

A diferença é o requisito dominante: no PANC Vision é **segurança** (falso positivo em planta tóxica); aqui é **latência** (agente lento é agente abandonado), com privacidade em segundo lugar. Arquitetura igual, prioridade de otimização diferente.
