# Briefing de UI/UX — o Core é a interface

Direção visual e de interação do painel, derivada do vídeo em `UI/UX/` (Falcon
HUD Logo Reveal) e da paleta do Homem de Ferro.

Substitui `docs/ui-referencia.md` na **aparência** e no **layout**. Não
substitui as regras de conteúdo de `apps/web/CLAUDE.md`: o que o painel mostra,
e o que ele se recusa a fazer, continua igual.

---

## 1. A correção que originou este documento

A primeira tentativa colocou o reator no meio de um layout de três colunas —
linha do tempo à esquerda, instrumentos à direita. O resultado foi um painel de
administração com um enfeite circular no centro: o Core ficou pequeno,
espremido entre duas paredes de texto, e o vídeo de referência não tem nada
disso.

**O Core não divide a tela com ninguém.** Ele _é_ a tela.

Tudo o mais — linha do tempo, diagnóstico, áudio, frases, memória, latência —
deixa de ser coluna e vira **camada sobreposta**, aberta sob demanda e fechada
em seguida. O estado de repouso do painel é: cabeçalho, Core, e mais nada.

---

## 2. O modelo de interação

```
repouso                          consultando
┌──────────────────────────┐     ┌──────────────────────────┐
│ ZELO_SECURITY_IA      ao vivo │     │ ZELO_SECURITY_IA      ao vivo │
│                          │     │ ░░░░░░░░░░░░░░░░░░░░░░░░ │
│         ⟨ CORE ⟩         │ ──► │ ░░┌────────────────┐░░░░ │
│                          │     │ ░░│ LINHA DO TEMPO │░░░░ │
│    · nós orbitais ·      │     │ ░░└────────────────┘░░░░ │
│                          │     │ ░░░ (Core atrás, vivo) ░ │
└──────────────────────────┘     └──────────────────────────┘
```

**Nós orbitais.** Seis pontos ao redor do Core, sobre o anel externo. Cada um
abre uma camada. Eles ficam discretos em repouso e acendem no `hover` e no
foco de teclado.

**Abrir e fechar tem coreografia.** A camada entra com `ease-out` (rápida
chegando, desacelerando) e sai com `ease-in` mais curto — saída a 60% da
entrada, como manda a regra `exit-faster-than-enter`. O Core **não some**: ele
continua atrás, desfocado e escurecido, porque escondê-lo tiraria a única coisa
que responde "ele ainda está me ouvindo?" enquanto se lê o histórico.

**Por voz também.** A mesma camada abre por comando falado — "abra o painel",
"mostre o histórico". O componente expõe `abrirCamada(nome)`; ligar isso ao
`ResolvedorDeIntencao` é a continuação natural, e a UI já nasce pronta para ela
em vez de precisar ser desmontada depois.

**Teclado.** `1` a `6` abrem cada camada, `Esc` fecha. Um HUD que só responde a
mouse não é um HUD.

---

## 3. Paleta — vermelho e ouro

A armadura do Homem de Ferro é **vermelho carmim com ouro**. A tentativa
anterior usou âmbar sobre preto quente, que é a paleta do vídeo mas não a do
personagem. Agora são as duas coisas: a geometria vem do vídeo, a cor vem da
armadura.

A divisão de papéis importa mais que os valores:

- **Ouro conduz.** É a cor da interface: rótulo, traço, número, borda. É ele
  que aparece em quase tudo, porque é o que tem contraste para texto.
- **Vermelho acentua.** É o Core, os arcos ativos e o que exige atenção. Usado
  em área pequena e alta saturação — vermelho em grande área sobre preto cansa
  a vista rápido e derruba a legibilidade do texto por cima.

| Papel              | Hex       | Contraste sobre o fundo | Uso                                    |
| ------------------ | --------- | ----------------------- | -------------------------------------- |
| `background`       | `#0B0507` | —                       | Preto com veio vermelho                |
| `surface`          | `#17090B` | —                       | Camadas                                |
| `surface-muted`    | `#220E11` | —                       | Trilhos, campos                        |
| `foreground`       | `#F7EFE4` | **17,7:1** AAA          | Texto                                  |
| `muted-foreground` | `#C0A48F` | **8,6:1** AAA           | Rótulo, legenda                        |
| `border`           | `#33161A` | —                       | Separador decorativo                   |
| `border-strong`    | `#96494F` | **3,2:1**               | Limite de controle (WCAG 1.4.11)       |
| `accent` (ouro)    | `#FFC300` | **12,6:1** AAA          | A cor da interface                     |
| `accent-dim`       | `#8A5A00` | —                       | Só traço, **nunca** texto              |
| `vermelho`         | `#E5383B` | **4,8:1** AA            | Core, arco ativo, acento               |
| `vermelho-claro`   | `#FF5A5F` | **6,6:1** AAA           | Vermelho quando precisa ser texto      |
| `core`             | `#FFF1C9` | **18,0:1** AAA          | Centro branco-quente                   |
| `ember`            | `#FF7A18` | **7,9:1** AAA           | Brasas e transição entre as duas cores |

