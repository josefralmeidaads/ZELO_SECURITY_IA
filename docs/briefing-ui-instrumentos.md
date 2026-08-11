# Briefing de UI/UX — o Core volumétrico e a moldura de instrumentos

Terceiro briefing, derivado de dois vídeos novos em `UI/UX/`:

- **JARVIS controlando o celular** — o que o Core deveria ser.
- **Genos (Gravyx)** — o que deveria existir ao redor dele.

Corrige duas coisas que os briefings anteriores erraram, e uma que eu entreguei
mal.

---

## 1. O erro que eu preciso admitir primeiro

O Jose disse que os modais estão **pobres**. Estão, e o motivo não é estilo:

Eu **movi** as telas para dentro das camadas em vez de **redesenhá-las**. O
histórico continua sendo a mesma lista de parágrafos, agora dentro de um
retângulo com cantoneira. Trocar o continente não muda o conteúdo, e o
resultado é um HUD por fora com um formulário por dentro.

O que falta em cada camada, concretamente:

| Falta                   | Hoje                    | Deveria ser                                |
| ----------------------- | ----------------------- | ------------------------------------------ |
| Cabeçalho instrumentado | Só o título             | Título + contagem + faixa de estado + hora |
| Hierarquia interna      | Tudo no mesmo peso      | Bloco em destaque, resto recuado           |
| Gráfico                 | Nenhum                  | Sparkline, rosca, barra, medidor           |
| Profundidade            | Um plano só             | Fundo, conteúdo e realce em camadas        |
| Entrada do conteúdo     | Aparece pronto          | Escalonada, 30–40ms por bloco              |
| Densidade               | Espaçada como documento | Densa como instrumento                     |

---

## 2. O Core, pelo vídeo do celular

O que está lá e não está no nosso:

**É volumétrico.** Milhares de partículas formando uma esfera, não circunferências
desenhadas. Dá para ver "dentro" dele.

**Tem raios.** Feixes de luz saem do centro em direções assimétricas, alongam e
recolhem. É o que faz o objeto parecer que tem energia em vez de apenas girar.

**Os anéis são inclinados, em eixos diferentes.** Nada de círculos concêntricos
no mesmo plano — é isso que dá a leitura de esfera. Os nossos são chapados, e
por isso o Core parece um mostrador, não um núcleo.

**A malha esférica** — um wireframe de globo por baixo das partículas — dá a
forma; as partículas dão a vida.

**O fundo é preto absoluto.** Sem grade, sem vinheta, sem scanline. Toda a
riqueza está no objeto, e o vazio é o que a faz brilhar.

> Isto muda uma decisão anterior: hoje temos grade, scanline e brasas ao fundo.
> Elas competem com o Core. Recomendo tirar a grade e a scanline e concentrar
> as partículas **no Core**, não no ambiente.

**Implementação.** Isso não sai em SVG. Sai em `<canvas>` 2D com projeção
própria — algumas centenas de pontos numa esfera, projetados com uma
perspectiva simples, com anéis desenhados como elipses rotacionadas. É o mesmo
canvas que já existe para as brasas, com outra geometria. Three.js resolveria
mais rápido e traz uma dependência de 600kB para um objeto só; o `CLAUDE.md` da
raiz pede que troca de stack seja decisão explícita, então fica registrado como
opção, não como escolha.

---

## 3. A moldura de instrumentos, pelo vídeo do Genos

E aqui está a segunda correção — que contradiz em parte o briefing anterior.

Eu tirei as colunas laterais porque o Jose disse que o Core ficou pequeno,
espremido entre duas paredes. Estava certo. Mas o problema **não era a coluna:
era o conteúdo dela ser texto corrido.**

No Genos, as colunas existem e o Core continua sendo o centro — porque o que
está nas colunas são **instrumentos**, não parágrafos:

**Coluna esquerda**

| Bloco                  | Forma                          |
| ---------------------- | ------------------------------ |
| Análise de voz         | Forma de onda ao vivo          |
| Resposta de frequência | Barras verticais               |
| Confiança              | Barra horizontal + percentual  |
| Status do sistema      | Lista de subsistemas com ponto |
| Recursos               | Quatro medidores circulares    |

**Coluna direita**

