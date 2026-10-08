# E6 — Vídeo sob demanda

**Objetivo:** vídeo só quando alguém está olhando de fato, e o mais barato
possível quando está. Medido em 2026-10-07: com o Canal 1 aberto no painel, o
`track` foi de 27 para 54 ms e o processador de 925 para 547 MHz.

## O que fazer

1. **FPS do vídeo** (já na aux): seletor no painel e `CAMERA_VIDEO_FPS`. No
   `essencial` v2, 10 fps por padrão.
2. **Pausa com a janela escondida:** o console manda o pedido de vídeo
   desligado (`{tipo: 'video', ligar: false}`) no `visibilitychange` para
   `hidden` (minimizado, outra aba, tela do celular apagada) e volta com
   quadro-chave quando fica visível. A API trata
   como o espectador que só vigia (`NAO_ASSISTEM`): sem ninguém assistindo, a
   ponte para de codificar. Hoje o `Camera.tsx` não trata isso.
3. **Fecha sozinho:** sem toque nem tecla por 3 min, o vídeo para e mostra
   "toque para continuar". O mosaico de fotos (E5) continua.
4. **Repasse do secundário** (só com E3.3): quando a detecção lê o secundário
   H.264, o vídeo para o console são **os mesmos pacotes**, repassados com as
   caixas do overlay, sem decodificar nem codificar de novo. O navegador já
   decodifica H.264 (`camera-quadro.ts`). A ponte guarda o último GOP e manda
   na entrada de quem chega, para não esperar o próximo quadro-chave do DVR.
5. **"HD" sob demanda:** um botão abre o principal com o caminho de hoje
   (decode HEVC → encode H.264), só para quem pediu, e volta ao secundário ao
   sair.

## Implementado (branch `mr_despachante_essencial_v2`, 2026-10-08)

- **Itens 2 e 3:** no perfil `essencial` (`hudLeve` no diagnóstico), o
  `Camera.tsx` recebe `economizarVideo` e pausa o vídeo com a janela
  escondida (`visibilitychange`) e depois de `VIDEO_OCIOSO_MS` (3 min) sem
  toque, tecla ou roda do mouse — com o aviso "vídeo pausado… toque para ver
  de novo". Manda `{tipo: 'video', ligar}` pela conexão da câmera; a conexão
  nova já nasce pausada (`onopen`).
- **API:** a rota `/camera` repassa para `PonteDaCamera.pausarVideo`. O
  espectador pausado não recebe vídeo nem áudio, e não conta como quem
  assiste: sem mais ninguém, a ponte para de codificar (`semVideo`). Ao
  voltar, quadro-chave. Testes em `ponte-da-camera.test.ts`.
- **Sem mosaico de vídeo no `essencial`:** com `economizarVideo`, a aba
  "todas" (um decode e um encode por câmera, sem pausa) não aparece; o
  console tem o mosaico de fotos (E5). Revisão de 2026-10-08.
- **Fora do `essencial`, nada muda:** `economizarVideo` é falso e o painel não
  manda a mensagem.
- **Não verificado aqui** (sem `node_modules` na nuvem): `pnpm verificar` e o
  build do painel. Rodar no PC antes de qualquer teste.

## Não fazer

- Mandar o HEVC direto ao navegador: o celular e alguns Edge não decodificam
  HEVC no WebCodecs, e o ganho só aparece depois de medir o custo do encode.
- Vídeo ao vivo no mosaico do `essencial`.

## Como provar

- Console minimizado com a câmera aberta: a linha de métricas da ponte volta
  a terminar em `· sem vídeo` em até 2 s.
- 10 fps com o Canal 1 aberto: `track` e frequência perto dos números com o
  painel fechado.
- Repasse: CPU e `python/videoencode` da ponte com a câmera aberta iguais aos
  de câmera fechada; quem abre a câmera vê imagem em menos de 1 s.
