# Briefing de UI/UX — como a interface reage quando ele fala

Continuação de `docs/briefing-ui-jarvis.md`, que resolveu **onde as coisas
ficam**. Este resolve **o que acontece durante uma volta** — do wake word até a
resposta terminar.

Derivado do segundo vídeo em `UI/UX/` (Robin Holesinsky, AI assistant motion).

---

## 1. O que o vídeo faz, na ordem

| Momento     | O que aparece                                                         |
| ----------- | --------------------------------------------------------------------- |
| Repouso     | Orbe respirando, saudação com o nome, campo "Ask anything…"           |
| Digitando   | Texto entra no campo; a orbe **muda de forma** — faixas se apertam    |
| Processando | O campo vira uma pílula `· · · Searching…` — **frase, não spinner**   |
| Falando     | A frase dele aparece **linha a linha, de desfocada para nítida**      |
| Resultado   | Uma folha **sobe de baixo** com o conteúdo estruturado e um carrossel |
| Repouso     | A folha desce, a orbe volta ao estado inicial                         |

Três coisas se destacam, e nenhuma é enfeite:

1. **O status é uma frase, não um giro.** "Searching…" diz _o que_ está
   acontecendo. Um spinner diz apenas "espere".
2. **O texto falado está na tela, sincronizado com a fala.** A linha que ele
   está dizendo está nítida; as seguintes, borradas. Isso transforma a espera em
   progresso visível.
3. **O resultado vem de baixo.** A direção carrega significado: o conteúdo
   vem **do assistente** para você. Uma janela que aparece no centro parece
   sistema; uma folha que sobe parece resposta.

O que **não** trago: o campo de digitação. `apps/web/CLAUDE.md` é explícito —
o painel não é uma segunda interface de comando. O que fica no lugar dele é
uma **pílula de estado**, que informa e não aceita entrada.

---

## 2. O que muda no nosso HUD

### 2.1 Pílula de atividade

Abaixo do Core, no lugar onde o vídeo põe o campo. Uma frase por vez, em
português, dizendo o que está acontecendo **agora**:

```
· · ·  ouvindo você
· · ·  transcrevendo
· · ·  resolvendo a intenção
· · ·  falando com a luz da sala
· · ·  pensando no modelo local
· · ·  respondendo
```

Ela troca com _crossfade_, nunca com corte. E cada frase sai de um dado real
que já existe — não é enfeite temporizado.

### 2.2 Legenda falada

A resposta aparece embaixo do Core enquanto ele fala, **frase a frase**,
entrando desfocada e ganhando nitidez. Nunca palavra a palavra: em português a
palavra isolada tem pouco sentido, e o efeito vira teleprompter nervoso.

**Sincronizada com o que já existe.** O orquestrador transmite a resposta em
NDJSON, e o pipeline sintetiza **frase a frase** (`AcumuladorDeFrases`). É essa
mesma fronteira que aciona a legenda — não um temporizador que finge
acompanhar. Falso sincronismo é pior que nenhum: ele descola e a interface
passa a mentir.

### 2.3 Bandeja de ferramentas — o que o Jose pediu

Enquanto a volta acontece, aparecem **fichas ao redor do Core**, uma por
ferramenta em uso, surgindo quando a etapa começa e marcando quando termina:

| Ficha             | De onde vem o dado                              |
| ----------------- | ----------------------------------------------- |
| `transcrição`     | etapa `transcricao` + confiança do STT          |
| `intenção`        | etapa `resolucao` + tipo resolvido              |
| `casa · luz sala` | `Comando[]` executado, um por dispositivo       |
| `memória · 2`     | `fatosUsados` da `Interacao`                    |
| `modelo local`    | `roteamento.destino` (D7)                       |
| `nuvem` ⚠         | idem, e **sempre** com o aviso de saída         |
| `voz · piper`     | etapa `sintese` + identificador do sintetizador |

Cada ficha traz o tempo que a etapa levou, em mono. Isso não é telemetria
enfeitada: é a tabela de latência de D6 aparecendo **enquanto acontece**, em
vez de só depois, na camada de diagnóstico.

