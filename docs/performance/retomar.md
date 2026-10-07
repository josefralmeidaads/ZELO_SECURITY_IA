# Para retomar — estado em 2026-10-07 (quarta), fim da tarde

Resumo do que está no ar no notebook do MR Despachante (Samsung i5-1235U,
Iris Xe, 8 GB) e do que ficou para a próxima sessão. O detalhe, as tabelas e
a lista inteira estão em [auditoria-notebook.md](auditoria-notebook.md).

## O que está no ar

- Branch `mr_despachante_teste_performance`, tudo commitado e enviado.
- Zelo aberto pelo atalho **"Zelo (leve)"**, perfil `essencial` (só pessoa,
  carro e moto; sem rosto, roupa e placa), YOLO26s.
- **Alarme Intelbras** no painel (PC e celular): armar e desarmar a central
  "Despachante" pelo Cloud da Intelbras. Provado na central: armou e
  desarmou às 15:26 e 15:28.
- **Detecção simultânea em 2 câmeras**: é o teto desta máquina, medido.
- **Sem vídeo na vigilância**: a ponte só codifica H.264 quando alguém está
  com a câmera aberta.
- **A vigilância contínua fica como o cliente marcar**: ligada ou desligada,
  e em quais câmeras, gravado no banco do Zelo nesta máquina
  (`apps/api/dados/iron.db`) a cada marcação e lido de volta quando o Zelo
  abre — vale igual no PC e no celular. Em 2026-10-07 estava **desligada**
  (a última escolha feita no painel).

## O que falta conferir

1. **O ganho do "sem vídeo"** — está no código e não foi medido. Com a
   vigilância ligada no Canal 1 e no Canal 3, o painel fechado (a janela do
   Edge fechada, não minimizada) e o Claude e o VS Code fechados:

       powershell -ExecutionPolicy Bypass -File infra\medir-notebook.ps1 vigiar -Minutos 5 -Rotulo leve-canal1e3-vigilancia-sem-video

   Comparar com `medicoes/20261007-1425-vigiar-leve-canal1e3-vigilancia`:
   5,0 detecções/s por câmera, processador a 89%, `bgr` p90 ~120 ms. No
   `metricas-da-ponte.log` as linhas têm de terminar em `· sem vídeo`. Sem
   ganho, a mudança sai (`7811c39`).

2. **O armar forçado com gente na sala** — a central recusa o armar por
   alguns segundos depois de o sensor de presença (setor 1) abrir. O Zelo
   anula o setor, repete o armar até 4 vezes e, se não armar, desfaz a
   anulação. Essa versão entrou depois do teste de quarta. **Cuidado**:
   armado à força com gente dentro, o primeiro movimento num setor que não
   foi anulado dispara a sirene. O que a central respondeu fica em
   `apps/api/dados/ultimo-pnpm-dev.log`, nas linhas `alarme: …`.
3. **Trocar a senha da central**: ela apareceu em fotos na conversa. Trocada
   no app, atualizar `ALARME_SENHA` no `.env`.

## Pendente por decisão (2026-10-07)

Com a detecção em 2 câmeras nesta máquina, ficam para depois: medir as 6
câmeras, vídeo mais leve para o painel (960x540 ou menos quadros/s), a voz de
754 MB, o Chrome do WhatsApp (0,9 GB), o HUD leve em repouso, o teto com
prioridade por câmera e um YOLO compilado para todas.

Fora do código: o processador segue preso pelo firmware (limite de 79%,
0,55–0,93 GHz) — Samsung Settings em "Alto desempenho" (Fn+F11), carregador
original; e tirar o McAfee (o Defender já está ativo).

## Como trabalhar aqui

- No Zelo leve, **salvar arquivo não reinicia nada**: depois de mexer no
  código, fechar a janela do Zelo e abrir o "Zelo (leve)" de novo. O painel
  é recompilado sozinho no boot quando o código mudou.
- Medir sempre com o Claude e o VS Code fechados: os dois juntos tomam mais
  memória que o Zelo inteiro.
- O alarme fala com a central por `amt.intelbras.com.br:9015`, e ela atende
  **um aparelho por vez**: com o app Guardian aberto no celular, o painel
  pode dizer "central ocupada" (e o contrário).

## Commits de 2026-10-07

| Commit    | O que é                                                        |
| --------- | -------------------------------------------------------------- |
| `e01ba6a` | perfil `essencial`, Zelo leve, HUD leve, medições              |
| `4407736` | cartão de armar e desarmar a central Intelbras pelo Cloud      |
| `2fac28d` | linha de base do Zelo leve no relatório                        |
| `4d5d703` | armar forçado: repete depois de anular e desfaz se não armar   |
| `7811c39` | sem vídeo quando só a vigilância segura a câmera               |
| (este)    | detecção em 2 câmeras na placa Intel e esta página de retomada |
