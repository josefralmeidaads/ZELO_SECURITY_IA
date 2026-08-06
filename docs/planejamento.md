# IRON_MAN_IA — Planejamento

Agente pessoal de voz, local, com personalidade estilo Jarvis. Conhece o usuário e controla os dispositivos da casa.

Este documento guarda o **porquê** das decisões. As regras operacionais ficam nos `CLAUDE.md` de cada pasta.

---

## 1. Premissas

| Premissa                              | Consequência                                                              |
| ------------------------------------- | ------------------------------------------------------------------------- |
| Roda local na RTX 5070                | Sem custo recorrente, sem dependência de internet, privacidade por padrão |
| Uso doméstico, um usuário             | Sem multi-tenancy, sem autenticação complexa                              |
| Luzes Tuya já existem, hoje via Alexa | Home Assistant como abstração; Alexa pode conviver                        |
| Deve suportar outros equipamentos     | O domínio fala com dispositivos genéricos, não com Tuya                   |
| Voz privada só em casa                | Adapter plugável, voz pública como padrão                                 |
| Guarda informações pessoais           | Memória persistente + portão de consentimento para a nuvem                |
| Windows como máquina principal        | WSL2 para o stack Python                                                  |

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

A sensação de "Jarvis" vem majoritariamente da **personalidade**, não do timbre:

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

| Etapa                     | Alvo     |
| ------------------------- | -------- |
| Wake word → captura       | < 200ms  |
| Fim da fala → transcrição | < 800ms  |
| LLM → primeira palavra    | < 1,5s   |
| **Total percebido**       | **< 3s** |

Implicações práticas:

- modelos ficam **carregados em memória**, nunca sob demanda
- VAD corta silêncio antes do STT
- streaming de resposta do LLM para o TTS começar a falar antes de a resposta terminar
- prefira modelo menor e rápido a modelo grande e lento

---

## 6. Roadmap e sequenciamento

| Fase | Entrega                                                    | Depende de |
| ---- | ---------------------------------------------------------- | ---------- |
| 0    | Scaffold do monorepo, CI, lint, teste de arquitetura       | —          |
| 1    | Wake word → STT → texto no console                         | —          |
| 2    | Home Assistant + Tuya; acender/apagar por comando          | 1          |
| 3    | Domínio e orquestrador: intenções, dispositivos, rotinas   | 2          |
| 4    | TTS com voz genérica + persona Jarvis                      | 3          |
| 5    | Memória pessoal + roteamento local/nuvem com autorização   | 3          |
| 6    | Painel web: histórico, dispositivos, memória, configuração | 5          |
| 7    | Voz privada como adapter alternativo                       | 4          |
| 8    | Satélites de áudio em outros cômodos                       | 4          |

**Por que a fase 7 vem depois da 4:** ter a voz genérica funcionando primeiro garante que o sistema nunca dependa da voz privada para operar. Invertendo a ordem, a voz privada viraria caminho padrão por inércia.

**Por que o painel vem depois da memória:** a tela de memória é uma das mais importantes do painel; construir o painel antes obrigaria a voltar nele.

**Por que satélites ficam por último:** resolver captura multi-cômodo antes do pipeline funcionar é otimização prematura. O microfone do PC basta até a fase 6.

---

## 7. Riscos

| Risco                                          | Impacto            | Mitigação                                                                |
| ---------------------------------------------- | ------------------ | ------------------------------------------------------------------------ |
| Dado pessoal indo para nuvem sem consentimento | **Alto**           | Portão único; autorização pontual; registro no histórico                 |
| Voz privada vazar em material público          | **Alto**           | Adapter plugável, voz pública como padrão, `.gitignore` desde o commit 1 |
| Falsos positivos do wake word                  | Alto no uso diário | Ajuste de sensibilidade; palavra menos comum se necessário               |
| Fadiga de consentimento (aceitar sem ler)      | Médio              | Perguntar só quando há fato pessoal envolvido                            |
| Comando executado no alvo errado               | Médio-alto         | Desambiguação no domínio; nomeação distinta dos dispositivos             |
| Latência acima de 3s                           | Alto               | Modelos residentes, VAD, streaming, modelo menor                         |
| Dependência da nuvem Tuya                      | Médio              | LocalTuya com fallback                                                   |
| Qualidade do microfone                         | Médio              | Investir em mic com array antes de trocar modelo de STT                  |

---

## 8. Relação com o PANC Vision

Mesmo padrão arquitetural de propósito: Turborepo, DDD, SOLID, React + shadcn. Isso permite reaproveitar convenções, o `packages/config` e o hábito de trabalho.

A diferença é o requisito dominante: no PANC Vision é **segurança** (falso positivo em planta tóxica); aqui é **latência** (agente lento é agente abandonado), com privacidade em segundo lugar. Arquitetura igual, prioridade de otimização diferente.
