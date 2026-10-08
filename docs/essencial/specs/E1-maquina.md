# E1 — A máquina (fora do código)

**Objetivo:** devolver ao Zelo o processador e a memória que o Windows, a
Samsung e o firmware estão tomando. É o maior ganho possível e não toca em
código.

## 1. Limite do processador (H2)

Hoje: ~0,5 GHz de média, limite de 79% o tempo todo, eventos
`Kernel-Processor-Power 37` ("limitada pelo firmware").

1. **HWiNFO64** (modo "Sensors-only"), 5 min com o Zelo rodando: anotar
   "Performance Limit Reasons" — Thermal, Power Limit (PL1/PL2), PROCHOT, e a
   temperatura dos núcleos. Tirar foto da tela.
2. **Carregador:** o original da Samsung, e anotar a potência da etiqueta.
   Carregador de celular ou USB-C fraco faz o firmware limitar. Conferir o
   aviso de "carregamento lento" do Samsung Settings.
3. **Samsung Settings → Modo de desempenho:** "Alto desempenho" (Fn+F11), e
   conferir que não volta para "Otimizado" sozinho.
4. **Windows:** Configurações → Energia → "Melhor desempenho", na tomada.
5. **BIOS e drivers:** pelo Samsung Update (chipset, Intel DPTF, BIOS). BIOS
   só se o HWiNFO apontar o firmware, com o cliente ciente, e nunca no meio
   do teste: uma atualização que falha deixa o notebook parado.
6. **Ventilação:** notebook sobre superfície dura, saídas de ar livres.

Aceite: frequência média bem acima da linha de base (~0,5 GHz) com o Zelo
rodando, e o motivo do limite anotado.

## 2. Programas que não são do Zelo

Medido em 2026-10-07: Bixby 256 MB, widgets (WebView2) 587 MB, Edge em segundo
plano ~230 MB, Samsung Notes na bandeja.

1. Gerenciador de Tarefas → Aplicativos de inicialização: desligar Bixby,
   Samsung Notes, Microsoft Teams, OneDrive (se o cliente não usa), Ollama (se
   instalado), e o que mais não for do cliente.
2. Widgets do Windows: desligar (Configurações → Personalização → Barra de
   tarefas).
3. Edge → Configurações → Sistema: desligar "Aumento de inicialização" e
   "Continuar executando extensões e aplicativos em segundo plano".
4. **Defender:** exclusões para a pasta do Zelo e para os processos
   `python.exe` e `node.exe`. As fotos e os JSON gravados pelo Zelo são
   verificados um a um hoje.
5. McAfee: já removido (2026-10-07).

Aceite: RAM livre ≥ 1 GB a mais que a linha de base, com o Zelo igual.

## 3. Memória física

O Windows informa 2 pentes de 4 GB e máximo de 32 GB. Conferir no Gerenciador
de Tarefas → Desempenho → Memória ("Slots usados") e no manual do modelo se
algum é removível. Se for: 8 GB → 16 GB no mesmo canal duplo resolve a
paginação para sempre. Decisão e compra são do cliente.

## Não fazer

- Mexer em limites de energia por ThrottleStop ou BIOS desbloqueada: risco de
  temperatura e de garantia.
- Desligar o Defender.
