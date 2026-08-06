# apps/api — CLAUDE.md

Orquestrador do agente. Fastify + TypeScript. É aqui que vive o domínio.

Regras globais: `CLAUDE.md` da raiz.

---

## Camadas

```
src/
├── domain/          ← núcleo. ZERO dependências externas
│   ├── entities/
│   ├── value-objects/
│   ├── services/
│   ├── errors/
│   └── ports/
├── application/
│   └── use-cases/
├── infrastructure/  ← adapters (voz, casa, llm, memoria, persistence)
└── interface/       ← http, websocket, composition root
```

### Inegociáveis

- `domain/` não importa nada de `infrastructure/` ou `interface/`
- Casos de uso dependem de **ports**, nunca de implementações concretas
- Injeção de dependências **só** na composition root
- Teste do dependency-cruiser quebra o build se a seta inverter. Não desabilite.

### SOLID aplicado

- **SRP** — `ProcessarEnunciado` orquestra; não resolve intenção nem decide destino do LLM
- **OCP** — novo provedor de LLM ou nova marca de dispositivo = novo adapter, sem tocar no caso de uso
- **LSP** — `LlmLocal` e `LlmNuvem` são intercambiáveis atrás da mesma port
- **ISP** — ports pequenas e específicas. Nada de `IAssistantService` genérico
- **DIP** — ver acima

---

## Linguagem ubíqua

| Termo           | Significado                                                      |
| --------------- | ---------------------------------------------------------------- |
| `Enunciado`     | O que o usuário falou, já transcrito                             |
| `Intencao`      | O que o enunciado quer dizer (acender luz, perguntar, conversar) |
| `Comando`       | Intenção resolvida em ação executável sobre um alvo              |
| `Dispositivo`   | Entidade controlável da casa (lâmpada, tomada)                   |
| `Cena`          | Conjunto nomeado de estados de dispositivos                      |
| `Rotina`        | Sequência de comandos disparada por gatilho                      |
| `Sessao`        | Contexto conversacional com janela de memória                    |
| `Resposta`      | O que o agente devolve, em texto, antes de virar fala            |
| `FatoPessoal`   | Informação sobre o usuário que persiste entre sessões            |
| `Sensibilidade` | Classificação que decide se um fato pode sair da máquina         |
| `Autorizacao`   | Consentimento pontual para enviar fato pessoal à nuvem           |
| `DestinoLlm`    | `Local` \| `Nuvem`                                               |

Não traduza para inglês.

---

## Agregados

**`Sessao`** (raiz) — contexto da conversa. Invariantes:

1. janela de contexto limitada e explícita (não cresce sem fim)
2. sessão expira por inatividade — contexto velho não influencia comando novo
3. comandos destrutivos nunca herdam confirmação de turno anterior

**`Dispositivo`** (raiz) — id, nome amigável, cômodo, tipo, capacidades, estado conhecido.

**`Rotina`** (raiz) — gatilho, sequência de comandos, condições.

**`MemoriaPessoal`** (raiz) — fatos sobre o usuário que persistem entre sessões: rotina, preferências, projetos, contexto. Invariantes:

1. todo fato tem **origem** (dito pelo usuário, inferido, importado) e data
2. todo fato tem **classificação de sensibilidade** — é ela que decide se pode sair da máquina
3. fato removido é removido de verdade, não marcado como inativo

## Value Objects

`Intencao`, `Transcricao`, `NivelDeConfianca`, `EstadoDoDispositivo`, `Comodo`, `Alvo`, `Sensibilidade`, `DestinoLlm`

---

## Serviço de domínio — `ResolvedorDeIntencao`

Traduz `Enunciado` + contexto da `Sessao` em `Intencao` tipada:

```
1. confiança da transcrição < LIMIAR       → PedirRepeticao
2. intenção ambígua entre 2+ alvos         → PedirDesambiguacao ("qual luz?")
3. alvo não existe ou está offline         → RespostaDeErro clara
4. intenção reconhecida com alvo único     → Comando
5. nenhuma intenção de controle detectada  → Conversa (vai para o LLM)
```