**A ficha de nuvem é diferente de todas as outras.** Ela é a única que muda de
cor e carrega ícone: dado pessoal saindo da máquina não pode ser mais uma
ficha na fila.

### 2.4 Folha de resultado

Quando a resposta tem conteúdo estruturado — lista de dispositivos, fatos
recuperados, a volta inteira — ela sobe de baixo, como no vídeo, e não abre no
centro. As camadas do briefing anterior (histórico, memória, etc.) continuam
abrindo no centro, porque são **consulta**, não resposta.

A distinção vale a regra: **o que ele te dá vem de baixo; o que você pede vem
do centro.**

### 2.5 O Core muda de forma, não só de cor

Hoje ele troca cor, período de pulso e velocidade de varredura. O vídeo faz
mais: as faixas da orbe se apertam e se soltam por estado. O equivalente aqui é
a **espessura e a quebra dos anéis** — `stroke-dasharray` animado. Escutando,
os segmentos se fecham num anel contínuo; pensando, se quebram em muitos
traços curtos.

É a diferença entre um objeto que muda de cor e um que **reage**.

---

## 3. O que isso exige que ainda não existe

Ordenado por quanto entrega dividido pelo que custa.

### Alto retorno, custo baixo

1. **Pílula de atividade** — o pipeline já reporta `ouvindo`, `transcrevendo`
   e `pronto`. Faltam dois eventos: `pensando` e `falando`. Duas linhas no
   `EventoDoPipelineSchema` e duas chamadas em `voice/principal.py`.
2. **Anéis mudando de forma** — só CSS e SVG. Nada de backend.
3. **Folha de resultado subindo** — o componente `Camada` já existe; ganha uma
   variante de origem.

### Alto retorno, custo médio

4. **Legenda falada.** Precisa que o pipeline reporte cada frase no momento em
   que a enfileira para o Piper. Uma linha no `enfileirar` de
   `voice/principal.py` e um evento novo. É a mudança que mais aproxima o
   nosso do vídeo.
5. **Bandeja de ferramentas.** O dado existe todo em `Interacao`, mas hoje ele
   só chega ao painel **no fim** da volta (`RegistrarInteracao`). Para as
   fichas aparecerem enquanto acontece, o orquestrador precisa transmitir cada
   etapa ao abrir e ao fechar. É a mudança de maior alcance, e a que dá o
   efeito "vejo ele trabalhando".

### Vale discutir antes

6. **Saudação com o nome.** O vídeo abre com "Hello Robin". Nós temos
   `FatoPessoal` e o agente já sabe o nome do Jose — mas colocar um fato
   pessoal permanentemente na tela é decisão dele, não minha. Uma tela ligada o
   dia todo com o nome de alguém é diferente de um app de celular.

---

## 4. O que pode melhorar além do vídeo

O vídeo é de um assistente de busca. O nosso controla uma casa e guarda dado
pessoal, então há três coisas que ele não precisa ter e nós precisamos:

**Mostrar o que ele entendeu, não só o que respondeu.** O vídeo mostra a
resposta. Numa casa, o erro caro é agir no alvo errado — a interface deveria
dizer "entendi: apagar · luz da sala" **antes** de a lâmpada responder, para
dar tempo de interromper.

**Um caminho de interrupção.** Nada hoje cancela uma volta em andamento. Com a
legenda na tela e a bandeja de ferramentas aparecendo, `Esc` cancelando a
resposta passa a ser óbvio — e um agente de voz que não dá para calar é
irritante em uso diário.

**Falha com a mesma coreografia do acerto.** Hoje o erro aparece como texto
vermelho no topo. Deveria acontecer no mesmo lugar da resposta, com a mesma
legenda: "não consegui falar com a luz da sala". Erro tratado como caso
especial é erro que se lê como bug.

---

## 5. O que continua valendo

- **Sem campo de comando.** A pílula informa; não aceita entrada.
- **`prefers-reduced-motion` corta tudo.** A legenda aparece inteira em vez de
  revelar; as fichas aparecem sem transição; o Core fica estático.
- **Texto parado.** A legenda revela e **para**. Texto que continua se mexendo
  enquanto se lê é o defeito que este projeto não vai ter.
- **O diálogo de autorização segue sem efeito nenhum.**