**Vermelho e verde nunca carregam significado sozinhos.** Todo estado tem
ícone e rótulo — é a regra 1 da skill, e aqui ela pesa mais que o normal
porque a paleta inteira mora na faixa vermelho-laranja-ouro, onde daltonismo
protanópico embaralha justamente as diferenças.

---

## 4. Tipografia

- **Interface e rótulo** — `IBM Plex Sans`.
- **Todo número, id, latência, percentual** — `JetBrains Mono`, `tabular-nums`.
- **Rótulo de HUD** — mono, 10–11px, `letter-spacing: 0.18em`, caixa alta. É o
  único lugar do produto com caixa alta.

Teto de 20px continua, com **uma exceção nova**: o rótulo de estado dentro do
Core. Ele é o texto que se lê do outro lado da sala, e 20px não faz isso.

---

## 5. Movimento

Muito movimento é pedido explícito: a interface tem que parecer viva. O limite
não é quantidade, é **onde**.

| Camada             | Movimento                                 | Duração     |
| ------------------ | ----------------------------------------- | ----------- |
| Núcleo             | Respiração contínua                       | 0,9s a 4s   |
| Anéis (seis)       | Rotações independentes e contrárias       | 18s a 240s  |
| Varredura de radar | Volta completa, acelera com a atividade   | 0,8s a 14s  |
| Ondas              | Saem do centro quando ele fala            | 2,4s        |
| Satélites          | Três órbitas de raio e sentido diferentes | 18s a 34s   |
| Brasas             | Deriva ascendente, densidade = atividade  | contínuo    |
| Parallax           | Translação por camada, seguindo o mouse   | 400ms       |
| Camada abrindo     | Fade + escala 0,96→1 + subida             | 260ms `out` |
| Camada fechando    | O inverso, mais curto                     | 160ms `in`  |
| Scanline           | Faixa descendo pela tela                  | 9s          |

**O texto fica parado.** Todo o movimento acontece atrás e ao redor dele.
Conteúdo que se mexe enquanto se lê é o que transforma "vivo" em "cansativo".

`prefers-reduced-motion` corta tudo: Core vira disco estático com a cor do
estado, brasas somem, parallax desliga, camadas aparecem sem transição. A
informação continua inteira — ela nunca esteve no movimento.

---

## 6. O Core, estado por estado

| Estado          | Núcleo                         | Anéis                      | Rótulo          |
| --------------- | ------------------------------ | -------------------------- | --------------- |
| `parado`        | Ouro fraco, respirando devagar | Rotação lenta              | `EM ESPERA`     |
| `ouvindo`       | Branco-quente, pulso rápido    | Arco de confiança preenche | `ESCUTANDO`     |
| `transcrevendo` | Ouro, varredura acelerada      | Anel externo varrendo      | `TRANSCREVENDO` |
| `pensando`      | Vermelho pulsante              | Contrarrotação acelera     | `PROCESSANDO`   |
| `falando`       | Vermelho-brasa, ondas saindo   | Onda saindo do centro      | `RESPONDENDO`   |

A transição interpola cor e raio — não corta. Corte faria o estado parecer erro.

**A confiança do STT é o arco preenchido.** É o número que mais explica um erro
do agente, e antes era um `0.42` cinza que ninguém lia.

---

## 7. O que não muda

- **Não existe campo de comando.** O painel não é uma segunda interface de
  comando (`apps/web/CLAUDE.md`). O HUD torna isso mais tentador, e a resposta
  continua não.
- **O badge de voz nunca colapsa**, e continua sem oferecer troca — trocar
  exige variável de ambiente (`voice/CLAUDE.md`).
- **O diálogo de autorização não ganha efeito nenhum.** Ele decide dado pessoal
  saindo da máquina; partícula e brilho ali competiriam com a leitura mais
  séria da tela. Fundo escurecido, texto legível, dois botões de mesmo peso.
- **Nada de emoji como ícone.** SVG, um traço só.

---

## 8. Riscos aceitos

- **Vermelho sobre preto é a combinação de pior legibilidade** da paleta. Por
  isso o vermelho não recebe texto pequeno: quem carrega texto é o ouro e o
  `foreground`, os dois em AAA.
- **Esconder o histórico atrás de um clique aumenta o custo de depurar** — e a
  linha do tempo é "a tela mais útil do projeto". Mitigado por atalho de
  teclado, por abertura por voz, e por a camada abrir grande, não num painel
  lateral estreito.
- **Canvas de partículas custa bateria.** Pausa sem foco, densidade baixa, some
  com `reduced-motion`.
- **Um HUD envelhece pior que um relatório.** Aceito: um usuário, uma máquina,
  e a graça de usá-lo é parte do produto.