O ponto 2 importa mais do que parece: numa casa com várias luzes, executar no alvo errado é o erro que mais irrita no uso diário. Prefira perguntar a adivinhar.

---

## Memória pessoal e roteamento de LLM

**Ollama local é o padrão.** A nuvem é exceção, acionada quando a tarefa exige capacidade que o modelo local não entrega.

`SeletorDeModelo` (domínio) decide o destino:

```
1. enunciado resolve como comando de dispositivo  → local, sempre
2. conversa simples ou consulta à memória          → local
3. tarefa que excede a capacidade local            → candidato a nuvem
4. destino = nuvem E há fato pessoal no contexto   → PEDIR AUTORIZAÇÃO
5. autorização negada                              → responder com o modelo local
```

### A regra 4 é inegociável

Quando um fato pessoal for junto para um provedor externo, o agente **pergunta antes**, dizendo o que vai enviar e para onde. Não é banner genérico no início da sessão — é confirmação no momento, com o conteúdo à vista.

- A autorização vale para **aquela requisição**, não para a sessão inteira
- Negar não quebra a conversa: responde com o modelo local, ainda que pior
- O painel registra toda saída de dado pessoal no histórico

Fato pessoal **nunca** sai por caminho que não passe pelo `AutorizadorDeCompartilhamento`. Adapter novo de LLM passa pelo mesmo portão.

---

## Ports

```typescript
interface ReconhecedorDeFala {
  transcrever(audio: Buffer): Promise<Transcricao>
}

interface SintetizadorDeVoz {
  sintetizar(texto: string): Promise<Buffer>
  get identificador(): string // qual voz está ativa
}

interface InterpretadorDeLinguagem {
  interpretar(enunciado: Enunciado, contexto: Sessao): Promise<Intencao>
  conversar(enunciado: Enunciado, contexto: Sessao): Promise<Resposta>
}

interface ControladorDeDispositivos {
  listar(): Promise<Dispositivo[]>
  aplicar(comando: Comando): Promise<EstadoDoDispositivo>
}

interface RepositorioDeRotinas {
  porGatilho(gatilho: Gatilho): Promise<Rotina[]>
}

interface RepositorioDeMemoria {
  buscarRelevantes(enunciado: Enunciado): Promise<FatoPessoal[]>
  registrar(fato: FatoPessoal): Promise<void>
  esquecer(id: FatoId): Promise<void>
}

interface AutorizadorDeCompartilhamento {
  solicitar(fatos: FatoPessoal[], destino: DestinoLlm): Promise<Autorizacao>
}
```

`SintetizadorDeVoz` expõe `identificador` de propósito: o painel precisa mostrar qual voz está ativa, para que nunca haja dúvida sobre estar usando a voz privada durante uma gravação.

---

## Casos de uso

`ProcessarEnunciado`, `ExecutarComando`, `Conversar`, `ExecutarRotina`, `ListarDispositivos`, `RegistrarInteracao`, `RegistrarFatoPessoal`, `EsquecerFatoPessoal`, `AutorizarCompartilhamento`

---

## Personalidade Jarvis

A personalidade vive em **prompt e configuração**, nunca espalhada em código. Um único módulo em `infrastructure/llm/persona/` concentra:

- tratamento formal ("senhor"), respostas concisas
- tom levemente irônico, sem atrapalhar
- relatórios de status proativos e curtos
- português com registro formal

Trocar a persona não deve exigir tocar em caso de uso nenhum.

---

## Testes

- Domínio e casos de uso: cobertura alta, sem infraestrutura real
- `ResolvedorDeIntencao` e `SeletorDeModelo`: teste cobrindo os cinco caminhos de cada
- `AutorizadorDeCompartilhamento`: teste garantindo que nenhum fato sensível passa sem autorização
- Adapters de casa: teste de integração contra Home Assistant de desenvolvimento