| Bloco          | Forma                          |
| -------------- | ------------------------------ |
| Insights       | Rosca com percentual + legenda |
| Analytics      | Sparkline                      |
| Módulos ativos | Quatro blocos com ícone        |
| Conexão        | Grafo de nós + latência em ms  |

**Barra superior** — marca, `SISTEMA ONLINE`, `VOICE LINK` com medidor, e
**relógio ao vivo**. **Barra inferior** — cidade e temperatura, navegação,
`ENCRYPTION AES-256`.

Gráfico se lê de relance e não disputa atenção; parágrafo obriga a parar e ler,
e aí sim rouba o centro. **A regra que sai daí: ao redor do Core só entra o que
se lê sem ler.**

Então a proposta se ajusta:

- **Camadas continuam** para o que é texto — histórico, memória, frases.
- **Volta uma moldura de instrumentos** permanente ao redor do Core, com o que
  é número e forma.

---

## 4. O modo ligação

O mesmo vídeo tem uma segunda tela: durante a conversa, ele entra em **modo
imersivo**, e some tudo. Orbe pequeno ao centro, `Ouvindo…`, a transcrição do
que foi dito em cinza pequeno, a resposta em texto maior, e **dois botões
redondos embaixo: microfone e encerrar, este em vermelho**.

É a "ligação" com o agente. E resolve algo que apontei no briefing anterior e
não construí: **o caminho de interrupção**. O botão vermelho é ele.

Proposta: a moldura de instrumentos recolhe sozinha quando ele começa a
escutar, e volta quando a volta termina. O HUD denso é para observar; o modo
ligação é para conversar. A transição entre os dois é a coreografia mais
importante da interface.

---

## 5. Que dados temos de verdade

A tentação aqui é grande, e vale a regra: **instrumento que mostra número
inventado é pior que instrumento nenhum.**

| Instrumento               | Temos?                                                                                                                                        |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Nível de voz              | **Sim** — já reportado pelo pipeline                                                                                                          |
| Confiança da transcrição  | **Sim**                                                                                                                                       |
| Latência por etapa        | **Sim** — `Interacao`, D6                                                                                                                     |
| Módulos ativos            | **Sim** — wake, STT, LLM, TTS, casa; com identificador                                                                                        |
| Conexão e latência        | **Sim** — ponte Tuya (96ms medidos) e Ollama                                                                                                  |
| Interações e taxa de fato | **Sim** — diagnóstico, D10                                                                                                                    |
| Relógio                   | **Sim** — trivial                                                                                                                             |
| CPU / RAM / GPU / VRAM    | **Não** — precisa o pipeline reportar (`psutil`, `nvidia-smi`). Barato e honesto, e num agente que roda modelo local é dado útil de verdade   |
| Resposta de frequência    | **Não** — exige FFT do quadro. Possível, custa pouco                                                                                          |
| Clima e cidade            | **Não, e recomendo não ter.** Sai da máquina, e o projeto é local por decisão. Um enfeite não justifica a primeira chamada externa do produto |

---

## 6. Ordem que eu faria

1. **Core volumétrico em canvas** — partículas, raios, anéis inclinados. É o que
   o Jose mais sentiu falta, e não depende de mais nada.
2. **Limpar o fundo** — tirar grade e scanline; a riqueza vai para o Core.
3. **Moldura de instrumentos** com o que já temos medido: nível, confiança,
   latência, módulos, conexão, interações, relógio.
4. **Recursos da máquina** — CPU, RAM, GPU, VRAM reportados pelo pipeline.
5. **Modo ligação**, com o botão vermelho de encerrar.
6. **Redesenhar o conteúdo das camadas** — cabeçalho instrumentado, gráfico,
   densidade, entrada escalonada.

---

## 7. O que ajudaria vir de você

Se quiser passar mais detalhe, o que muda mais o resultado:

- **Qual dos dois Cores** você prefere: o do celular (partículas com raios,
  laranja intenso) ou o do Genos (esfera de pontos, mais contida).
- **Se a moldura de instrumentos fica sempre visível** ou só fora da conversa.
- **Se CPU/RAM/GPU entram.** É dado da sua máquina indo para a tela — não sai
  do PC, mas é decisão sua.
- **Um trecho específico do vídeo** onde a transição entre estados aparece
  inteira. Foi o que menos consegui ler nos quadros amostrados, e é justamente
  a coreografia que mais importa.
