# docs/ui-referencia.md

Direção de UI/UX do painel do ZELO_SECURITY_IA.

> **Pendente:** o vídeo de referência indicado (`youtube.com/watch?v=sl-ByvLRAP0`) ainda não foi incorporado — não é possível assistir vídeos. Descreva o que te chamou atenção nele (layout, paleta, animações, telas) e este documento é atualizado com essa direção.

Até lá, esta é a direção derivada do que o produto exige.

---

## O que este painel é

Interface de **monitoramento e depuração**, não de leitura. Fica aberta em segundo plano enquanto o agente é operado por voz.

Consequências diretas:

- Tema escuro por padrão
- Densidade alta de informação; tipografia pequena mas legível
- Cor comunica **estado**, não decoração
- Animação só onde carrega significado (fala sendo transcrita, comando executando)

---

## Referências úteis do gênero

O painel se parece mais com estas categorias que com um site institucional:

| Categoria                                        | O que aproveitar                                                     |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| Dashboards de observabilidade (Grafana, Datadog) | densidade, hierarquia de estado, leitura periférica                  |
| Home Assistant / Homarr                          | cards de dispositivo, feedback de estado, layout por cômodo          |
| Consoles de log e trace                          | linha do tempo de eventos encadeados                                 |
| HUDs de ficção científica                        | acento luminoso sobre fundo escuro — **como tempero, não como tema** |

Sobre o último: a tentação de fazer um HUD de filme de ficção científica é grande e costuma custar legibilidade. Use um acento âmbar/dourado sobre superfícies escuras e neutras. Contraste vem antes de estética.

---

## Telas

### 1. Linha do tempo de interação (a mais importante)

Mostra a cadeia completa de cada interação:

```
áudio → transcrição → intenção resolvida → comando → resultado
```

É onde você descobre **onde** o agente errou quando errar. Atualiza ao vivo via WebSocket, com cada etapa aparecendo conforme acontece.

Cada etapa mostra latência própria. O gargalo tem que ser visível sem abrir nada.

Registra também toda saída de dado pessoal para a nuvem: o que foi enviado, para onde, autorizado ou negado.

### 2. Dispositivos

Cards por cômodo. Estado atual, ação rápida, e marcação explícita de **estado possivelmente desatualizado** quando o cache expirou — alguém pode ter usado o interruptor físico.

### 3. Memória pessoal

Lista de fatos com origem, data e sensibilidade. Precisa de:

- busca
- ação de esquecer, direta e sem fricção
- destaque visual para fatos de sensibilidade alta

### 4. Rotinas

Criar e editar sequências. É o que voz faz mal e tela faz bem — vale investir aqui.

### 5. Diagnóstico

Latência por etapa, falsos positivos do wake word, taxa de desambiguação, falhas de dispositivo.

---

## Componentes críticos

**Badge de voz ativa** — sempre visível na barra superior, distinguindo `publica` de `privada` sem ambiguidade. Objetivo: tornar impossível gravar uma demo sem perceber qual voz está no ar.

**Diálogo de autorização de compartilhamento** — aparece quando um fato pessoal vai para a nuvem. Mostra **o conteúdo exato** que será enviado e o destino, com "negar" tão acessível quanto "permitir". Nada de aceitar em destaque e recusar escondido — isso transforma consentimento em formalidade.

**Indicador de escuta** — feedback imediato de que o wake word disparou. A latência percebida cai muito quando o usuário vê que foi ouvido.

**Card de dispositivo** — estado, ação, e indicação de desatualização.

**Item de fato pessoal** — origem, data, sensibilidade e ação de esquecer.

---

## Acessibilidade

- Nada depende só de cor: estado sempre tem ícone ou texto
- Contraste mínimo AA em texto e em indicadores de estado
- Foco de teclado sempre visível
- `prefers-reduced-motion` respeitado, preservando o indicador de escuta

**Escopo:** o painel é operado só no PC. Celular saiu — junto com ele saiu o alvo de toque de 44px, e o risco de expor a API na rede deixou de existir (a API faz bind em `127.0.0.1`).
